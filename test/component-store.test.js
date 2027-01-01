import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { once } from 'node:events'
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildCatalog, createComponentStore } from '../server/component-store.js'

// In-memory test signer only. No application configuration or release keys.
const keys = () =>
  generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
const files = {
  tasks: ['tasks.js', 'shared.css'],
  notes: ['shared.css'],
  crossScreen: ['screens.js'],
}
const action = (store, s, id = 'tasks', action = 'install') =>
  store.change({ revision: s.revision, id, action })
const version = '0.24.9'
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'xiyu-catalog-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  const root = join(dir, 'cache'),
    web = join(dir, 'web'),
    source = join(dir, 'market')
  const { publicKey, privateKey } = keys()
  mkdirSync(web)
  writeFileSync(join(web, 'shared.css'), 'body { color: #6cf }')
  writeFileSync(join(web, 'tasks.js'), 'export const value = "本地待办"')
  writeFileSync(join(web, 'screens.js'), 'export const screens = true')
  const publish = (options = {}) =>
    buildCatalog({ dir: source, web, version, publicKey, privateKey, files, ...options })
  const open = (options = {}) =>
    createComponentStore({ root, source, publicKey, files, ...options })
  return { dir, root, web, source, publish, open, privateKey }
}
test('installed slots share a bounded on-demand cache and cold misses reject changed packages', async (t) => {
  const { root, web, publish, open } = fixture(t)
  const content = 'x'.repeat(300 * 1024)
  writeFileSync(join(web, 'tasks.js'), content)
  writeFileSync(join(web, 'screens.js'), content)
  await publish()
  const store = open()
  const state = await action(store, await store.status(true))
  await action(store, state, 'crossScreen')
  assert.deepEqual(store.footprint(), { tasks: 0, crossScreen: 0 })
  assert.equal(store.asset('tasks', 'tasks.js').length, content.length)
  assert.ok(store.footprint().tasks > content.length)
  assert.equal(store.asset('crossScreen', 'screens.js').length, content.length)
  assert.deepEqual(store.footprint(), { tasks: 0, crossScreen: content.length })
  const file = join(root, 'tasks.xiyu')
  const changed = readFileSync(file)
  changed[changed.length - 1] ^= 1
  writeFileSync(file, changed)
  assert.equal(store.asset('tasks', 'tasks.js'), null)
  assert.equal(store.footprint().tasks, 0)
})

test('publishing can retry after missing assets and reproduces identical releases across list order', async (t) => {
  const { dir, web, source, publish } = fixture(t)
  const missing = join(web, 'tasks.js')
  unlinkSync(missing)
  await assert.rejects(publish(), { code: 'invalid' })
  assert.deepEqual(readdirSync(source), [])
  writeFileSync(missing, '')
  const expected = await publish()
  const out = join(dir, 'repeated')
  const reordered = {
    notes: files.notes,
    tasks: [...files.tasks].reverse(),
    crossScreen: files.crossScreen,
  }
  assert.deepEqual(await publish({ dir: out, files: reordered }), expected)
  for (const name of readdirSync(source))
    assert.deepEqual(readFileSync(join(source, name)), readFileSync(join(out, name)))
})

test('cold start never reaches the market; offline restart and removal preserve the signed index', async (t) => {
  const { root, source, web, open, publish } = fixture(t)
  const store = open()
  const empty = await store.status()
  assert.deepEqual(empty.installed, {})
  assert.deepEqual(empty.available, {})
  assert.match(empty.revision, /^[a-f0-9]{64}$/)
  assert.equal((await store.status(true)).error, 'unavailable')
  assert.equal(existsSync(root), false)
  await assert.rejects(action(store, empty), { code: 'unavailable' })
  const published = await publish()
  assert.deepEqual(readdirSync(source).sort(), [
    'catalog.json',
    'crossScreen.xiyu',
    'notes.xiyu',
    'tasks.xiyu',
  ])
  assert.deepEqual(await store.status(), empty)
  const index = await store.status(true)
  assert.deepEqual(index.available, published)
  assert.deepEqual(readdirSync(root), ['catalog.json'])
  assert.equal(store.version('tasks'), null)
  assert.equal(store.asset('tasks', 'tasks.js'), null)
  const installed = await action(store, index)
  assert.deepEqual(installed.installed, { tasks: published.tasks })
  assert.equal(installed.installed.tasks.size, readFileSync(join(root, 'tasks.xiyu')).length)
  assert.equal(store.version('tasks'), version)
  assert.equal(store.asset('notes', 'shared.css'), null)
  installed.installed.tasks.version = '0.0.0'
  store.asset('tasks', 'tasks.js').fill(0)
  assert.equal(store.version('tasks'), version)
  assert.deepEqual(store.asset('tasks', 'tasks.js'), readFileSync(join(web, 'tasks.js')))
  const next = await action(store, installed, 'notes')
  renameSync(source, source + '-offline')
  const after = open()
  assert.deepEqual(await after.status(), next)
  assert.deepEqual(await after.status(true), { ...next, error: 'unavailable' })
  const remaining = await action(after, next, 'tasks', 'remove')
  assert.deepEqual(remaining.installed, { notes: published.notes })
  assert.deepEqual(readdirSync(root).sort(), ['catalog.json', 'notes.xiyu'])
  assert.equal(after.asset('tasks', 'shared.css'), null)
  assert.deepEqual(after.asset('notes', 'shared.css'), readFileSync(join(web, 'shared.css')))
  assert.deepEqual(await open().status(), remaining)
})

