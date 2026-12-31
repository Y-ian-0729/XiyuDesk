import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createCatalog } from '../bridge/catalog.js'
import { localBridge, startChannel } from '../bridge/channel.js'
import { compatible, hostFeatures, protocol } from '../bridge/compatibility.js'
import { createController } from '../bridge/controller.js'
import { createWorkbench } from '../server/http.js'
import { fixture } from './fixtures.js'

const source = 'private-session-source'
const secret = () => randomBytes(32).toString('hex')
const prompt = () => ({ kind: 'prompt', requestId: randomUUID(), text: '接着整理下一项。' })

// The HTTP service and plugin communicate over their actual loopback transports.
// All DSH services, paths and session contents are isolated test data.
async function setup(t) {
  const home = await mkdtemp(join(await realpath(tmpdir()), 'xiyu-fallback-'))
  const root = join(home, 'sessions')
  const directory = join(home, 'plugin')
  const descriptor = join(directory, 'dsh-bridge-v1.json')
  const token = secret()
  const bridge = localBridge({ directory, root })
  const server = createWorkbench({
    desktopToken: secret(),
    sync: { root, token, bridge },
  }).listen(0, '127.0.0.1')
  const hosts = []
  t.after(async () => {
    await server.shutdown()
    for (const host of hosts) await host.close()
    await rm(home, { recursive: true, maxRetries: 3 })
  })
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  async function post(path, body, status) {
    const response = await fetch(origin + '/api/sessions/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Xiyu-Sessions': token },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    assert.equal(response.status, status)
    assert.doesNotMatch(JSON.stringify(data), /private-|invisible|greeting|instance/)
    return data
  }
  const sync = (selected = null, dual = true) =>
    post('sync', { selected, version: null, ...(dual ? { control: true } : {}) }, 200)
  const act = (selected, grant, command, status = 409) =>
    post('act', { selected, grant, command }, status)
  async function disk() {
    const folder = join(root, '--private-project--', source)
    await mkdir(folder, { recursive: true })
    const rows = fixture('磁盘副本').split('\n').map(JSON.parse)
    rows[0].id = source
    await writeFile(
      join(folder, 'session.v4.jsonl'),
      rows.map((r) => JSON.stringify(r) + '\n').join(''),
    )
  }
  const sent = []
  const records = fixture('宿主会话')
    .split('\n')
    .slice(1)
    .map((row, seq) => ({ type: 'event', event: { ...JSON.parse(row), seq } }))
  const ctx = {
    on: () => () => {},
    agents: new Map(),
    workspaceRegistry: { archivedSessionIds: [], pinnedSessionIds: [source] },
    sessionController: {
      async list() {
        return {
          items: [
            {
              sessionId: source,
              cwd: 'private-workspace',
              blank: false,
              running: false,
              updatedAt: 1700000000000,
              projections: {
                kind: 'sequenced',
                asOfSeq: records.length - 1,
                values: { modelSelection: { lastUsed: { model: 'deepseek-flash' } } },
              },
            },
          ],
        }
      },
      async events() {
        return { records, cursor: records.length - 1, hasMore: false }
      },
      async state() {
        return { running: false, active: false, queue: [], pendingInput: [] }
      },
      async prompt(request) {
        sent.push(request)
        return { accepted: true }
      },
    },
  }
  async function connect() {
    const catalog = createCatalog(ctx)
    const controller = createController(ctx)
    const channel = await startChannel(
      {
        ...controller,
        list: catalog.list,
        history: catalog.history,
        features: () => hostFeatures(ctx),
      },
      { directory, root },
    )
    const close = async () => {
      await channel.close()
      catalog.dispose()
      controller.dispose()
    }
    hosts.push({ close })
    return close
  }
  return { sync, act, disk, connect, ctx, sent, descriptor, hosts, root, directory, bridge }
}

test('host sessions need no disk log and only authorized prompts are queued', async (t) => {
  const { connect, sync, act, sent, ctx } = await setup(t)
  await connect()
  const readOnly = await sync(null, false)
  assert.equal(readOnly.source, 'host')
  assert.equal(readOnly.control, undefined)
  const [item] = readOnly.items
  assert.equal(item.name, '宿主会话')
  assert.equal(item.pinned, true)
  assert.equal(item.model, 'deepseek-flash')
  assert.deepEqual(item.usage, { input: 1600, output: 125 })
  const selected = item.id
  assert.match((await sync(selected, false)).detail.summary, /先准备资料/)
  assert.equal((await act(selected, randomUUID(), prompt())).code, 'STALE')
  const live = await sync(selected)
  assert.equal(live.control.online, true)
  assert.equal(live.control.info.features.catalog, true)
  assert.equal(live.detail.id, selected)
  const { grant } = live.control
  const command = prompt()
  assert.deepEqual(await act(selected, grant, command, 200), { accepted: true })
  assert.deepEqual(sent, [
    {
      sessionId: source,
      requestId: command.requestId,
      mode: 'queue',
      content: [{ type: 'text', text: command.text }],
    },
  ])
  ctx.workspaceRegistry.archivedSessionIds.push(source)
  assert.equal((await act(selected, grant, prompt())).code, 'STALE')
  assert.equal(sent.length, 1)
})

