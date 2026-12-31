import test from 'node:test'
import assert from 'node:assert/strict'
import { createCatalog } from '../bridge/catalog.js'
import { publicEvent } from '../bridge/public-events.js'
import { projectEvents } from '../web/sessions.js'

const row = (sessionId, fields = {}) => ({
  sessionId,
  updatedAt: 400,
  agentAvailable: false,
  formatStatus: 'current',
  cwd: 'private-workspace',
  running: false,
  blank: false,
  projections: {
    kind: 'cached',
    asOfSeq: 10,
    values: {
      title: '会话名称',
      modelSelection: { lastUsed: { model: 'deepseek-flash', provider: 'private-provider' } },
      inbox: 'private-inbox',
    },
  },
  ...fields,
})

const record = (seq, type, data = {}, fields = {}) => ({
  type: 'event',
  event: { seq, time: 100 + seq, type, data, ...fields },
})
const text = (text) => ({ type: 'text', text, metadata: 'private-metadata' })
const user = (seq, value) =>
  record(
    seq,
    'user/message',
    { source: { kind: 'user' }, content: [text(value)] },
    { surfaceOp: 'append' },
  )

function setup(t, rows = [row('one')], records = [user(0, '第一条')]) {
  const calls = []
  const ctx = {
    workspaceRegistry: { archivedSessionIds: [], pinnedSessionIds: [] },
    remoteAccess: { allows: () => true },
    sessionController: {
      async list(request, signal) {
        assert.deepEqual(request, {})
        signal.throwIfAborted()
        return { items: rows }
      },
      async events(request, signal) {
        signal.throwIfAborted()
        calls.push(request)
        return { cursor: records.length - 1, records, hasMore: false }
      },
    },
  }
  const api = createCatalog(ctx)
  t.after(() => api.dispose())
  return { ctx, controller: ctx.sessionController, api, calls }
}

test('catalog lists only authorized ordinary or rewind conversations and returns public hints', async (t) => {
  const rows = [
    row('current', { updatedAt: 900, running: true }),
    row('pinned', { projections: undefined }),
    row('rewind', { origin: 'rewind', parentSessionId: 'parent' }),
    row('denied'),
    row('archived'),
    row('missing', { cwd: undefined }),
    row('private', { private: true }),
    row('old', { formatStatus: 'migration-required' }),
    row('side', { origin: 'side' }),
    row('sub', { origin: 'subagent' }),
    row('future', { origin: 'future' }),
    row('parented', { parentSessionId: 'parent' }),
    row('delegated', { delegationDepth: 2 }),
    row('empty', { blank: true }),
    row('duplicate'),
    row('duplicate', { origin: 'side' }),
    row('malformed', { updatedAt: NaN }),
    row('broken', {
      projections: {
        get values() {
          throw Error('private')
        },
      },
    }),
    undefined,
  ]
  const { ctx, api, calls } = setup(t, rows)
  ctx.workspaceRegistry.archivedSessionIds = ['archived']
  ctx.workspaceRegistry.pinnedSessionIds = ['pinned', 'archived']
  ctx.remoteAccess.allows = ({ kind, id }) => kind === 'session' && id !== 'denied'
  const items = await api.list()
  assert.deepEqual(
    items.map((item) => item.id),
    ['pinned', 'current', 'rewind'],
  )
  assert.equal(items[0].name, '')
  assert.equal(items[0].pinned, true)
  assert.equal(items[1].name, '会话名称')
  assert.equal(items[1].running, true)
  assert.equal(items[1].model, 'deepseek-flash')
  assert.doesNotMatch(JSON.stringify(items), /private|workspace|parent|inbox/)
  assert.match(items[1].stamp, /^[0-9a-f]{64}$/)
  assert.deepEqual(items, await api.list())
  rows[0].projections.asOfSeq++
  assert.notEqual((await api.list())[1].stamp, items[1].stamp)
  for (const id of ['archived', 'denied', 'unknown', 'side', 'sub', 'duplicate'])
    await assert.rejects(api.history(id), { code: 'NOT_FOUND' })
  assert.equal(calls.length, 0)
})

