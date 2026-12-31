import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createWorkbench } from '../server/http.js'

const hour = 3600000
const start = Date.parse('2026-12-30T06:00:00Z')
const body = { lat: 39.9, lon: 116.41, consent: 'MET-2026-11-05' }
function data() {
  return {
    properties: {
      timeseries: Array.from({ length: 60 }, (_, i) => ({
        time: new Date(start + i * hour).toISOString(),
        data: {
          instant: { details: { air_temperature: 12.4, wind_speed: 2.7, relative_humidity: 33 } },
          next_1_hours: { summary: { symbol_code: 'clearsky_day' } },
        },
      })),
    },
  }
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'xiyu-weather-'))
  const root = join(directory, 'settings', 'weather-v1')
  const token = randomBytes(32).toString('hex')
  const servers = []
  const calls = []
  let now = start
  let output = () => Response.json(data())
  const send = async (url, options) => {
    calls.push([url, options])
    return output()
  }
  t.after(async () => {
    for (const app of servers) await app.shutdown()
    await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  })
  async function launch(native = true) {
    const server = createWorkbench({
      desktopToken: native ? randomBytes(32).toString('hex') : null,
      weather: { token, root, clock: () => now, send },
    })
    servers.push(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    const url = origin + '/api/weather'
    return {
      origin,
      url,
      request: (input = body, headers = {}) =>
        fetch(url, {
          method: 'POST',
          headers: {
            origin,
            'Content-Type': 'application/json',
            'X-Xiyu-Weather': token,
            ...headers,
          },
          body: JSON.stringify(input),
        }),
    }
  }
  return {
    root,
    directory,
    token,
    calls,
    launch,
    advance(hours) {
      now += hours * hour
    },
    respond(f) {
      output = f
    },
  }
}

test('weather requires a trusted desktop, exact origin, explicit consent and bounded coordinates', async (t) => {
  const f = await fixture(t)
  const page = await f.launch(false)
  assert.equal((await page.request()).status, 404)
  const { origin, url, request } = await f.launch()
  const html = await (await fetch(origin)).text()
  assert.ok(html.includes('name="xiyu-weather"') && !html.includes(f.token))
  assert.equal((await fetch(url)).status, 405)
  assert.equal((await request(body, { origin: 'null' })).status, 403)
  assert.equal((await request(body, { 'X-Xiyu-Weather': 'invalid' })).status, 403)
  assert.equal((await request(body, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await request({ note: 'a'.repeat(270) })).status, 413)
  for (const input of [
    {},
    null,
    { lat: 39, lon: 116 },
    { ...body, consent: false },
    { ...body, lat: 92 },
    { ...body, lat: 40.12345 },
    { ...body, lon: '116' },
    { ...body, lon: -181 },
    { ...body, url: 'https://localhost/' },
  ])
    assert.equal((await request(input)).status, 400)
  assert.equal(f.calls.length, 0)
})

test('weather requests omit private data, coalesce, observe Expires across port changes and revalidate with Last-Modified', async (t) => {
  const f = await fixture(t)
  const { request } = await f.launch()
  const modified = new Date(start - hour).toUTCString()
  f.respond(() =>
    Response.json(data(), {
      status: 203,
      headers: { 'last-modified': modified, expires: new Date(start + 5 * hour).toUTCString() },
    }),
  )
  const responses = await Promise.all([request(), request(), request()])
  const result = await responses[0].json()
  assert.equal(result.next, start + 5 * hour)
  assert.equal(result.saved, start)
  assert.equal(result.deprecated, true)
  assert.deepEqual(result.rows[0], {
    t: start,
    temp: 12.4,
    code: 'clearsky_day',
    wind: 2.7,
    humidity: 33,
  })
  assert.equal(f.calls.length, 1)
  const [url, opts] = f.calls[0]
  assert.equal(
    url,
    'https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=39.9&lon=116.41',
  )
  assert.equal(opts.headers['User-Agent'], 'XiyuDesk/0.19.0 github.com/Y-ian-0729/XiyuDesk')
  assert.equal(opts.redirect, 'manual')
  assert.ok(!JSON.stringify(opts).includes(f.token))
  const cache = await readFile(join(f.root, 'forecasts.json'), 'utf8')
  assert.doesNotMatch(cache, /39\.9|116\.41|consent/)
  const again = await f.launch()
  f.advance(4)
  assert.deepEqual(await (await again.request()).json(), result)
  assert.equal(f.calls.length, 1)
  f.advance(1)
  f.respond(() => new Response(null, { status: 304 }))
  const fresh = await (await again.request()).json()
  assert.equal(f.calls.length, 2)
  assert.equal(f.calls[1][1].headers['If-Modified-Since'], modified)
  assert.equal(fresh.saved, start + 5 * hour)
  assert.ok(fresh.next >= fresh.saved + 3 * hour)
  assert.deepEqual(fresh.rows, result.rows)
})

test('weather rejects untrusted redirects and malformed data without fabricating current values', async (t) => {
  const f = await fixture(t)
  const { request } = await f.launch()
  f.respond(
    () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.invalid/' } }),
  )
  assert.equal((await (await request()).json()).reason, 'unavailable')
  assert.equal(f.calls.length, 1)
  f.advance(4)
  f.respond(() => Response.json({ properties: { timeseries: [{ time: 123 }] } }))
  const result = await (await request()).json()
  assert.deepEqual(result.rows, [])
  assert.equal(result.saved, 0)
  assert.equal(result.reason, 'unavailable')
  f.advance(4)
  f.respond(() => new Response('x'.repeat(1024 * 1024 + 1)))
  assert.equal((await (await request()).json()).reason, 'unavailable')
  assert.equal(f.calls.length, 3)
})

test('weather retains the last forecast after an outage and respects a global Retry-After across restart', async (t) => {
  const f = await fixture(t)
  const { request } = await f.launch()
  const weather = await (await request()).json()
  f.advance(4)
  f.respond(() => {
    throw new Error('offline')
  })
  const cached = await (await request()).json()
  assert.equal(cached.reason, 'unavailable')
  assert.equal(cached.saved, start)
  assert.deepEqual(cached.rows, weather.rows)
  f.advance(4)
  f.respond(() => new Response(null, { status: 429, headers: { 'retry-after': '43200' } }))
  const slow = await (await request()).json()
  assert.equal(slow.reason, 'busy')
  assert.ok(slow.next >= start + 20 * hour)
  f.advance(10)
  const again = await f.launch()
  const changed = await (await again.request({ ...body, lat: 40 })).json()
  assert.equal(changed.reason, 'busy')
  assert.ok(changed.next >= start + 20 * hour)
  assert.equal(f.calls.length, 3)
})

test('weather never writes through a linked cache folder or reads an oversized local cache', async (t) => {
  const f = await fixture(t)
  const { request } = await f.launch()
  await mkdir(join(f.directory, 'settings'))
  const linkTarget = join(f.directory, 'other')
  await mkdir(linkTarget)
  await symlink(linkTarget, f.root, process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal((await request()).status, 503)
  assert.equal(f.calls.length, 0)
  const g = await fixture(t)
  const other = await g.launch()
  await mkdir(g.root, { recursive: true })
  await writeFile(join(g.root, 'forecasts.json'), ' '.repeat(2 * 1024 * 1024 + 1))
  assert.equal((await other.request()).status, 503)
  assert.equal(g.calls.length, 0)
})
