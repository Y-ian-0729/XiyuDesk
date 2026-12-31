import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createController, inject } from '../bridge/controller.js'

const id = 'synthetic-session'
const prompt = (text) => ({ kind: 'prompt', requestId: randomUUID(), text })
const retry = () => ({ kind: 'continue', requestId: randomUUID() })
const answer = (card, decision = 'allow-once') => ({ kind: 'approval', approvalId: card.id, decision })
const resume = (queueId) => ({ kind: 'resumeQueue', queueId })
const input = (id, placement = 'queued') => ({
  id,
  placement,
  content: [{ type: 'text', text: 'private-' + id }],
})

// An isolated stand-in for the Host's public service interfaces. No DSH profile,
// filesystem, real peer, network listener or provider is used by these tests.
function setup(t) {
  const bus = new EventEmitter()
  const events = []
  const session = {
    id,
    header: { id, cwd: 'private-workspace' },
    get seq() {
      return events.length
    },
    async readEvents(start, end) {
      return events.slice(start, end)
    },
    append(type, data = {}) {
      const event = { type, data, seq: events.length }
      events.push(event)
      bus.emit('session/event', session, event)
    },
  }
  const agent = { id, session, status: 'running' }
  const agents = new Map([[id, agent]])
  const pending = [],
    sent = [],
    replies = [],
    cancelled = []
  const clients = new Set()
  const peer = {
    signal: new AbortController().signal,
    interactions: 'answer',
    principal: { kind: 'owner' },
  }
  const ctx = {
    agents,
    on(name, handler) {
      bus.on(name, handler)
      return () => bus.off(name, handler)
    },
    queue: [],
    ending: null,
    workspaceRegistry: { archivedSessionIds: [] },
    sessionController: {
      async state({ sessionId }, signal) {
        signal.throwIfAborted()
        if (sessionId !== id) throw Object.assign(new Error('private'), { code: 'session/not-found' })
        return {
          cursor: session.seq - 1,
          running: agents.get(id)?.status === 'running',
          active: agents.has(id),
          queue: agents.has(id) ? ctx.queue : null,
          pendingInput: pending
            .filter((item) => item.agentId === id)
            .map((item) => (item.event === 'approval/request' ? 'approval' : 'question')),
        }
      },
      async projections() {
        return {
          kind: 'sequenced',
          values: {
            conversationContinuation: ctx.ending,
            permissions: { currentValue: ctx.permission },
          },
        }
      },
      async prompt(request, signal) {
        signal.throwIfAborted()
        sent.push(request)
        return { accepted: true }
      },
      cancel({ sessionId }) {
        cancelled.push(sessionId)
        return { accepted: true }
      },
    },
    typertGateway: {
      getPendingRemoteEvents: () => pending.map(({ event, agentId }) => ({ event, agentId })),
      wireStream: {
        async *open(endpoint, payload, uplink, currentPeer, signal) {
          assert.equal(endpoint, '$events')
          assert.deepEqual(payload, { args: {} })
          assert.equal((await uplink.next()).done, true)
          assert.equal(currentPeer, peer)
          const clientId = randomUUID()
          clients.add(clientId)
          try {
            signal.throwIfAborted()
            yield { type: 'ready', clientId, host: { home: 'private-home' } }
            yield* pending.slice()
          } finally {
            clients.delete(clientId)
          }
        },
      },
    },
    connection: {
      browserPeer: peer,
      createSharedFetchHandler(channel) {
        assert.equal(channel, '/api')
        return {
          async fetch(request, currentPeer) {
            assert.equal(currentPeer, peer)
            assert.equal(request.method, 'POST')
            assert.equal(request.url, 'http://localhost/api/$events/result')
            const { type, rpcId, method, payload } = await request.json()
            assert.equal(type, 'client-request')
            assert.equal(method, '$events/result')
            const { clientId, outcome, eventId } = payload.args
            assert.ok(clients.has(clientId))
            assert.equal(outcome.kind, 'result')
            const index = pending.findIndex((item) => item.eventId === eventId)
            assert.ok(index >= 0)
            const [item] = pending.splice(index, 1)
            replies.push({ eventId, outcome: outcome.value })
            if (ctx.noReceipt) ctx.noReceipt.resolve()
            else
              session.append('approval/decided', {
                id: item.auditId,
                outcome: ctx.racedOutcome ?? outcome.value,
              })
            return Response.json({ type: 'server-response', rpcId, result: { ok: true } })
          },
        }
      },
    },
  }
  function ask(raw = '{"command":"echo hello"}', fields = {}) {
    const request = { callId: randomUUID(), toolName: 'test_tool', reason: '请求运行', ...fields }
    const item = {
      type: 'waterfall',
      agentId: id,
      event: 'approval/request',
      eventId: randomUUID(),
      auditId: randomUUID(),
      request,
    }
    const { callId, toolName, reason } = request
    session.append('tool/call', { turn: 1, step: 1, callId, name: toolName, arguments: raw })
    session.append('approval/asked', { callId, toolName, reason, id: item.auditId })
    pending.push(item)
    return item
  }
  for (const service of inject) assert.ok(ctx[service])
  const api = createController(ctx)
  t.after(() => {
    api.dispose()
    assert.equal(bus.eventNames().length, 0)
    assert.equal(clients.size, 0)
  })
  return { api, agent, agents, session, ctx, bus, pending, ask, sent, replies, cancelled, clients }
}