test('newest 512 entries include pinned sessions, tolerating missing or malformed titles', async (t) => {
  const rows = Array.from({ length: 520 }, (_, i) => row(String(i), { updatedAt: i }))
  rows[0].projections.values.title = { private: true }
  rows[519].projections.values.title = '   '
  rows[518].projections.values.title = 'x'.repeat(300)
  const { ctx, api } = setup(t, rows)
  ctx.workspaceRegistry.pinnedSessionIds.push('0')
  const items = await api.list()
  assert.equal(items.length, 512)
  assert.deepEqual(
    items.slice(0, 3).map((item) => item.name),
    ['', '', 'x'.repeat(120)],
  )
  await assert.rejects(api.history('1'), { code: 'NOT_FOUND' })
})

test('history pins the first cursor across pages, strips private records and remains compatible with the viewer', async (t) => {
  const { controller, api } = setup(t)
  const events = [
    record(0, 'session/title', { title: '分页' }),
    record(1, 'turn/start', { turn: 1 }),
    user(2, '写一条消息'),
    record(3, 'request/context', { model: 'deepseek-v4', header: 'private' }),
    record(4, 'system/message', { text: 'private' }),
    record(5, 'tool/call', {
      name: 'test',
      callId: 1,
      arguments: '{"key":"ok","access_token":"private"}',
    }),
    record(6, 'approval/asked', { id: 'private', toolName: 'test', reason: 'private' }),
    record(7, 'approval/decided', { id: 'private', outcome: 'allowed-once' }),
    record(
      8,
      'assistant/message',
      {
        message: { content: [{ type: 'reasoning', text: 'private' }, text('完成')] },
        usage: { inputTokens: 3, outputTokens: 7, private: 'private' },
        stream: ['private'],
      },
      { surfaceOp: 'append' },
    ),
    record(9, 'turn/end', { reason: { kind: 'completed' } }),
    record(
      10,
      'user/message',
      { content: [text('private')], source: { kind: 'system' } },
      { surfaceOp: 'append' },
    ),
    record(
      11,
      'assistant/message',
      { message: { role: 'developer', content: [text('private')] } },
      { surfaceOp: 'append' },
    ),
    record(12, 'session/title', { title: 'private' }, { private: true }),
    record(
      13,
      'assistant/message',
      { message: { content: [{ ...text('private'), visibility: 'hidden' }] } },
      { surfaceOp: 'append' },
    ),
  ]
  const calls = []
  controller.events = (request) => {
    calls.push(request)
    const cursor = request.throughSeq ?? events.length - 1
    const end = request.beforeSeq ?? cursor + 1
    const start = Math.max(0, end - 5)
    if (calls.length === 1) events.push(user(14, '追加内容'))
    return { cursor, records: events.slice(start, end), hasMore: start > 0 }
  }
  const log = await api.history('one')
  assert.equal(log.partial, false)
  assert.deepEqual(log.header, { id: 'one', model: 'deepseek-v4' })
  assert.deepEqual(
    calls.map((item) => item.beforeSeq),
    [undefined, 9, 4],
  )
  assert.deepEqual(
    calls.map((item) => item.throughSeq),
    [undefined, 13, 13],
  )
  assert.deepEqual(calls[0].address, { kind: 'session', sessionId: 'one' })
  assert.doesNotMatch(
    JSON.stringify(log),
    /private|追加内容|request\/context|reasoning|system\/message/,
  )
  const parsed = projectEvents(log.events.map((event) => publicEvent(event)))
  assert.equal(parsed.title, '分页')
  assert.equal(parsed.summary, '完成')
  assert.equal(parsed.done, 1)
  assert.equal(parsed.calls, 1)
  assert.deepEqual(parsed.usage, { input: 3, output: 7 })
})

test('legacy page and empty history work without optional access service', async (t) => {
  const { controller, ctx, api } = setup(t, [row('one')], [])
  delete ctx.remoteAccess
  controller.page = controller.events
  delete controller.events
  assert.deepEqual(await api.history('one'), {
    header: { id: 'one', model: 'deepseek-flash' },
    events: [],
    partial: false,
  })
})

