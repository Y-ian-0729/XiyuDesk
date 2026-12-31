import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { createWorkbench } from '../server/http.js'
import { tutorConfig } from '../server/tutor.js'
import { translatable, unsafeText } from '../web/tutor-text.js'

test('tutor config isolates fallback credentials, rejects unsafe endpoints and allows keyless loopback', () => {
  const env = { DEEPSEEK_API_KEY: 'test-fallback' }
  assert.equal(tutorConfig({}), null)
  assert.equal(tutorConfig(env).apiKey, 'test-fallback')
  assert.equal(tutorConfig({ ...env, XIYU_TUTOR_API_KEY: 'own' }).apiKey, 'own')
  for (const XIYU_TUTOR_BASE_URL of [
    'http://a.invalid',
    'https://a.invalid',
    'http://127.0.0.1.example',
    'https://api.deepseek.com/foo',
    'https://user:password@localhost',
    'http://127.0.0.1:11434/v1?secret=1',
    'http://127.0.0.1/#foo',
    'invalid',
  ])
    assert.equal(tutorConfig({ ...env, XIYU_TUTOR_BASE_URL, XIYU_TUTOR_MODEL: 'local' }), null)
  const local = tutorConfig({
    ...env,
    XIYU_TUTOR_BASE_URL: 'http://127.0.0.1:11434/v1/',
    XIYU_TUTOR_MODEL: 'local:1',
  })
  assert.deepEqual(local, { baseURL: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'local:1' })
  assert.equal(
    tutorConfig({
      ...env,
      XIYU_TUTOR_API_KEY: 'own',
      XIYU_TUTOR_BASE_URL: 'http://a.invalid',
      XIYU_TUTOR_MODEL: 'test',
    }),
    null,
  )
})

test('candidate selection excludes common secrets, source code, paths and non-English text', () => {
  assert.ok(translatable('Reviewing the current project requirements.'))
  for (const s of [
    'Please include API_KEY=not-real',
    'Read sk-testtest1234 now',
    'Password: x',
    'Authorization: Bearer test',
    'Please use github_pat_fake',
  ]) {
    assert.ok(unsafeText(s))
    assert.ok(!translatable(s))
  }
  for (const s of [
    'Reviewing C:\\local\\folder',
    'Read /home/alex today',
    'Use https://example.invalid now',
    '用 UI API 进行操作',
    'Visit test@example.invalid soon',
    'Check this <img src=x> now',
    'Code follows ' + String.fromCharCode(96) + 'code',
    'a'.repeat(3001),
  ])
    assert.ok(!translatable(s))
})

async function setup(t, handler, setupToken) {
  const requests = []
  const provider = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const data = JSON.parse(Buffer.concat(chunks).toString())
    requests.push({ data, path: req.url, headers: req.headers })
    handler(data, res)
  }).listen(0, '127.0.0.1')
  await once(provider, 'listening')
  const port = provider.address().port
  const app = createWorkbench({
    desktopToken: setupToken ? 'd'.repeat(64) : undefined,
    tutor: setupToken
      ? { setupToken }
      : { baseURL: 'http://127.0.0.1:' + port + '/v1', model: 'fake', apiKey: 'synthetic-key' },
  }).listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(async () => {
    await app.shutdown()
    provider.closeAllConnections()
    provider.close()
  })
  const base = 'http://127.0.0.1:' + app.address().port
  const html = await (await fetch(base)).text()
  assert.doesNotMatch(html, /synthetic-key/)
  if (setupToken) assert.ok(!html.includes(setupToken))
  const key = html.match(/name="xiyu-tutor" content="([a-f0-9]{64})"/)[1]
  const send = (body, headers = {}, signal) =>
    fetch(base + '/api/tutor', {
      method: 'POST',
      headers: {
        origin: base,
        'x-xiyu-tutor': key,
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
      signal,
    })
  return { requests, send, port, app }
}

const ask = { action: 'explain', mode: '讲解', text: '勾股定理' }
const translate = { action: 'translate', text: 'Reviewing the requirements.' }
test('desktop wizard uses native proof, never reuses a secret and rejects stale grants', async (t) => {
  const setupToken = '9'.repeat(64)
  const headers = { 'x-xiyu-setup': setupToken }
  const { requests, send, port } = await setup(
    t,
    (_, res) => res.end(JSON.stringify({ choices: [{ message: { content: '正常' } }] })),
    setupToken,
  )
  const settings = {
    action: 'configure',
    model: 'temporary',
    baseURL: 'http://127.0.0.1:' + port + '/v1',
    apiKey: 'synthetic-key',
  }
  assert.deepEqual(await (await send({ action: 'info' })).json(), { setup: true })
  assert.equal((await send(settings)).status, 403)
  assert.equal((await send(settings, { 'x-xiyu-setup': 'bad' })).status, 403)
  for (const extra of [
    { model: 'double word' },
    { model: 'synthetic-key' },
    { baseURL: 'http://untrusted.invalid' },
    { baseURL: 'https://model.invalid', apiKey: '' },
    { baseURL: settings.baseURL + '/chat/completions' },
    { baseURL: settings.baseURL + '?key=123' },
  ]) {
    assert.equal((await send({ ...settings, ...extra }, headers)).status, 400)
  }
  const info = await (await send(settings, headers)).json()
  assert.equal(info.model, settings.model)
  assert.ok(info.version)
  assert.doesNotMatch(JSON.stringify(info), /synthetic-key/)
  assert.equal(requests.length, 0)
  assert.equal((await send(ask)).status, 409)
  assert.equal((await send(settings, headers)).status, 409)
  assert.equal((await send({ ...ask, version: info.version })).status, 200)
  assert.equal(requests[0].headers.authorization, 'Bearer synthetic-key')
  const clear = { action: 'configure', clear: true, version: info.version }
  assert.equal((await send(clear)).status, 403)
  assert.equal((await send(clear, headers)).status, 200)
  const replacement = await (await send({ ...settings, apiKey: '' }, headers)).json()
  assert.notEqual(replacement.version, info.version)
  for (const body of [
    clear,
    { ...ask, version: info.version },
    { ...translate, version: info.version },
  ])
    assert.equal((await send(body, headers)).status, 409)
  assert.equal((await send({ ...translate, version: replacement.version })).status, 200)
  assert.equal(requests.length, 2)
  assert.equal(requests[1].headers.authorization, undefined)
})