test('passive inspection, historical admission and queued followups all keep the original identity', async (t) => {
  const { api, agent, agents, ctx, sent } = setup(t)
  agents.delete(id)
  assert.deepEqual(await api.inspect(id), {
    running: false,
    canContinue: false,
    runId: null,
    queueId: null,
    queued: 0,
    approvals: [],
    pendingInput: false,
  })
  assert.equal(agents.size, 0)
  const first = prompt('继续修改')
  await api.perform(id, first)
  agents.set(id, agent)
  const second = prompt('下一轮检查')
  await api.perform(id, second)
  assert.deepEqual(
    sent,
    [first, second].map(({ requestId, text }) => ({
      sessionId: id,
      requestId,
      mode: 'queue',
      content: [{ type: 'text', text }],
    })),
  )
  ctx.queue = [{ placement: 'queued' }, { placement: 'steering' }, { placement: 'context' }]
  assert.equal((await api.inspect(id)).queued, 2)
})

test('empty continuation is sent only when an exact DSH projection allows it', async (t) => {
  const { api, agent, sent, ctx } = setup(t)
  ctx.ending = 5
  await assert.rejects(api.perform(id, retry()), { code: 'BUSY' })
  agent.status = 'idle'
  ctx.queue = [{ placement: 'queued' }]
  await assert.rejects(api.perform(id, retry()), { code: 'BUSY' })
  ctx.queue = []
  const command = retry()
  assert.equal((await api.inspect(id)).canContinue, true)
  await api.perform(id, command)
  assert.deepEqual(sent, [{ sessionId: id, requestId: command.requestId, mode: 'queue', content: [] }])
  ctx.sessionController.projections = () => ({
    kind: 'migration-required',
    values: { conversationContinuation: 9 },
  })
  await assert.rejects(api.perform(id, retry()), { code: 'BUSY' })
})

test('DSH 0.4 resumes an idle queue exactly once without adding or exposing prompts', async (t) => {
  const { api, ctx, agent, sent } = setup(t)
  const woken = []
  ctx.sessionController.resumeQueue = async (request) => {
    woken.push(request)
    return { accepted: true }
  }
  ctx.queue = [input('one'), input('two', 'steering'), input('context', 'context')]
  assert.equal((await api.inspect(id)).queueId, null)
  agent.status = 'idle'
  const state = await api.inspect(id)
  assert.equal(state.queued, 2)
  assert.match(state.queueId, /^[a-f0-9-]{36}$/)
  assert.doesNotMatch(JSON.stringify(state), /private|steering|context/)
  assert.equal((await api.inspect(id)).queueId, state.queueId)
  await assert.rejects(api.perform(id, resume(randomUUID())), { code: 'STALE' })
  assert.deepEqual(await api.perform(id, resume(state.queueId)), { accepted: true })
  await assert.rejects(api.perform(id, resume(state.queueId)), { code: 'STALE' })
  assert.deepEqual(woken, [{ sessionId: id }])
  assert.deepEqual(sent, [])
})

