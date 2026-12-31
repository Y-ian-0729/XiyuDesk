// Windows, Node 24. Pass the npm install prefix containing dsh, dsh-base
// and dsh-web-app installed at the same exact version with --ignore-scripts.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { localBridge } from '../../bridge/channel.js'

const here = import.meta.dirname
assert.equal(process.platform, 'win32', 'This host probe runs on Windows')
assert.ok(process.argv[2], 'Usage: node test/compat/run.mjs <npm-install-prefix>')
const modules = realpathSync.native(resolve(process.argv[2], 'node_modules'))
const upstream = join(modules, '@deepseek-ai')
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
const write = (file, data) =>
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
const cli = json(join(upstream, 'dsh', 'package.json'))
for (const pkg of ['dsh-base', 'dsh-web-app'])
  assert.equal(json(join(upstream, pkg, 'package.json')).version, cli.version)
console.log('Checking DSH', cli.version, 'with Node', process.version)

const temp = realpathSync.native(tmpdir())
const root = mkdtempSync(join(temp, 'xiyu-compat-'))
const identity = lstatSync(root, { bigint: true })
const home = join(root, 'dsh')
const profile = join(home, 'profiles', 'compat')
const sessionId = randomUUID()
const markers = (key) => existsSync(join(root, key))
const host = '127.0.0.1'
const mock = createServer()
const inputs = []
let child,
  failure,
  bootError = ''
function exitSummary() {
  // Log only short, recognized categories. Never forward the host's raw
  // output, URLs, paths, stack traces, API payloads or environment values.
  const codes = [
    ...new Set(
      bootError.match(
        /\b(?:ERR_[A-Z_]{2,60}|EACCES|EPERM|ENOENT|EADDRINUSE|MODULE_NOT_FOUND|SyntaxError|TypeError|ReferenceError|RangeError|FiberError)\b/g,
      ),
    ),
  ]
  const categories = [
    'fs.read',
    'fs.write',
    'FileSystemRead',
    'FileSystemWrite',
    'child_process',
    'native addon',
    'native binding',
    'config',
    'worker',
    'Cannot find',
    'not found',
    'permission',
    'systemPrompt',
    'package.json',
    'node_modules',
    'profile',
    'userInfo',
    'CPU',
    'Unsupported',
    'invalid',
    'guard.mjs',
    'node:internal',
    'ELECTRON_RUN_AS_NODE',
    'Missing isolated runtime',
    'AMD64',
    'DLL',
    'Error:',
    'Failed to load',
    'cannot be loaded',
    'Access to this API',
    'access denied',
    'configuration',
  ].filter((term) => bootError.includes(term))
  return JSON.stringify({
    exit: child.exitCode,
    signal: child.signalCode,
    guarded: markers('guarded'),
    bridge: markers('XiyuDesk'),
    codes,
    categories,
  })
}