test('disconnect preserves disk visibility, invalidates grants and rebinds after host restart', async (t) => {
  const { connect, sync, act, sent, disk } = await setup(t)
  await disk()
  const close = await connect()
  const selected = (await sync()).items[0].id
  const live = await sync(selected)
  assert.equal(live.source, 'host')
  await close()
  const offline = await sync(selected)
  assert.equal(offline.source, 'disk')
  assert.equal(offline.fallback, 'OFFLINE')
  assert.equal(offline.items[0].id, selected)
  assert.equal(offline.items[0].name, '磁盘副本')
  assert.match(offline.detail.summary, /先准备资料/)
  assert.equal(offline.control.online, false)
  assert.equal(offline.control.grant, null)
  assert.equal((await act(selected, live.control.grant, prompt())).code, 'STALE')
  await connect()
  const restored = await sync(selected)
  assert.equal(restored.source, 'host')
  assert.equal(restored.detail.id, selected)
  assert.notEqual(restored.control.grant, live.control.grant)
  assert.equal((await act(selected, live.control.grant, prompt())).code, 'STALE')
  await sync(selected, false)
  assert.equal((await act(selected, restored.control.grant, prompt())).code, 'STALE')
  assert.equal(sent.length, 0)
})

test('a capability disappearing during selection blocks writes at both channel boundaries', async (t) => {
  const { connect, sync, act, ctx, sent, bridge } = await setup(t)
  await connect()
  const selected = (await sync()).items[0].id
  const live = await sync(selected)
  assert.equal(live.control.info.features.prompt, true)
  delete ctx.sessionController.prompt
  assert.equal((await act(selected, live.control.grant, prompt())).code, 'UNSUPPORTED')
  const reduced = await sync(selected)
  assert.equal(reduced.control.info.features.prompt, false)
  assert.match(reduced.detail.summary, /先准备资料/)
  assert.notEqual(reduced.control.grant, live.control.grant)
  assert.equal((await act(selected, live.control.grant, prompt())).code, 'STALE')
  await assert.rejects(bridge.perform(source, prompt(), (await bridge.catalog()).instance), {
    code: 'UNSUPPORTED',
  })
  assert.equal(sent.length, 0)
})

test('unknown protocol or mismatched profile never authorizes writes against the fallback copy', async (t) => {
  const { disk, connect, sync, act, descriptor, root, sent } = await setup(t)
  await disk()
  await connect()
  const selected = (await sync()).items[0].id
  const live = await sync(selected)
  const original = JSON.parse(await readFile(descriptor, 'utf8'))
  for (const [patch, code] of [
    [{ protocol: protocol + 1 }, 'INCOMPATIBLE'],
    [{ root: join(root, 'other') }, 'MISMATCH'],
  ]) {
    await writeFile(descriptor, JSON.stringify({ ...original, ...patch }))
    const fallback = await sync(selected)
    assert.equal(fallback.source, 'disk')
    assert.equal(fallback.fallback, code)
    assert.equal(fallback.control.code, code)
    assert.equal(fallback.control.grant, null)
    assert.match(fallback.detail.summary, /先准备资料/)
    assert.equal((await act(selected, live.control.grant, prompt())).code, 'STALE')
  }
  assert.equal(compatible({ protocol: protocol + 1, version: '1.0.0' }), null)
  assert.equal(sent.length, 0)
})