test('history rechecks archive state and host grants even when a page is already in flight', async (t) => {
  const { controller, ctx, api, calls } = setup(t)
  await api.list()
  ctx.remoteAccess.allows = () => false
  await assert.rejects(api.history('one'), { code: 'DENIED' })
  assert.equal(calls.length, 0)
  ctx.remoteAccess.allows = () => true
  const events = controller.events
  controller.events = (...args) => {
    ctx.workspaceRegistry.archivedSessionIds.push('one')
    return events(...args)
  }
  await assert.rejects(api.history('one'), { code: 'NOT_FOUND' })
  assert.equal(calls.length, 1)
})

test('unknown APIs, unverified archives and malformed pages fail safely', async (t) => {
  const { controller, api, ctx } = setup(t)
  const pages = [
    { cursor: 4, records: [], hasMore: true },
    { cursor: 4, records: [user(2, 'gap')], hasMore: true },
    { cursor: 1, records: [user(1, 'incomplete')], hasMore: false },
    { cursor: 0, records: [user(0, 'repeat')], hasMore: true },
    { cursor: 0, records: [{ type: 'new' }], hasMore: false },
    { cursor: 0, records: 'private' },
  ]
  for (const page of pages) {
    controller.events = () => page
    await assert.rejects(api.history('one'), { code: 'UNSUPPORTED' })
  }
  controller.events = ({ beforeSeq }) =>
    beforeSeq === undefined
      ? { cursor: 1, records: [user(1, 'latest')], hasMore: true }
      : { cursor: 2, records: [user(0, 'older')], hasMore: false }
  await assert.rejects(api.history('one'), { code: 'UNSUPPORTED' })
  controller.events = () => {
    throw Error('private content')
  }
  await assert.rejects(api.history('one'), { code: 'UNSUPPORTED', message: 'UNSUPPORTED' })
  ctx.workspaceRegistry.archivedSessionIds = null
  await assert.rejects(api.list(), { code: 'UNSUPPORTED' })
  ctx.workspaceRegistry.archivedSessionIds = []
  controller.list = () => ({ items: [{ future: true }] })
  await assert.rejects(api.list(), { code: 'UNSUPPORTED' })
  controller.list = () => ({ items: [] })
  delete controller.events
  await assert.rejects(api.list(), { code: 'UNSUPPORTED' })
})

test('bounded histories return the latest suffix in chronological order and mark truncation', async (t) => {
  const records = Array.from({ length: 20001 }, (_, i) => record(i, 'step/start', { step: i }))
  const { api, controller } = setup(t, [row('one')], records)
  const log = await api.history('one')
  assert.equal(log.partial, true)
  assert.equal(log.events.length, 20000)
  assert.equal(log.events[0].data.step, 1)
  assert.equal(log.events.at(-1).data.step, 20000)
  const blocks = Array.from({ length: 380 }, (_, i) => user(i, '测'.repeat(8000)))
  controller.events = () => ({ cursor: blocks.length - 1, records: blocks, hasMore: false })
  const large = await api.history('one')
  assert.ok(large.partial && large.events.length > 0 && large.events.length < blocks.length)
  assert.ok(Buffer.byteLength(JSON.stringify(large)) <= 8 * 1024 * 1024)
})

test('simultaneous lookups share one refresh and disposal cancels even an unresponsive host', async (t) => {
  const { controller, api } = setup(t)
  const ready = Promise.withResolvers()
  let count = 0
  controller.list = () => {
    count++
    return ready.promise
  }
  const one = api.list()
  const two = api.history('one')
  ready.resolve({ items: [row('one')] })
  await Promise.all([one, two])
  assert.equal(count, 1)
  controller.events = () => new Promise(() => {})
  const pending = api.history('one')
  api.dispose()
  await assert.rejects(pending, { code: 'STALE' })
  await assert.rejects(api.list(), { code: 'STALE' })
})
