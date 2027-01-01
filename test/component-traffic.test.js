import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { generateKeyPairSync } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkbench } from '../server/http.js'
import { componentTraffic } from '../server/component-traffic.js'
import { buildCatalog, createComponentStore } from '../server/component-store.js'

const loopbackFetch = globalThis.fetch
const zero = () => ({ sent: 0, received: 0 })
const empty = () => ({
  weather: zero(),
  market: zero(),
  translation: zero(),
  explain: zero(),
})
const revision = 'b'.repeat(64)

async function fixture(t, options = {}) {
  let installed = true
  const app = createWorkbench({
    ...options,
    componentStore: options.componentStore ?? {
      footprint: () => ({ resources: 303 }),
      installedSummary: () => ({ resources: { version: '1.0.0', size: 100 } }),
      version: (id) => (installed && id === 'resources' ? '1.0.0' : null),
      change({ action, id }) {
        assert.equal(id, 'resources')
        installed = action === 'install'
        return { installed: installed ? { resources: { version: '1.0.0' } } : {} }
      },
      status() {
        assert.fail('sampling must not trigger a disk scan')
      },
    },
  }).listen(0, '127.0.0.1')
  t.after(() => app.shutdown())
  await once(app, 'listening')
  const origin = 'http://127.0.0.1:' + app.address().port
  const html = await (await loopbackFetch(origin)).text()
  function post(endpoint, body, headers = {}) {
    const tag = new RegExp('name="xiyu-' + endpoint + '" content="([a-f0-9]{64})"')
    const token = endpoint === 'weather' ? options.weather.token : tag.exec(html)[1]
    return loopbackFetch(origin + '/api/' + endpoint, {
      method: 'POST',
      headers: {
        origin,
        ['x-xiyu-' + endpoint]: token,
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    })
  }
  const read = () => post('components', { action: 'traffic' })
  const snapshot = async () => {
    const result = await read()
    assert.equal(result.status, 200)
    assert.equal(result.headers.get('cache-control'), 'no-store')
    const body = await result.json()
    assert.deepEqual(Object.keys(body), ['traffic', 'cache', 'installed'])
    assert.deepEqual(body.cache, { resources: 303 })
    assert.deepEqual(body.installed, { resources: { version: '1.0.0', size: 100 } })
    return body.traffic
  }
  return { read, snapshot, post }
}

test('traffic requires the same origin, current nonce, exact action and installed monitor', async (t) => {
  const { post, read, snapshot } = await fixture(t)
  assert.deepEqual(await snapshot(), empty())
  for (const headers of [
    { origin: 'null' },
    { 'x-xiyu-components': 'f'.repeat(64) },
    { 'content-type': 'text/plain' },
    { 'sec-fetch-site': 'cross-site' },
  ])
    assert.equal((await post('components', { action: 'traffic' }, headers)).status, 403)
  assert.equal((await post('components', { action: 'traffic', id: 'market' })).status, 400)
  await post('components', { action: 'remove', id: 'resources', revision })
  assert.equal((await read()).status, 403)
  await post('components', { action: 'install', id: 'resources', revision })
  assert.deepEqual(await snapshot(), empty())
})

test('signed asset cache includes decoded bytes once per slot, follows updates and does not reread disk', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'xiyu-resource-cache-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const web = join(temp, 'web'),
    root = join(temp, 'installed'),
    source = join(temp, 'market')
  await mkdir(web)
  const keys = generateKeyPairSync('ed25519')
  const files = { resources: ['resources.css', 'resources.js'], notes: ['notes.js'] }
  const notes = 'export const note="便签"'
  const js = 'export const title="资源监控"'
  const css = 'body {}'
  await writeFile(join(web, 'resources.css'), css)
  await writeFile(join(web, 'resources.js'), js)
  await writeFile(join(web, 'notes.js'), notes)
  const publish = (version) => buildCatalog({ web, dir: source, files, version, ...keys })
  await publish('1.0.0')
  const store = createComponentStore({ files, publicKey: keys.publicKey, root, source })
  const { read } = await fixture(t, { componentStore: store })
  assert.equal((await read()).status, 403)
  assert.deepEqual(store.footprint(), {})
  const change = async (id, action = 'install') =>
    store.change({ id, action, revision: (await store.status(true)).revision })
  await change('resources')
  assert.deepEqual(store.footprint(), { resources: 0 })
  assert.equal(store.asset('resources', 'resources.js').toString(), js)
  const expected = { resources: Buffer.byteLength(css + js) }
  assert.deepEqual(store.footprint(), expected)
  const next = await change('notes')
  assert.equal(store.footprint().notes, 0)
  assert.equal(store.asset('notes', 'notes.js').toString(), notes)
  expected.notes = Buffer.byteLength(notes)
  const first = await (await read()).json()
  assert.deepEqual(first, { installed: next.installed, cache: expected, traffic: empty() })
  assert.notEqual(first.cache.resources, first.installed.resources.size)
  // Callers receive copies, not the cache or installation metadata.
  store.footprint().notes = 0
  store.installedSummary().notes.size = 0
  await rm(source, { recursive: true })
  await writeFile(join(web, 'notes.js'), notes + notes)
  await publish('1.1.0')
  await change('notes', 'update')
  assert.equal(store.footprint().notes, 0)
  assert.equal(store.asset('notes', 'notes.js').toString(), notes + notes)
  expected.notes *= 2
  assert.deepEqual((await (await read()).json()).cache, expected)
  await change('notes', 'remove')
  delete expected.notes
  await rm(root, { recursive: true })
  assert.deepEqual((await (await read()).json()).cache, expected)
  await store.status()
  assert.equal((await read()).status, 403)
})