async function hostWithoutInfo(t, advertisedProtocol) {
  const { disk, sync, act, descriptor, root, directory, hosts, bridge } = await setup(t)
  await disk()
  const greeting = secret()
  const key = secret()
  const requests = []
  const server = createServer((socket) => {
    socket.setEncoding('utf8')
    socket.write(JSON.stringify({ greeting }) + '\n')
    let data = ''
    socket.on('data', (buffer) => {
      data += buffer
      if (!data.endsWith('\n')) return
      const request = JSON.parse(data)
      requests.push(request)
      const result = request.command
        ? { accepted: true }
        : request.sessionId === null
          ? { ready: true }
          : { running: false, runId: null, queued: 0, canContinue: false, approvals: [] }
      socket.end(JSON.stringify({ result }) + '\n')
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  hosts.push({ close: () => new Promise((resolve) => server.close(resolve)) })
  await mkdir(directory)
  await writeFile(
    descriptor,
    JSON.stringify({
      root,
      instance: randomUUID(),
      port: server.address().port,
      protocol: advertisedProtocol,
      key,
      greeting,
    }),
    { mode: 0o600 },
  )
  return { sync, act, key, requests, bridge }
}

test('a host declaring protocol v1 without info cannot downgrade to legacy permissions', async (t) => {
  const { sync, act, requests, bridge } = await hostWithoutInfo(t, protocol)
  await assert.rejects(bridge.inspect(source), { code: 'INCOMPATIBLE' })
  const index = await sync()
  assert.equal(index.source, 'disk')
  assert.equal(index.fallback, 'INCOMPATIBLE')
  const selected = index.items[0].id
  const { control, detail } = await sync(selected)
  assert.equal(control.online, false)
  assert.equal(control.grant, null)
  assert.match(detail.summary, /先准备资料/)
  assert.equal((await act(selected, randomUUID(), prompt())).code, 'STALE')
  assert.ok(requests.every((request) => !request.command))
})

test('legacy 0.5 host receives no catalog requests or unsupported queue commands', async (t) => {
  const { sync, act, key, requests } = await hostWithoutInfo(t)
  const index = await sync()
  assert.equal(index.source, 'disk')
  const selected = index.items[0].id
  const { control, detail } = await sync(selected)
  assert.equal(control.info.legacy, true)
  assert.equal(control.info.features.resumeQueue, false)
  assert.match(detail.summary, /先准备资料/)
  const queue = { kind: 'resumeQueue', queueId: randomUUID() }
  assert.equal((await act(selected, control.grant, queue)).code, 'UNSUPPORTED')
  assert.ok(requests.every((r) => r.key === key && !r.read && !r.command))
  assert.deepEqual(
    requests.map((r) => r.sessionId),
    [null, source],
  )
  const command = prompt()
  assert.deepEqual(await act(selected, control.grant, command, 200), { accepted: true })
  assert.deepEqual(requests.at(-1), { key, sessionId: source, command })
})

for (const [label, code, fail] of [
  [
    'a denied catalog',
    'DENIED',
    (ctx) => {
      ctx.remoteAccess = { allows: () => false }
      ctx.sessionController.list = async () => {
        throw Object.assign(new Error('private-host-error'), { code: 'gateway/forbidden' })
      }
    },
  ],
  [
    'an unsupported history schema',
    'UNSUPPORTED',
    (ctx) => {
      ctx.sessionController.events = async () => ({ cursor: 44, records: [], hasMore: false })
    },
  ],
]) {
  test(label + ' leaves disk details readable and revokes control', async (t) => {
    const { disk, connect, sync, ctx, act, sent } = await setup(t)
    await disk()
    fail(ctx)
    await connect()
    const index = await sync()
    assert.equal(index.source, 'disk')
    assert.equal(index.fallback, code)
    assert.equal(index.control.online, false)
    assert.equal(index.items[0].name, '磁盘副本')
    const selected = index.items[0].id
    const focus = await sync(selected)
    assert.equal(focus.source, 'disk')
    assert.equal(focus.fallback, code)
    assert.equal(focus.control.online, false)
    assert.equal(focus.control.grant, null)
    assert.match(focus.detail.summary, /先准备资料/)
    assert.equal((await act(selected, randomUUID(), prompt())).code, 'STALE')
    assert.equal(sent.length, 0)
  })
}

test('read-only fallback stays stable on unchanged corrupt files and recovers after repair', async (t) => {
  const { disk, connect, sync, root } = await setup(t)
  await disk()
  await writeFile(join(root, '--private-project--', source, 'session.v4.jsonl'), 'incompatible\n')
  await connect()
  assert.equal((await sync(null, false)).skipped, 1)
  const first = await sync(null, false)
  const selected = first.items[0].id
  for (let i = 0; i < 3; i++) {
    const next = await sync(selected, false)
    assert.equal(next.source, 'host')
    assert.equal(next.items[0].id, selected)
    assert.equal(next.control, undefined)
  }
  await disk()
  const repaired = await sync(selected, false)
  assert.equal(repaired.source, 'disk')
  assert.equal(repaired.items[0].id, selected)
  assert.equal(repaired.items[0].name, '磁盘副本')
})

test('a gateway without an active approval service never advertises decisions', () => {
  const ctx = {
    agents: new Map(),
    workspaceRegistry: { archivedSessionIds: [] },
    connection: { createSharedFetchHandler() {}, browserPeer: { interactions: 'answer' } },
    typertGateway: { wireStream: { open() {} }, getPendingRemoteEvents() {} },
    sessionController: { projections() {}, prompt() {}, state() {}, cancel() {} },
  }
  const degraded = hostFeatures(ctx)
  assert.equal(degraded.approval, false)
  assert.equal(degraded.stop, true)
  assert.equal(degraded.prompt, true)
  ctx.approval = { request() {} }
  assert.equal(hostFeatures(ctx).approval, true)
})