test('update is per package, compares numeric versions and pins the last catalog across uninstall', async (t) => {
  const { dir, source, web, root, open, publish } = fixture(t)
  await publish()
  const store = open()
  let state = await action(store, await store.status(true))
  const raw = readFileSync(join(root, 'tasks.xiyu'))
  const old = join(dir, 'old')
  renameSync(source, old)
  writeFileSync(join(web, 'tasks.js'), 'export const value=10')
  const same = join(dir, 'replaced')
  await publish({ dir: same })
  assert.deepEqual(await open({ source: same }).status(true), { ...state, error: 'untrusted' })
  const next = '0.24.10'
  const builds = { tasks: next, notes: version, crossScreen: version }
  await publish({ version: builds })
  const updated = await store.status(true)
  assert.equal(updated.available.tasks.version, next)
  assert.equal(updated.installed.tasks.version, version)
  assert.equal(updated.available.notes.version, version)
  assert.deepEqual(await open().status(), updated)
  await assert.rejects(action(store, state, 'tasks', 'update'), { code: 'conflict' })
  const path = join(source, 'tasks.xiyu')
  const replacement = readFileSync(path)
  for (const bad of [
    raw,
    replacement.subarray(1),
    Buffer.concat([replacement, Buffer.alloc(1)]),
    Buffer.alloc(replacement.length),
  ]) {
    writeFileSync(path, bad)
    await assert.rejects(action(store, updated, 'tasks', 'update'), { code: 'untrusted' })
    assert.deepEqual(readFileSync(join(root, 'tasks.xiyu')), raw)
    assert.equal(store.version('tasks'), version)
  }
  unlinkSync(path)
  await assert.rejects(action(store, updated, 'tasks', 'update'), { code: 'unavailable' })
  writeFileSync(path, replacement)
  state = await action(store, updated, 'tasks', 'update')
  assert.equal(store.version('tasks'), next)
  assert.deepEqual(store.asset('tasks', 'tasks.js'), readFileSync(join(web, 'tasks.js')))
  assert.deepEqual(await open({ source: old }).status(true), { ...state, error: 'untrusted' })
  await assert.rejects(action(store, state, 'tasks', 'update'), { code: 'conflict' })
  state = await action(store, state, 'tasks', 'remove')
  const fresh = open({ source: old })
  assert.deepEqual(await fresh.status(true), { ...state, error: 'untrusted' })
  await assert.rejects(action(fresh, state), { code: 'untrusted' })
  assert.equal(existsSync(join(root, 'tasks.xiyu')), false)
})

test('reject overlapping edits and unrecognized requests from independent store instances', async (t) => {
  const { root, open, publish } = fixture(t)
  await publish()
  const a = open(),
    b = open()
  const state = await a.status(true)
  const cmd = { action: 'install', id: 'tasks', revision: state.revision }
  for (const request of [
    null,
    {},
    { ...cmd, path: 'custom.js' },
    { ...cmd, id: 'toString' },
    { ...cmd, id: '../tasks' },
    { ...cmd, id: '__proto__' },
    { ...cmd, id: ['tasks'] },
    { ...cmd, revision: 1 },
    { ...cmd, action: 'launch' },
  ])
    await assert.rejects(a.change(request), { code: 'invalid' })
  const lock = join(root, '.write.lock')
  writeFileSync(lock, 'held')
  await assert.rejects(a.change(cmd), { code: 'conflict' })
  assert.equal(readFileSync(lock, 'utf8'), 'held')
  unlinkSync(lock)
  const results = await Promise.allSettled([a.change(cmd), b.change({ ...cmd, id: 'notes' })])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'conflict')
  const current = await b.status()
  assert.deepEqual(await a.status(), current)
  const [id] = Object.keys(current.installed)
  await assert.rejects(action(b, state, id, 'remove'), { code: 'conflict' })
  await assert.rejects(action(b, current, id, 'install'), { code: 'conflict' })
  assert.equal(a.asset(id, '../shared.css'), null)
  assert.equal(a.asset('constructor', 'tasks.js'), null)
  assert.equal(a.version('constructor'), null)
  await action(a, current, id, 'remove')
  await assert.rejects(action(b, await b.status(), id, 'remove'), { code: 'conflict' })
})