test('queue edits, reordered items, approvals, replacements and timeout invalidate the reviewed action', async (t) => {
  const { api, ctx, agent, agents, pending, session } = setup(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  let calls = 0
  ctx.sessionController.resumeQueue = async () => {
    calls++
    return { accepted: true }
  }
  agent.status = 'idle'
  ctx.queue = [input('a'), input('b')]
  const changed = async (change) => {
    const { queueId } = await api.inspect(id)
    assert.ok(queueId)
    change()
    await assert.rejects(api.perform(id, resume(queueId)), { code: 'STALE' })
  }
  await changed(() => {
    ctx.queue[1].content[0].text = 'changed'
  })
  await changed(() => ctx.queue.reverse())
  await changed(() => ctx.queue.push(input('new-context', 'context')))
  await changed(() => session.append('approval/decided', { id: 'previous' }))
  await changed(() => pending.push({ agentId: id, event: 'approval/request' }))
  assert.equal((await api.inspect(id)).queueId, null)
  pending.length = 0
  await changed(() => {
    now += 30000
  })
  await changed(() => agents.set(id, { ...agent }))
  await changed(() => {
    ctx.queue = []
  })
  assert.equal(calls, 0)
})

test('cold queue resumption requires an exact inbox at the state cursor', async (t) => {
  const { api, ctx, agents } = setup(t)
  agents.delete(id)
  let calls = 0
  ctx.sessionController.resumeQueue = async () => {
    calls++
    return { accepted: true }
  }
  const snapshot = {
    kind: 'migration-required',
    asOfSeq: -1,
    values: {
      inbox: {
        'next-turn': [input('first')],
        'next-step': [{ ...input('second'), source: { kind: 'user' } }, input('extra')],
      },
    },
  }
  ctx.sessionController.projections = async () => snapshot
  assert.equal((await api.inspect(id)).queueId, null)
  snapshot.kind = 'sequenced'
  snapshot.asOfSeq = 20
  assert.equal((await api.inspect(id)).queueId, null)
  snapshot.asOfSeq = -1
  const ready = await api.inspect(id)
  assert.equal(ready.queued, 2)
  assert.equal(ready.canContinue, false)
  assert.ok(ready.queueId)
  assert.equal(calls, 0)
  await api.perform(id, resume(ready.queueId))
  assert.equal(calls, 1)
})

test('legacy hosts and invalid queue receipts never fabricate successful resumption', async (t) => {
  const { api, ctx, agent } = setup(t)
  agent.status = 'idle'
  ctx.queue = [input('one')]
  const legacy = await api.inspect(id)
  assert.equal(legacy.queued, 1)
  assert.equal(legacy.queueId, null)
  await assert.rejects(api.perform(id, resume(randomUUID())), { code: 'UNSUPPORTED' })
  ctx.sessionController.resumeQueue = async () => ({ accepted: 'yes' })
  const { queueId } = await api.inspect(id)
  await assert.rejects(api.perform(id, resume(queueId)), { code: 'UNSUPPORTED' })
  await assert.rejects(api.perform(id, resume(queueId)), { code: 'STALE' })
  ctx.queue = [{ placement: 'queued' }]
  assert.equal((await api.inspect(id)).queueId, null)
  ctx.queue = [input('context', 'context')]
  assert.equal((await api.inspect(id)).queueId, null)
})

test('stop tokens expire across consecutive turns, agent replacements and repeated stops', async (t) => {
  const { api, agent, agents, session, cancelled } = setup(t)
  const stop = async () => ({ kind: 'stop', runId: (await api.inspect(id)).runId })
  const first = await stop()
  assert.deepEqual(await stop(), first)
  session.append('turn/end')
  session.append('turn/start')
  await assert.rejects(api.perform(id, first), { code: 'STALE' })
  const second = await stop()
  agents.set(id, { ...agent })
  await assert.rejects(api.perform(id, second), { code: 'STALE' })
  const third = await stop()
  assert.deepEqual(await api.perform(id, third), { accepted: true })
  await assert.rejects(api.perform(id, third), { code: 'STALE' })
  assert.deepEqual(cancelled, [id])
})

test('pre-existing live requests support multiple cards and native single-use allow/reject receipts', async (t) => {
  const { api, pending, ask, replies, clients } = setup(t)
  pending.push({
    type: 'waterfall',
    agentId: 'other',
    event: 'approval/request',
    eventId: randomUUID(),
  })
  pending.push({
    type: 'waterfall',
    agentId: id,
    event: 'user-questions/request',
    eventId: randomUUID(),
  })
  const first = ask(),
    second = ask('{"command":"echo world"}')
  assert.deepEqual(api.waiting(), ['other', id])
  const state = await api.inspect(id)
  assert.equal(state.pendingInput, true)
  assert.equal(clients.size, 0)
  const [a, b] = state.approvals
  assert.ok(a.id !== b.id && a.id !== first.eventId && a.id !== first.auditId)
  assert.equal(a.title, 'test_tool')
  assert.equal(a.detail, '请求运行\n{"command":"echo hello"}')
  assert.doesNotMatch(JSON.stringify(state), /private|synthetic-session/)
  assert.deepEqual((await api.inspect(id)).approvals, [a, b])
  assert.deepEqual(await api.perform(id, answer(b, 'reject')), { accepted: true })
  assert.deepEqual((await api.inspect(id)).approvals, [a])
  assert.deepEqual(await api.perform(id, answer(a)), { accepted: true })
  await assert.rejects(api.perform(id, answer(a)), { code: 'STALE' })
  assert.deepEqual(replies, [
    { eventId: second.eventId, outcome: 'rejected' },
    { eventId: first.eventId, outcome: 'allowed-once' },
  ])
  assert.equal(pending.length, 2)
})

test('audit-only history, missing policy details, unsafe arguments and unknown peers never grant approval', async (t) => {
  const { api, pending, ask, ctx, replies } = setup(t)
  ask()
  pending.length = 0
  assert.deepEqual((await api.inspect(id)).approvals, [])
  ask().request.callId = 'wrong-call'
  ask('{"command":"malformed"')
  ask(JSON.stringify({ args: { api_key: 'private' } }))
  ask(JSON.stringify({ command: 'echo Bearer private' }))
  ask(JSON.stringify({ command: 'echo ' + 'x'.repeat(4096) }))
  const state = await api.inspect(id)
  assert.deepEqual(state.approvals, [])
  assert.ok(state.pendingInput)
  const item = ask()
  const [card] = (await api.inspect(id)).approvals
  ctx.connection.browserPeer.interactions = 'none'
  await assert.rejects(api.perform(id, answer(card)), { code: 'STALE' })
  assert.deepEqual((await api.inspect(id)).approvals, [])
  assert.ok(pending.includes(item))
  assert.deepEqual(replies, [])
})

test('PowerShell escalation shows the localized request, real preset, command and all original arguments', async (t) => {
  const { api, ask, ctx, replies } = setup(t)
  ctx.permission = 'workspace-write'
  const raw = JSON.stringify({
    command: 'Get-Date\r\nGet-Location',
    sandbox_permissions: 'danger-full-access',
    justification: '查看执行环境',
  })
  const zh = '允许本次操作使用 danger-full-access 权限：查看执行环境'
  const item = ask(raw, {
    toolName: 'pwsh',
    callId: 'call_0123',
    reason: 'escalate sandbox to danger-full-access: 查看执行环境',
    displayReason: { zh, en: 'English display reason' },
  })
  const [card] = (await api.inspect(id)).approvals
  assert.equal(card.title, 'pwsh')
  assert.equal(
    card.detail,
    ['当前权限 · workspace-write', zh, 'PowerShell', 'Get-Date\r\nGet-Location', '完整参数', raw].join(
      '\n',
    ),
  )
  ctx.permission = 'read-only'
  await assert.rejects(api.perform(id, answer(card)), { code: 'STALE' })
  assert.deepEqual(replies, [])
  const [newCard] = (await api.inspect(id)).approvals
  assert.notEqual(newCard.id, card.id)
  assert.match(newCard.detail, /read-only/)
  await api.perform(id, answer(newCard, 'reject'))
  assert.deepEqual(replies, [{ eventId: item.eventId, outcome: 'rejected' }])
})

test('numeric call IDs, shell commands, terminal text and file changes remain distinct', async (t) => {
  const { api, ask, replies } = setup(t)
  const shell = ask('{"command":"echo test"}', { toolName: 'bash', callId: 0 })
  const terminal = ask('{"text":"hello\\n","terminal":"sample"}', {
    toolName: 'terminal_send',
    callId: '0',
  })
  const file = ask('{"path":"out.txt","content":"after"}', { toolName: 'write', callId: 1 })
  ask('{"other":"incomplete"}', { toolName: 'pwsh' })
  ask('{"text":"wrong"}', { toolName: 'terminal_send', callId: -1 })
  const [a, b, c, extra] = (await api.inspect(id)).approvals
  assert.equal(extra, undefined)
  assert.match(a.detail, /Bash\necho test\n/)
  assert.match(b.detail, /发送至终端\nhello\n/)
  assert.match(c.detail, /"path":"out.txt"/)
  await api.perform(id, answer(a))
  await api.perform(id, answer(c, 'reject'))
  await api.perform(id, answer(b, 'reject'))
  assert.deepEqual(
    replies.map((reply) => reply.eventId),
    [shell.eventId, file.eventId, terminal.eventId],
  )
})

test('native cancellation, changed details and a conflicting host receipt cannot report success', async (t) => {
  const { api, pending, ask, ctx, replies } = setup(t)
  ask()
  const [old] = (await api.inspect(id)).approvals
  pending.length = 0
  await assert.rejects(api.perform(id, answer(old)), { code: 'STALE' })
  const item = ask()
  const [modified] = (await api.inspect(id)).approvals
  item.request.reason = 'changed'
  await assert.rejects(api.perform(id, answer(modified)), { code: 'STALE' })
  assert.deepEqual(replies, [])
  pending.length = 0
  ask()
  const [race] = (await api.inspect(id)).approvals
  ctx.racedOutcome = 'rejected'
  await assert.rejects(api.perform(id, answer(race)), { code: 'STALE' })
  assert.equal(replies.length, 1)
})

test('a Gateway no-op does not imply approval and unloading closes the outstanding event stream', async (t) => {
  const { api, ctx, ask, clients } = setup(t)
  ctx.noReceipt = Promise.withResolvers()
  ask()
  const [card] = (await api.inspect(id)).approvals
  const result = api.perform(id, answer(card))
  await ctx.noReceipt.promise
  assert.equal(clients.size, 1)
  api.dispose()
  await assert.rejects(result, { code: 'STALE' })
  assert.equal(clients.size, 0)
})

test('invalid commands, archived/child sessions, busy writers and unknown IDs fail closed', async (t) => {
  const { api, ctx, agent, sent } = setup(t)
  for (const command of [
    prompt(' '),
    prompt('x'.repeat(4201)),
    { ...retry(), text: 'extra' },
    { kind: 'approval', decision: 'allow-always', approvalId: randomUUID() },
    { kind: 'exec' },
  ]) {
    await assert.rejects(api.perform(id, command), { code: 'INVALID' })
  }
  await assert.rejects(api.inspect('absent'), { code: 'NOT_FOUND', message: 'NOT_FOUND' })
  ctx.workspaceRegistry.archivedSessionIds.push(id)
  await assert.rejects(api.perform(id, prompt('test')), { code: 'DENIED' })
  ctx.workspaceRegistry.archivedSessionIds.length = 0
  agent.session.header.origin = 'subagent'
  await assert.rejects(api.perform(id, prompt('test')), { code: 'DENIED' })
  delete agent.session.header.origin
  ctx.sessionController.prompt = () => {
    throw Object.assign(new Error('private'), { code: 'session/writer-held' })
  }
  await assert.rejects(api.perform(id, prompt('test')), { code: 'BUSY', message: 'BUSY' })
  assert.deepEqual(sent, [])
})

test('disposal invalidates outstanding commands and detaches host listeners', async (t) => {
  const { api, sent } = setup(t)
  const first = api.perform(id, prompt('first'))
  const second = api.perform(id, prompt('second'))
  api.dispose()
  await assert.rejects(second, { code: 'BUSY' })
  await assert.rejects(first, { code: 'STALE' })
  await assert.rejects(api.inspect(id), { code: 'STALE' })
  assert.deepEqual(sent, [])
})