test('weather counts the upstream body once, cache and repeated lookups add nothing', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'xiyu-traffic-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const now = Date.now()
  const body = JSON.stringify({
    properties: {
      timeseries: [
        {
          time: new Date(now).toISOString(),
          data: { instant: { details: { air_temperature: 4 } } },
        },
      ],
    },
  })
  let calls = 0
  const { post, snapshot } = await fixture(t, {
    desktopToken: 'd'.repeat(64),
    weather: {
      root: join(temp, 'store', 'weather-v1'),
      token: '1'.repeat(64),
      clock: () => now,
      send: async () => {
        calls++
        return new Response(body, { headers: { 'content-length': '1' } })
      },
    },
  })
  const ask = () => post('weather', { lat: 40, lon: 116, consent: 'MET-2026-11-05' })
  assert.deepEqual(await snapshot(), empty())
  await Promise.all([ask(), ask()])
  assert.deepEqual(await snapshot(), {
    ...empty(),
    weather: { sent: 0, received: Buffer.byteLength(body) },
  })
  await ask()
  assert.equal(calls, 1)
  assert.deepEqual(await snapshot(), {
    ...empty(),
    weather: { sent: 0, received: Buffer.byteLength(body) },
  })
})

test('tutor distinguishes explanation and translation, counts split UTF-8 and leaves streamed text intact', async (t) => {
  const message = '演示💡'
  const streaming =
    'data: ' +
    JSON.stringify({ choices: [{ delta: { content: message } }] }) +
    '\n\ndata: [DONE]\n\n'
  const json = JSON.stringify({ choices: [{ message: { content: message } }] })
  const bytes = Buffer.from(streaming)
  const split = bytes.indexOf('💡') + 1
  const expected = empty()
  let mode = 'explain'
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    if (mode === 'reject') throw Error('provider offline')
    if (mode === 'fail') return new Response('diagnostics', { status: 403 })
    expected[mode].sent += Buffer.byteLength(options.body)
    if (mode === 'translation') {
      expected.translation.received += Buffer.byteLength(json)
      return new Response(json)
    }
    expected.explain.received += bytes.length
    return new Response(
      new ReadableStream({
        start(out) {
          out.enqueue(bytes.subarray(0, split))
          out.enqueue(bytes.subarray(split))
          out.close()
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  })
  const { post, snapshot } = await fixture(t, {
    tutor: { baseURL: 'https://model.invalid/v1', model: 'demo', apiKey: 'example-key' },
  })
  const ask = { action: 'explain', mode: '讲解', text: '示例文字' }
  assert.match(await (await post('tutor', ask)).text(), /演示💡/)
  assert.deepEqual(await snapshot(), expected)
  mode = 'translation'
  assert.match(
    await (await post('tutor', { action: 'translate', text: 'Read these words.' })).text(),
    /演示💡/,
  )
  for (mode of ['reject', 'fail']) assert.equal((await post('tutor', ask)).status, 502)
  assert.deepEqual(await snapshot(), expected)
})

test('theme traffic is private to the workbench and resets on monitor removal', async (t) => {
  const body = JSON.stringify({ themes: [] })
  const list = { action: 'list' }
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(body, { headers: { 'content-type': 'application/json' } }),
  )
  const first = await fixture(t, { marketUrl: 'https://themes.invalid/api' })
  const other = await fixture(t, { marketUrl: 'https://themes.invalid/api' })
  const local = await fixture(t, { marketUrl: 'http://localhost:4321/' })
  const once = { sent: Buffer.byteLength(JSON.stringify(list)), received: Buffer.byteLength(body) }
  assert.equal((await first.post('community', list)).status, 200)
  assert.equal((await local.post('community', list)).status, 200)
  assert.deepEqual(await first.snapshot(), { ...empty(), market: once })
  assert.deepEqual(await other.snapshot(), empty())
  assert.deepEqual(await local.snapshot(), empty())
  await first.post('components', { action: 'remove', id: 'resources', revision })
  await first.post('community', list)
  await first.post('components', { action: 'install', id: 'resources', revision })
  assert.deepEqual(await first.snapshot(), empty())
  await first.post('community', list)
  assert.deepEqual(await first.snapshot(), { ...empty(), market: once })
})

test('loopback origins bypass stream interception and old streams cannot update a new monitor', async () => {
  let active = false
  const meter = componentTraffic({ version: () => active })
  const body = new Response('demo').body
  const provider = 'https://provider.invalid/'
  assert.equal(meter.body('translation', provider, body, 'query'), body)
  active = true
  for (const host of [
    'localhost',
    'LOCALHOST.',
    'api.localhost',
    '127.0.0.1',
    '127.2.3.4',
    '[::1]',
    '[::ffff:127.0.0.1]',
  ]) {
    assert.equal(meter.body('translation', 'https://' + host, body, 'query'), body)
  }
  assert.deepEqual(meter.current(), empty())
  const old = meter.body('translation', provider, body, 'query')
  assert.deepEqual(meter.current().translation, { sent: 5, received: 0 })
  meter.reset()
  assert.equal(await new Response(old).text(), 'demo')
  assert.deepEqual(meter.current(), empty())
})