function install(origin) {
  mkdirSync(join(root, '.git')) // Stop workspace discovery at the synthetic project.
  const fixture = 'dsh-plugin-xiyu-compat-fixture'
  const source = resolve(here, '../../bridge')
  const bridge = json(join(source, 'package.json'))
  const folder = (id) => join(profile, 'node_modules', id)
  for (const id of [bridge.name, fixture]) mkdirSync(folder(id), { recursive: true })
  for (const file of bridge.files) {
    assert.equal(file, basename(file))
    copyFileSync(join(source, file), join(folder(bridge.name), file))
  }
  copyFileSync(join(here, 'fixture.mjs'), join(folder(fixture), 'fixture.mjs'))
  copyFileSync(join(here, 'guard.mjs'), join(root, 'guard.mjs'))
  write(join(folder(fixture), 'package.json'), {
    name: fixture,
    version: '0.0.0',
    type: 'module',
    main: './fixture.mjs',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  })
  write(
    join(folder(fixture), 'cordis.patch.yml'),
    '- insert:\n    - id: compat-fixture\n      name: ' + fixture + '\n',
  )
  const bundles = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', bridge.name, fixture]
  write(join(profile, 'package.json'), {
    name: 'dsh-profile-compat',
    private: true,
    dsh: { profile: { bundles } },
    dependencies: Object.fromEntries(
      [bridge.name, fixture].map((id) => [id, 'file:node_modules/' + id]),
    ),
  })
  const disabled = [
    'agent-instructions',
    'skill-filesystem',
    'session-title-llm',
    'session-log-deepseek',
    'plugin-package-inventory-deepseek',
    'deepseek-llm-api-extensions',
    'llm-deepseek-account',
  ]
  // alpha.1 awaits systemPrompt while starting approval, before dsh-base
  // mounts it. Declare the dependency in this disposable profile only.
  const approvalOrder =
    cli.version === '0.4.1-alpha.1'
      ? '- id: approval\n  inject: [sessionProjections, systemPrompt]\n'
      : ''
  if (approvalOrder)
    console.log(
      'DSH 0.4.1-alpha.1 can fail to start approval in its default profile. The test profile waits for systemPrompt before loading approval.',
    )
  write(
    join(profile, 'cordis.patch.yml'),
    disabled.map((id) => '- id: ' + id + '\n  disabled: true\n  config: {}\n').join('') +
      approvalOrder +
      '- id: llm-deepseek\n  config:\n    baseURL: ' +
      origin +
      '\n    apiKeyEnv: MOCK_KEY\n    thinking: disabled\n    models:\n      - id: deepseek-flash\n',
  )
}

function launch(origin) {
  // Use an allowlist. Never inherit npm, GitHub, provider, proxy or user configuration.
  const { SystemRoot, SystemDrive, ComSpec, PATHEXT } = process.env
  const env = {
    SystemRoot,
    SystemDrive,
    ComSpec,
    PATHEXT,
    WINDIR: SystemRoot,
    PATH: join(SystemRoot, 'System32'),
    HOME: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    TEMP: root,
    TMP: root,
    XDG_CONFIG_HOME: root,
    XDG_CACHE_HOME: root,
    XDG_DATA_HOME: root,
    CI: 'true',
    DSH_HOME: home,
    DSH_TELEMETRY_DISABLED: 'true',
    DSH_PERMISSION_MODE: 'read-only',
    PROBE_SESSION: sessionId,
    MOCK_KEY: 'synthetic-only',
    DEEPSEEK_BASE_URL: origin,
  }
  // DSH's Cordis loader requires native bindings. Never run this probe with
  // untrusted packages. No host output is forwarded to CI logs.
  const proc = spawn(
    process.execPath,
    [
      '--permission',
      '--allow-addons',
      '--allow-fs-read=' + modules,
      '--allow-fs-read=' + root,
      '--allow-fs-write=' + root,
      '--import',
      pathToFileURL(join(root, 'guard.mjs')).href,
      join(upstream, 'dsh', cli.bin.dsh),
      '--profile',
      'compat',
      '--no-open',
      '--host',
      host,
      '--port',
      '0',
    ],
    { cwd: root, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], timeout: 100000 },
  )
  proc.stderr.setEncoding('utf8')
  proc.stderr.on('data', (text) => {
    bootError = (bootError + text).slice(-8192)
  })
  return proc
}

async function respond(req, res) {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    assert.ok(body.length < 2 * 1024 * 1024)
  }
  const { messages, model } = JSON.parse(body)
  assert.ok(Array.isArray(messages))
  inputs.push(JSON.stringify(messages))
  const n = inputs.length
  if (n === 2) return // Stay in flight until the bridge cancels the turn.
  assert.ok(n <= 3)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const send = (type, fields) =>
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n')
  const usage = { input_tokens: 20, output_tokens: 8 }
  send('message_start', {
    message: {
      id: 'msg_' + n,
      type: 'message',
      role: 'assistant',
      content: [],
      model,
      stop_reason: null,
      stop_sequence: null,
      usage: { ...usage, output_tokens: 0 },
    },
  })
  send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
  send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'reply-' + n } })
  send('content_block_stop', { index: 0 })
  send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage })
  send('message_stop', {})
  res.end()
}

