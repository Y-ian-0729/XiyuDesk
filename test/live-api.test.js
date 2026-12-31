import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createWorkbench } from '../server/http.js'

const apiKey = 'fixture-private-api-key'
const turn = (id = randomUUID(), seq = 1, text = 'hello') => ({
  id,
  seq,
  text,
  model: 'deepseek-flash',
})

async function setup(t, idleMs = 60000, preflight) {
  const clients = []
  const live = {
    apiKey,
    idleMs,
    async profile(options) {
      assert.equal(options.apiKey, apiKey)
      const state = { runs: [], started: 0, closed: 0, disposed: 0, released: Promise.withResolvers() }
      clients.push(state)
      if (preflight) await preflight
      return {
        state,
        dispose() {
          state.disposed++
          state.released.resolve()
        },
      }
    },
    client({ state, model, provider, onEvent }) {
      state.model = model
      assert.equal(provider, 'deepseek-official')
      return {
        start() {
          state.started++
        },
        close() {
          state.closed++
          state.unblock?.()
        },
        async run(id, text) {
          state.runs.push([id, text])
          if (text === 'hold')
            return new Promise((resolve) => {
              state.unblock = resolve
            })
          if (text === 'throw') throw new Error(apiKey)
          if (text === 'timeout') throw Object.assign(new Error(apiKey), { code: 'DSH_TIMEOUT' })
          if (text === 'missing') return
          const title = (title) => ({ type: 'session/title', data: { title } })
          onEvent(randomUUID(), title('private'))
          onEvent(id, { type: 'system/message', data: { text: 'private' } })
          onEvent(id, title(text + ' ' + apiKey))
          onEvent(id, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
        },
      }
    },
  }
  const server = createWorkbench({ live }).listen(0, '127.0.0.1')
  t.after(() => server.shutdown())
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const page = await fetch(origin)
  assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/)
  const html = await page.text()
  assert.ok(!html.includes(apiKey))
  const nonce = html.match(/name="xiyu-live" content="([a-f0-9]+)"/)?.[1]
  assert.ok(nonce)
  const post = (data, path = 'turn', headers = {}) =>
    fetch(origin + '/api/live/' + path, {
      method: 'POST',
      headers: { origin, 'x-xiyu-live': nonce, 'content-type': 'application/json', ...headers },
      body: typeof data === 'string' ? data : JSON.stringify(data),
    })
  async function stream(data) {
    const response = await post(data)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /^application\/x-ndjson/)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.text()
    assert.doesNotMatch(body, /private/)
    return body
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
  }
  return { clients, post, stream, origin, server }
}

test('live routes require an API key, same-origin POST, page nonce and valid JSON', async (t) => {
  assert.throws(() => createWorkbench({ live: { apiKey: ' ' } }))
  const { post, origin, clients } = await setup(t)
  assert.equal((await fetch(origin + '/api/live/turn')).status, 405)
  const valid = turn()
  for (const route of ['turn', 'stop']) {
    for (const headers of [
      { origin: 'https://example.invalid' },
      { origin: 'null' },
      { 'x-xiyu-live': '' },
    ]) {
      assert.equal((await post(valid, route, headers)).status, 403)
    }
    assert.equal((await post(valid, route, { 'content-type': 'text/plain' })).status, 415)
    assert.equal((await post({ id: '../bad' }, route)).status, 400)
  }
  for (const field of [
    { model: 'unknown' },
    { seq: 0 },
    { seq: 1.5 },
    { text: ' ' },
    { text: 'x'.repeat(4001) },
    { extra: true },
  ]) {
    assert.equal((await post({ ...valid, ...field })).status, 400)
  }
  for (const bad of ['{', 'null', ' '.repeat(33000) + JSON.stringify(valid)]) {
    assert.equal((await post(bad)).status, 400)
  }
  assert.equal(clients.length, 0)
})

test('private SDK sessions reuse context only within a project and enforce model, order and capacity', async (t) => {
  const { clients, stream, post } = await setup(t)
  const a = turn()
  const b = { ...turn(), model: 'deepseek-v4-pro' }
  const first = await stream(a)
  assert.deepEqual(
    first.map((r) => r.type),
    ['status', 'status', 'event', 'event', 'done'],
  )
  assert.equal(first[2].event.data.title, 'hello [已隐藏]')
  assert.ok(Number.isFinite(first.at(-1).expires))
  assert.equal((await post(a)).status, 409)
  assert.equal((await post({ ...a, seq: 2, model: b.model })).status, 409)
  await stream(b)
  const next = await stream(turn(a.id, 2, ' next '))
  const [[id]] = clients[0].runs
  assert.notEqual(id, a.id)
  assert.notEqual(id, clients[1].runs[0][0])
  assert.ok(!JSON.stringify([first, next]).includes(id))
  assert.equal(clients[0].started, 1)
  assert.deepEqual(clients[0].runs[1], [id, 'next'])
  assert.equal(clients[1].model, b.model)
  await stream(turn())
  await stream(turn())
  assert.equal((await post(turn())).status, 429)
})

test('stop interrupts a busy turn, releases once and rejects stale continuations', async (t) => {
  const { post, clients } = await setup(t)
  const { id } = turn()
  const pending = await post(turn(id, 1, 'hold'))
  assert.equal((await post({ id, extra: true }, 'stop')).status, 400)
  assert.equal((await post(turn(id, 2))).status, 409)
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await (await post({ id }, 'stop')).json(), { code: 'STOPPED' })
  assert.match(await pending.text(), /DSH_CLOSED/)
  assert.equal(clients[0].closed, 1)
  assert.equal(clients[0].disposed, 1)
  assert.equal((await post(turn(id, 2))).status, 410)
})

test('idle expiry releases client and temporary profile', { timeout: 5000 }, async (t) => {
  const { post, stream, clients } = await setup(t, 30)
  const a = turn()
  await stream(a)
  await clients[0].released.promise
  assert.equal(clients[0].closed, 1)
  assert.deepEqual(await (await post(turn(a.id, 2))).json(), { code: 'EXPIRED' })
})

test('SDK errors and incomplete turns give safe terminal codes and discard the session', async (t) => {
  const { stream, clients } = await setup(t)
  for (const [text, code] of [
    ['timeout', 'DSH_TIMEOUT'],
    ['throw', 'DSH_RPC'],
    ['missing', 'DSH_RPC'],
  ]) {
    const rows = await stream({ ...turn(), text })
    assert.deepEqual(rows.at(-1), { type: 'error', code })
    assert.equal(clients.at(-1).disposed, 1)
  }
})

test(
  'disconnect during a turn closes the client and releases the workspace',
  { timeout: 5000 },
  async (t) => {
    const { clients, post } = await setup(t)
    const response = await post(turn(randomUUID(), 1, 'hold'))
    await response.body.cancel()
    await clients[0].released.promise
    assert.equal(clients[0].closed, 1)
    assert.equal(clients[0].disposed, 1)
  },
)

test(
  'closing the server during preflight never starts a new model process',
  { timeout: 5000 },
  async (t) => {
    const gate = Promise.withResolvers()
    const { clients, post, server } = await setup(t, 60000, gate.promise)
    const response = await post(turn())
    const closing = server.shutdown()
    gate.resolve()
    await closing
    assert.equal(clients[0].started, 0)
    assert.equal(clients[0].disposed, 1)
    await response.body.cancel()
  },
)