test('boot validates every installed component without hiding unrelated components', async (t) => {
  const { root, source, publish, open } = fixture(t)
  await publish()
  const store = open()
  const state = await action(store, await action(store, await store.status(true)), 'crossScreen')
  const file = join(root, 'tasks.xiyu')
  const raw = readFileSync(file)
  const edited = Buffer.from(raw)
  edited[edited.length - 1] ^= 1
  for (const bad of [
    edited,
    raw.subarray(12),
    readFileSync(join(root, 'crossScreen.xiyu')),
    Buffer.alloc(2 * 1024 * 1024 + 1),
  ]) {
    writeFileSync(file, bad)
    const restart = open()
    assert.equal(restart.version('crossScreen'), version)
    assert.equal(restart.version('tasks'), null)
    assert.equal(restart.asset('tasks', 'tasks.js'), null)
    assert.equal((await restart.status()).error, 'untrusted')
  }
  await assert.rejects(action(store, state, 'tasks', 'remove'), { code: 'conflict' })
  const fixed = await action(store, await store.status())
  assert.deepEqual(fixed, state)
  assert.deepEqual(readFileSync(file), raw)
  writeFileSync(join(root, 'catalog.json'), '{}')
  const corrupted = open()
  assert.deepEqual(await corrupted.status(), {
    revision: (await corrupted.status()).revision,
    installed: state.installed,
    available: {},
    error: 'untrusted',
  })
  assert.equal(corrupted.version('tasks'), version)
  assert.deepEqual(await corrupted.status(true), state)
  copyFileSync(join(source, 'notes.xiyu'), file)
  assert.equal(open().version('tasks'), null)
})

function signed(payload, key) {
  return Buffer.from(
    JSON.stringify({
      payload,
      signature: sign(null, Buffer.from(JSON.stringify(payload)), key).toString('base64'),
    }),
  )
}
test('even signed publishers cannot provide extra paths, missing assets, false hashes or inflated sizes', async (t) => {
  const { source, root, publish, open, privateKey } = fixture(t)
  await publish()
  const path = join(source, 'tasks.xiyu'),
    index = join(source, 'catalog.json')
  const raw = readFileSync(path),
    doc = JSON.parse(readFileSync(index)).payload
  const n = raw.indexOf(10),
    body = raw.subarray(n)
  const manifest = JSON.parse(raw.subarray(0, n)).payload
  const changes = [
    (p) => (p.id = 'notes'),
    (p) => (p.version = '0.0.1'),
    (p) => (p.files['../private.js'] = p.files['tasks.js']),
    (p) => delete p.files['shared.css'],
    (p) => (p.files['tasks.js'].sha256 = '0'.repeat(64)),
    (p) => p.files['tasks.js'].size--,
    (p) => (p.files['tasks.js'].size = 4 * 1024 * 1024 + 1),
    (p) => (p.sha256 = '0'.repeat(64)),
  ]
  for (const [i, change] of changes.entries()) {
    const payload = structuredClone(manifest)
    change(payload)
    const bad = Buffer.concat([signed(payload, privateKey), body])
    doc.items.tasks = {
      version,
      size: bad.length,
      sha256: createHash('sha256').update(bad).digest('hex'),
    }
    writeFileSync(path, bad)
    writeFileSync(index, signed(doc, privateKey))
    const cache = root + i
    const store = open({ root: cache })
    const state = await store.status(true)
    assert(!state.error)
    await assert.rejects(action(store, state), { code: 'untrusted' })
    assert.deepEqual(readdirSync(cache), ['catalog.json'])
  }
})

