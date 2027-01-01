import { once } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createWorkbench } from '../../server/http.js'
import { archive } from '../fixtures.js'
import { examples } from './examples.mjs'
import { diskFixture } from './disk.mjs'

// The real same-origin HTTP + mirror + grant boundary, with no DSH resolver,
// persistent credentials, real session root or access to a model.
const temp = await mkdtemp(join(tmpdir(), 'xiyu-native-sessions-'))
const token = randomBytes(32).toString('hex')
const instance = randomUUID()
const runId = randomUUID()
const queueId = randomUUID()
const approvalId = randomUUID()
const commands = []
let inspections = 0
const events = [
  ['session/title', { title: '工作台 · 集成测试' }],
  ['turn/start', {}],
  [
    'user/message',
    { source: { kind: 'user' }, content: [{ type: 'text', text: '验证原生工作台' }] },
  ],
  ['tool/call', { callId: '1', name: '截图', arguments: { size: 123, token: 'DO_NOT_SHOW' } }],
  [
    'tool/result',
    { message: { toolCallId: '1', content: [{ type: 'text', text: '核对工具输出' }] } },
  ],
  [
    'assistant/message',
    {
      message: { content: [{ type: 'text', text: '验证成功。' }] },
      usage: { inputTokens: 215, outputTokens: 52 },
    },
  ],
  ['turn/end', { reason: { kind: 'completed' } }],
].map(([type, data]) => ({ time: Date.now(), type, data, surfaceOp: 'append' }))
const bridge = {
  async catalog() {
    return {
      instance,
      items: ['alpha', 'beta'].map((id, i) => ({ id, stamp: '1', modified: 5000 - i })),
    }
  },
  async history(id) {
    const source =
      id === 'alpha'
        ? events
        : [
            { ...events[0], data: { title: '大型会话' } },
            ...Array(2000).fill(events.slice(1)).flat(),
          ]
    return { header: { id, model: 'Fixture' }, events: source, partial: false }
  },
  async inspect(id) {
    const features = { approval: true, stop: true, resumeQueue: true, continue: true, prompt: true }
    const n = commands.length
    if (id === 'alpha') inspections++
    return {
      instance,
      info: { features },
      state: {
        running: n < 2,
        runId: n < 2 ? runId : null,
        canContinue: n === 3,
        queued: n === 2 ? 2 : 0,
        queueId: n === 2 ? queueId : null,
        approvals:
          n === 0
            ? [
                {
                  id: approvalId,
                  title: '核对请求',
                  detail: inspections <= 1 ? '原请求' : '内容变更',
                },
              ]
            : [],
      },
    }
  },
  async perform(id, command, selected) {
    assert.equal(id, 'alpha')
    assert.equal(selected, instance)
    commands.push(command)
    if (commands.length === 5) throw new Error('simulate lost acknowledgement')
    return { accepted: true }
  },
}
const server = createWorkbench({
  componentStore: { version: (id) => (id === 'archive' ? '0.28.0' : null) },
  sampleToken: token,
  desktopToken: randomBytes(32).toString('hex'),
  sync: { token, root: temp, bridge },
}).listen(0, '127.0.0.1')
const paths = []
server.on('request', (req) => {
  paths.push(req.url)
  assert.equal(req.headers['sec-fetch-site'], 'same-origin')
})
try {
  await once(server, 'listening')
  const root = 'http://127.0.0.1:' + server.address().port + '/'
  const text = [{ type: 'session', version: 4 }, ...events, { ...events[4], private: true }]
    .map((row) => JSON.stringify(row))
    .join('\n')
  const corrupt = archive(text, 'session.jsonl', false)
  corrupt[58] ^= 1
  const files = {
    'local.jsonl': text,
    'deflated.zip': archive(text),
    'stored.zip': archive(text, 'session.jsonl', false),
    'corrupt.zip': corrupt,
    'nested.zip': archive(text, 'other/session.jsonl'),
    'private.jsonl': JSON.stringify({ type: 'session', private: true }) + '\n' + text,
    'encoding.jsonl': Buffer.of(0xff, 0xfe, 1),
  }
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(temp, name), bytes)
  const disk = await diskFixture(temp)
  const probe = spawn(
    'dotnet',
    [join(import.meta.dirname, 'bin/Release/net10.0-windows10.0.17763.0/NativeSessions.dll'), root],
    {
      windowsHide: true,
      timeout: 60000,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: {
        ...process.env,
        LOCALAPPDATA: temp,
        DSH_HOME: temp,
        XIYU_DSH_SESSIONS: disk,
        XIYU_TEST_TOKEN: token,
      },
    },
  )
  const [code] = await once(probe, 'exit')
  assert.equal(code, 0, 'native sessions probe failed')
  assert.equal(
    paths.includes('/api/native/examples'),
    false,
    'embedded samples do not contact the service',
  )
  assert.equal(
    paths.includes('/api/native/archive'),
    false,
    'archives are projected entirely in process',
  )
  assert.equal(paths[0], '/api/sessions/sync')
  for (const [name, bytes] of Object.entries(files))
    assert.deepEqual(await readFile(join(temp, name)), Buffer.from(bytes))
  assert.equal(paths.at(-1), '/api/sessions/end')
  assert.deepEqual(
    commands.map((c) => c.kind),
    ['approval', 'stop', 'resumeQueue', 'continue', 'prompt', 'prompt'],
  )
  assert.deepEqual(commands[0], { kind: 'approval', decision: 'allow-once', approvalId })
  assert.equal(commands[1].runId, runId)
  assert.equal(commands[2].queueId, queueId)
  assert.equal(commands[4].text, '保留草稿')
  assert.equal(commands[5].text, '重试并验证')
  assert.notEqual(commands[4].requestId, commands[5].requestId)
  const importWith = (headers) =>
    fetch(root + 'api/native/archive', {
      method: 'POST',
      body: text,
      headers: {
        origin: root.slice(0, -1),
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
        'x-xiyu-sync': token,
        ...headers,
      },
    })
  assert.equal((await importWith({ 'x-xiyu-sync': 'invalid' })).status, 403)
  assert.equal((await importWith({ origin: 'http://localhost' })).status, 403)
  assert.equal((await importWith({ 'content-type': 'application/json' })).status, 415)
  const reference = await fetch(root + 'api/native/examples', {
    method: 'POST',
    headers: { origin: root.slice(0, -1), 'sec-fetch-site': 'same-origin', 'x-xiyu-sync': token },
  })
  assert.deepEqual(await reference.json(), examples)
  console.log('Native session integration passed')
} finally {
  await server.shutdown()
  await rm(temp, { recursive: true, force: true })
}