test('desktop wizard refuses to detach an in-flight provider', async (t) => {
  const setupToken = '8'.repeat(64)
  const headers = { 'x-xiyu-setup': setupToken }
  const { send, port } = await setup(
    t,
    (_, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: {"choices":[{"delta":{"content":"first"}}]}\n\n')
    },
    setupToken,
  )
  const settings = {
    action: 'configure',
    model: 'local',
    baseURL: 'http://127.0.0.1:' + port + '/v1',
  }
  const { version } = await (await send(settings, headers)).json()
  const controller = new AbortController()
  const response = await send({ ...translate, version }, {}, controller.signal)
  assert.equal(response.status, 200)
  assert.deepEqual(
    await (await send({ action: 'configure', clear: true, version }, headers)).json(),
    { error: 'busy' },
  )
  controller.abort()
})

test('tutor validates requests, omits private fields and streams only public assistant content', async (t) => {
  const { requests, send, port } = await setup(t, (data, res) => {
    if (data.messages[1].content === translate.text) {
      res.end(
        JSON.stringify({
          choices: [{ message: { reasoning_content: 'private', content: '正在核对需求。' } }],
        }),
      )
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const delta = (part) => 'data: ' + JSON.stringify({ choices: [{ delta: part }] }) + '\r\n\r\n'
    res.write(
      ': ping\n\n' + delta({ reasoning_content: 'private', tool_calls: [{ name: 'danger' }] }),
    )
    const bytes = Buffer.from(delta({ content: '公式' }) + delta({ content: '举例' }))
    res.write(bytes.subarray(0, bytes.indexOf('公') + 1))
    res.end(
      Buffer.concat([bytes.subarray(bytes.indexOf('公') + 1), Buffer.from('data: [DONE]\n\n')]),
    )
  })
  assert.deepEqual(await (await send({ action: 'info' })).json(), {
    local: true,
    host: '127.0.0.1:' + port,
    model: 'fake',
  })
  assert.equal(
    (await send({ action: 'configure', clear: true }, { 'x-xiyu-setup': 'a'.repeat(64) })).status,
    403,
  )
  for (const headers of [
    { origin: 'http://localhost' },
    { 'x-xiyu-tutor': 'bad' },
    { 'content-type': 'text/plain' },
  ])
    assert.equal((await send(ask, headers)).status, 403)
  for (const data of [
    { ...ask, text: 'abc'.repeat(3000) },
    { ...ask, text: 'token=private' },
    { ...ask, mode: 'custom' },
    { action: 'stop' },
    { ...translate, text: 'Review C:\\Users\\me' },
    { ...ask, history: [{ role: 'system' }], question: 'continue' },
    null,
  ])
    assert.equal((await send(data)).status, 400)
  assert.equal((await send({ ...ask, text: 'a'.repeat(140000) })).status, 413)
  assert.equal(requests.length, 0)
  const result = await (
    await send({
      ...ask,
      question: '再解释',
      history: [{ question: '', answer: '旧答案' }],
      session: 'private',
      tools: [{}],
      messages: [{ role: 'system' }],
    })
  ).text()
  assert.deepEqual(result.trim().split('\n').map(JSON.parse), [
    { text: '公式' },
    { text: '举例' },
    { done: true },
  ])
  const request = requests[0]
  assert.equal(request.path, '/v1/chat/completions')
  assert.equal(request.headers.authorization, 'Bearer synthetic-key')
  assert.deepEqual(Object.keys(request.data).sort(), ['max_tokens', 'messages', 'model', 'stream'])
  assert.deepEqual(
    request.data.messages.map((m) => m.role),
    ['system', 'user', 'assistant', 'user'],
  )
  assert.doesNotMatch(JSON.stringify(request.data), /private|danger|session|synthetic-key/)
  assert.match(await (await send(translate)).text(), /正在核对需求。/)
})

test(
  'stopping a stream cancels the independent request and leaves translation available',
  { timeout: 12000 },
  async (t) => {
    let ended
    const stopped = new Promise((resolve) => {
      ended = resolve
    })
    const { send } = await setup(t, (data, res) => {
      if (data.messages[1].content === translate.text) {
        res.end(JSON.stringify({ choices: [{ message: { content: '正在核对。' } }] }))
        return
      }
      res.on('close', ended)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: {"choices":[{"delta":{"content":"first"}}]}\n\n')
    })
    const controller = new AbortController()
    const stream = await send(ask, {}, controller.signal)
    assert.equal(stream.status, 200)
    assert.equal((await send(ask)).status, 429)
    assert.equal((await send(translate)).status, 200)
    controller.abort()
    await stopped
  },
)

test('provider failures and incomplete streams cannot masquerade as success or leak details', async (t) => {
  const { send } = await setup(t, (data, res) => {
    if (data.messages[1].content === translate.text) {
      res.writeHead(401)
      res.end('private diagnostic')
    } else {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n')
    }
  })
  assert.deepEqual(await (await send(translate)).json(), { error: 'auth' })
  const result = await (await send(ask)).text()
  assert.match(result, /provider/)
  assert.doesNotMatch(result, /done/)
})