async function until(label, condition) {
  const end = Date.now() + 35000
  while (Date.now() < end) {
    assert.ok(!markers('blocked') && !markers('failed') && !failure, 'Probe failed during ' + label)
    assert.ok(child.exitCode === null && child.signalCode === null, 'Host exited during ' + label)
    const result = await condition()
    if (result) return result
    await sleep(100)
  }
  throw Error('Timed out during ' + label)
}

async function exercise() {
  await until('initial turn', () => markers('ready'))
  assert.ok(markers('guarded'))
  const api = localBridge({ root: join(home, 'sessions'), directory: join(root, 'XiyuDesk') })
  const { instance, items, info } = await api.catalog()
  for (const name of ['catalog', 'prompt', 'approval', 'stop']) assert.ok(info.features[name], name)
  assert.equal(items.length, 1)
  assert.equal(items[0].id, sessionId)
  const history = () => api.history(sessionId, instance)
  const log = await history()
  assert.equal(log.partial, false)
  assert.ok(log.events.some((e) => e.data.message?.content?.[0]?.text === 'reply-1'))
  assert.equal(
    /synthetic-only|request\/context|reasoning|system\/message/.test(JSON.stringify(log)),
    false,
  )
  console.log('Catalog and public history passed')
  const read = async () => (await api.inspect(sessionId)).state
  const act = async (command) =>
    assert.equal((await api.perform(sessionId, command, instance)).accepted, true)
  const prompt = (text) => act({ kind: 'prompt', requestId: randomUUID(), text })
  await prompt('second')
  const card = await until('approval', async () => inputs[1] && (await read()).approvals[0])
  assert.ok(inputs[1].includes('reply-1') && inputs[1].includes('second'))
  assert.equal(card.title, 'compat_fixture')
  assert.ok(card.detail.includes('synthetic'))
  await act({ kind: 'approval', approvalId: card.id, decision: 'allow-once' })
  await until('approval receipt', () => markers('approved'))
  await prompt('queued')
  const runId = await until('queue', async () => {
    const state = await read()
    return state.queued === 1 && state.running && state.runId
  })
  await act({ kind: 'stop', runId })
  const stopped = await until('stop', async () => {
    const state = await read()
    return !state.running && state.queued === 1 && state
  })
  console.log('Original-session prompt, approval and stop passed')
  assert.equal(info.features.resumeQueue, markers('resumeQueue'))
  if (info.features.resumeQueue) {
    assert.ok(stopped.queueId)
    await act({ kind: 'resumeQueue', queueId: stopped.queueId })
    await until('resumeQueue', async () => inputs[2] && !(await read()).running)
    assert.ok(inputs[2].includes('queued'))
    assert.equal((await read()).queued, 0)
    assert.ok((await history()).events.some((e) => e.data.message?.content?.[0]?.text === 'reply-3'))
    console.log('Queue resumption passed')
  } else {
    assert.equal(stopped.queueId, null)
    console.log('Queue resumption unavailable on this host')
  }
}

try {
  mock.on('request', (req, res) =>
    respond(req, res).catch(() => {
      failure = true
      res.destroy()
    }),
  )
  await new Promise((resolve) => mock.listen(0, host, resolve))
  const origin = 'http://' + host + ':' + mock.address().port
  install(origin)
  child = launch(origin)
  await exercise()
  assert.ok(!markers('blocked') && !markers('failed') && !failure)
} catch (error) {
  if (child) console.error('Isolated host diagnostics', exitSummary())
  throw error
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, 'close')
    child.kill()
    await closed
  }
  mock.closeAllConnections()
  mock.close()
  const actual = lstatSync(root, { bigint: true })
  assert.ok(dirname(root) === temp && realpathSync.native(root) === root && actual.isDirectory())
  assert.ok(actual.ino === identity.ino && actual.dev === identity.dev)
  rmSync(root, { recursive: true, maxRetries: 5, retryDelay: 150 })
}