test('reject wrong signer, duplicate keys and unbounded catalogs without replacing trusted metadata', async (t) => {
  const { root, source, publish, open, privateKey } = fixture(t)
  await publish()
  const store = open(),
    state = await store.status(true)
  const index = join(source, 'catalog.json'),
    raw = readFileSync(index)
  const { payload } = JSON.parse(raw)
  for (const bad of [
    signed(payload, keys().privateKey),
    signed({ ...payload, url: 'https://example.invalid' }, privateKey),
    signed({ ...payload, items: {} }, privateKey),
    raw.toString().replace('{"payload":', '{"payload":null,"payload":'),
    raw.toString().replace(version, '0.24.8'),
    Buffer.alloc(65537),
  ]) {
    writeFileSync(index, bad)
    assert.deepEqual(await store.status(true), { ...state, error: 'untrusted' })
    assert.deepEqual(readFileSync(join(root, 'catalog.json')), raw)
  }
  assert.equal((await open({ publicKey: keys().publicKey }).status()).error, 'untrusted')
})

test('publisher and consumer reject unknown local paths, Windows aliases, invalid IDs and releases', async (t) => {
  const { source, root, open, publish, web } = fixture(t)
  for (const bad of [
    { '../bad': ['x.js'] },
    { constructor: [] },
    { a: ['../x.js'] },
    { a: ['other\\evil.js'] },
    { a: ['file.js:evil.js'] },
    { con: ['file.js'] },
    { a: ['con.js'] },
    { a: ['a.html'] },
    { a: ['x.js', 'X.js'] },
    { a: [], A: [] },
  ]) {
    assert.throws(() => open({ files: bad }), { code: 'invalid' })
  }
  for (const source of [
    'file:///local',
    '../market',
    'http://localhost:80/',
    'http://example.com/',
    'https://user@server/',
    'https://host/%2e%2e/',
    'https://host/../unsafe',
    'https://host/path?a=b',
    'https://host/#token',
    root,
  ])
    assert.throws(() => open({ source }), { code: 'invalid' })
  for (const version of ['1.0', '1.0.0-beta', '01.0.0', { tasks: '1.0.0' }])
    await assert.rejects(publish({ version }), { code: 'invalid' })
  await assert.rejects(publish({ privateKey: keys().privateKey }), { code: 'untrusted' })
  assert(!existsSync(join(source, 'catalog.json')))
  await publish()
  await assert.rejects(publish(), { code: 'invalid' })
  const parent = root + 'link'
  symlinkSync(source, parent, 'junction')
  assert.throws(() => open({ root: parent }), { code: 'storage' })
  assert.equal((await open({ source: parent }).status(true)).error, 'storage')
  const store = open()
  const state = await store.status(true)
  const target = join(web, 'shared.css')
  linkSync(target, join(root, 'tasks.xiyu'))
  await assert.rejects(action(store, state), { code: 'storage' })
  assert.equal(readFileSync(target, 'utf8'), 'body { color: #6cf }')
  assert.deepEqual(readdirSync(root).sort(), ['catalog.json', 'tasks.xiyu'])
})

test('remote downloads use only fixed paths and block redirects and oversized responses', async (t) => {
  const { source, publish, open } = fixture(t)
  await publish()
  const requests = []
  let mode = ''
  const server = createServer((req, res) => {
    requests.push(req.url)
    if (mode === 'redirect') return res.writeHead(302, { Location: '/elsewhere' }).end()
    if (mode === 'chunked') {
      res.write(Buffer.alloc(65536))
      return res.end(Buffer.from('!'))
    }
    if (mode === 'large')
      return res.writeHead(200, { 'Content-Length': '70000' }).end(Buffer.alloc(70000))
    if (mode === 'fail') return res.writeHead(500).end('operator-only details')
    if (req.url === '/release/catalog.json')
      return res.end(readFileSync(join(source, 'catalog.json')))
    if (req.url === '/release/tasks.xiyu') return res.end(readFileSync(join(source, 'tasks.xiyu')))
    res.writeHead(404).end()
  }).listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  await once(server, 'listening')
  const store = open({ source: 'http://127.0.0.1:' + server.address().port + '/release' })
  await store.status()
  assert.deepEqual(requests, [])
  const state = await store.status(true)
  assert.equal(state.available.tasks.version, version)
  for (const value of ['redirect', 'large', 'chunked', 'fail']) {
    mode = value
    assert.deepEqual(await store.status(true), {
      ...state,
      error: value === 'large' || value === 'chunked' ? 'untrusted' : 'unavailable',
    })
  }
  mode = 'redirect'
  await assert.rejects(action(store, state), { code: 'unavailable' })
  mode = ''
  const installed = await action(store, state)
  assert.equal(installed.installed.tasks.version, version)
  assert.deepEqual(requests, [
    ...Array(5).fill('/release/catalog.json'),
    '/release/tasks.xiyu',
    '/release/tasks.xiyu',
  ])
})
