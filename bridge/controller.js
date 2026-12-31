// DSH Desktop / web-app 0.3.0-rc.4 and 0.4.0-rc.2. Keep the host transport private
// to this plugin. Only typed user actions can reach the original session.
import { createHash, randomUUID } from 'node:crypto'
import { problem as failed, uuid, validCommand } from './protocol.js'

export const inject = [
  'sessionController',
  'agents',
  'workspaceRegistry',
  'typertGateway',
  'connection',
]

const accepted = { accepted: true }
const approval = 'approval/request'
const resultMethod = '$events/result'
const userInput = (item) => item?.placement === 'queued' || item?.placement === 'steering'
async function* emptyUplink() {}
const errors = new Map([
  ['session/not-found', 'NOT_FOUND'],
  ['session/agent-busy', 'BUSY'],
  ['session/writer-held', 'BUSY'],
  ['gateway/bad-request', 'INVALID'],
  ['gateway/cancelled', 'STALE'],
  ['gateway/interactions-forbidden', 'DENIED'],
])

async function host(action) {
  try {
    return await action()
  } catch (error) {
    // Host failures can contain private paths, content or physical Session IDs.
    throw failed(errors.get(error?.code) ?? 'UNSUPPORTED')
  }
}

// state.queue is null on a cold Agent. Only an exact projection at the same
// cursor can describe that inbox. Cached migration hints are never actionable.
function coldQueue(state, snapshot) {
  if (
    state.active !== false ||
    !Number.isSafeInteger(state.cursor) ||
    snapshot?.kind !== 'sequenced' ||
    snapshot.asOfSeq !== state.cursor
  )
    return []
  const inbox = snapshot.values?.inbox
  const turns = inbox?.['next-turn']
  const steps = inbox?.['next-step']
  if (!Array.isArray(turns) || !Array.isArray(steps)) return []
  const item = (message, placement) => ({
    id: message?.id,
    placement,
    content: message?.content,
    rpcId: message?.source?.rpcId,
  })
  return [
    ...turns.map((message) => item(message, 'queued')),
    ...steps.map((message) => item(message, message?.source?.kind === 'user' ? 'steering' : 'context')),
  ]
}

// Bind the entire ordered queue, including context and edits in place. Neither
// message IDs nor queued content are returned to the renderer or retained here.
function queueStamp(queue, cursor) {
  if (queue.length > 1024 || !Number.isSafeInteger(cursor)) return null
  const hash = createHash('sha256').update(String(cursor))
  try {
    for (const item of queue) {
      if (
        typeof item?.id !== 'string' ||
        !item.id ||
        !['queued', 'steering', 'context'].includes(item.placement) ||
        !Array.isArray(item.content)
      )
        return null
      hash.update(JSON.stringify([item.id, item.placement, item.rpcId, item.content]))
    }
    return hash.digest('hex')
  } catch {
    return null
  }
}

// Refuse an incomplete or sensitive preview. Keep the original JSON (including
// numeric precision) and never substitute a redacted/truncated command for review.
const sensitive =
  /password|passwd|passphrase|token|apikey|authorization|authkey|credential|privatekey|cookie|secret|accesskey|^auth$|^pwd$/i
const unsafe =
  /[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]|\r(?!\n)|\bBearer\s+\S|\b(?:password|token|api[_-]?key|secret)\b["']?\s*[:= ]/i
const commands = new Map([
  ['pwsh', 'PowerShell'],
  ['bash', 'Bash'],
  ['terminal_send', '发送至终端'],
])

function preview(request, { events, permission }) {
  const { callId, toolName, reason, displayReason } = request
  // DSH brands provider IDs as strings. Also support exact numeric IDs from
  // other providers without ever conflating e.g. the string "1" with 1.
  const idValid =
    typeof callId === 'string' ? callId.length > 0 : Number.isSafeInteger(callId) && callId >= 0
  if (!idValid || typeof toolName !== 'string' || !/^[\w.:@/-]{1,100}$/.test(toolName)) return
  const asked = new Map()
  let call
  for (const { type, data } of events) {
    if (
      type === 'turn/start' ||
      type === 'turn/end' ||
      (type === 'tool/result' && data.message?.toolCallId === callId)
    ) {
      call = undefined
      asked.clear()
    }
    if (type === 'tool/call' && data.callId === callId) {
      call = data
      asked.clear()
    }
    if (
      type === 'approval/asked' &&
      data.callId === callId &&
      data.toolName === toolName &&
      data.reason === reason
    )
      asked.set(data.id, data)
    if (type === 'approval/decided') asked.delete(data.id)
  }
  if (call?.name !== toolName || asked.size !== 1) return
  const [auditId] = asked.keys()
  const raw = call.arguments
  if (!uuid(auditId) || typeof raw !== 'string' || raw.length > 4096) return
  let args
  try {
    args = JSON.parse(raw, (key, value) => {
      if (
        sensitive.test(key.replace(/[^a-z0-9]/gi, '')) ||
        unsafe.test(key) ||
        (typeof value === 'string' && unsafe.test(value))
      )
        throw failed('DENIED')
      return value
    })
    if (!args || Array.isArray(args) || typeof args !== 'object') return
  } catch {
    return
  }
  const why = displayReason?.zh || reason || displayReason?.en || ''
  if (typeof why !== 'string' || unsafe.test(why) || unsafe.test(raw)) return
  const lines = []
  if (permission) lines.push('当前权限 · ' + permission)
  if (why) lines.push(why)
  // DSH's ApprovalCommand uses terminal_send.text and shell.command. Display
  // the decoded command as well as every original parameter of the operation.
  const label = commands.get(toolName)
  if (label) {
    const command = toolName === 'terminal_send' ? args.text : args.command
    if (typeof command !== 'string' || !command.length) return
    lines.push(label, command, '完整参数')
  }
  lines.push(raw)
  const detail = lines.join('\n')
  if (detail.length > 4096) return
  return { title: toolName, detail, auditId }
}

// Host Gateway replays all pending waterfalls to each newly opened Client.
// Read just this bounded replay. Returning the iterator removes our deliveries
// without answering, claiming or delegating any of the other Client's prompts.
async function replay(ctx, sessionId, signal, visit) {
  const gateway = ctx.typertGateway
  const pending = gateway.getPendingRemoteEvents()
  if (!pending.some((item) => item.agentId === sessionId && item.event === approval)) return
  const peer = ctx.connection.browserPeer
  if (peer?.principal?.kind !== 'owner' || peer.interactions !== 'answer' || peer.signal.aborted)
    throw failed('DENIED')
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(1500)])
  const stream = await gateway.wireStream.open('$events', { args: {} }, emptyUplink(), peer, lifetime)
  let clientId,
    left = Math.min(128, pending.length)
  for await (const frame of stream) {
    if (lifetime.aborted) break
    if (frame.type === 'ready') clientId = frame.clientId
    if (frame.type !== 'waterfall') continue
    if (
      frame.event === approval &&
      frame.agentId === sessionId &&
      uuid(clientId) &&
      uuid(frame.eventId) &&
      frame.request &&
      (await visit(frame, clientId, peer, lifetime))
    )
      return
    if (--left <= 0) break
  }
}

// This is the Host's in-process Fetch handler. No network request, manually
// constructed Peer, external credential or arbitrary RPC endpoint is involved.
async function reply(ctx, peer, clientId, eventId, value, signal) {
  const rpcId = randomUUID()
  const args = { clientId, eventId, outcome: { kind: 'result', value } }
  const request = new Request('http://localhost/api/' + resultMethod, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      type: 'client-request',
      rpcId,
      method: resultMethod,
      payload: { args },
    }),
  })
  const response = await ctx.connection.createSharedFetchHandler('/api').fetch(request, peer)
  if (!response.ok) return false
  const envelope = await response.json()
  return envelope.type === 'server-response' && envelope.rpcId === rpcId && envelope.result?.ok === true
}

export function createController(ctx) {
  const controller = ctx.sessionController
  const lifetime = new AbortController()
  const { signal } = lifetime
  const runs = new Map()
  const queues = new Map()
  const busy = new Set()
  const receipts = new Map()
  const invalidate = ({ agent }) => {
    runs.delete(agent.id)
    queues.delete(agent.id)
  }
  const off = [
    ctx.on('agent/created', invalidate),
    ctx.on('agent/disposed', invalidate),
    ctx.on('agent/status', invalidate),
    ctx.on('session/event', (session, event) => {
      queues.delete(session.id)
      // A single 'running' interval may cover several consecutive queued turns.
      if (event.type === 'turn/start' || event.type === 'turn/end') runs.delete(session.id)
      if (event.type === 'approval/decided') {
        const receipt = receipts.get(event.data.id)
        if (receipt?.session === session) receipt.resolve(event.data.outcome)
      }
    }),
  ]

  function check(sessionId) {
    if (signal.aborted) throw failed('STALE')
    if (typeof sessionId !== 'string' || !sessionId) throw failed('INVALID')
    const policy = ctx.remoteAccess
    if (policy !== undefined && policy?.allows?.({ kind: 'session', id: sessionId }) !== true)
      throw failed('DENIED')
    const agent = ctx.agents.get(sessionId)
    const header = agent?.session.header
    if (
      ctx.workspaceRegistry.archivedSessionIds.includes(sessionId) ||
      ['side', 'subagent'].includes(header?.origin) ||
      header?.delegationDepth > 0
    )
      throw failed('DENIED')
    return agent
  }

  function current(sessionId, run) {
    const agent = check(sessionId)
    if (!run || runs.get(sessionId) !== run || agent !== run.agent || agent.status !== 'running')
      throw failed('STALE')
  }

  async function reviewContext(session) {
    const cursor = session.seq
    const [events, snapshot] = await Promise.all([
      session.readEvents(Math.max(0, cursor - 512), cursor),
      controller.projections({ sessionId: session.id }, signal),
    ])
    const preset = snapshot?.kind === 'sequenced' && snapshot.values.permissions?.currentValue
    const permission = typeof preset === 'string' && /^[\w.-]{1,64}$/.test(preset) ? preset : null
    return { cursor, events, permission }
  }

  async function cards(sessionId, run) {
    const review = await reviewContext(run.agent.session)
    const latest = new Map()
    await replay(ctx, sessionId, signal, (frame) => {
      const card = preview(frame.request, review)
      if (!card) return
      const previous = run.cards.get(frame.eventId)
      const id =
        previous?.auditId === card.auditId &&
        previous.title === card.title &&
        previous.detail === card.detail
          ? previous.id
          : randomUUID()
      latest.set(frame.eventId, { ...card, id })
      return latest.size >= 8
    })
    current(sessionId, run)
    run.cards = latest
    return Array.from(latest.values(), ({ id, title, detail }) => ({ id, title, detail }))
  }

  async function inspect(sessionId) {
    check(sessionId)
    const state = await host(() => controller.state({ sessionId }, signal))
    if (
      typeof state?.running !== 'boolean' ||
      !Array.isArray(state.pendingInput) ||
      (state.queue != null && !Array.isArray(state.queue))
    )
      throw failed('UNSUPPORTED')
    const pendingInput = state.pendingInput.length > 0
    const idle = !state.running && !pendingInput
    let snapshot
    if (idle && !state.queue?.some(userInput) && typeof controller.projections === 'function')
      snapshot = await host(() => controller.projections({ sessionId }, signal)).catch(() => null)
    const queue = state.queue ?? coldQueue(state, snapshot)
    const queued = queue.filter(userInput).length
    let runId = null,
      queueId = null,
      canContinue = false,
      approvals = []
    const agent = check(sessionId)
    const resumable =
      idle &&
      queued > 0 &&
      typeof controller.resumeQueue === 'function' &&
      (agent ? agent.status === 'idle' && state.active === true : state.active === false)
    const stamp = resumable && queueStamp(queue, state.cursor)
    if (stamp) {
      const now = Date.now()
      for (const [key, token] of queues) if (token.expires <= now) queues.delete(key)
      const previous = queues.get(sessionId)
      if (previous?.stamp === stamp && previous.agent === agent) queueId = previous.id
      else {
        queueId = randomUUID()
        queues.set(sessionId, { agent, id: queueId, stamp, expires: now + 30000 })
      }
    } else queues.delete(sessionId)
    if (state.running && agent?.status === 'running') {
      let run = runs.get(sessionId)
      if (run?.agent !== agent) {
        run = { agent, id: randomUUID(), cards: new Map() }
        runs.set(sessionId, run)
      }
      runId = run.id
      if (state.pendingInput.includes('approval')) {
        // If the Gateway or the live preview is unavailable, DSH retains control.
        try {
          approvals = await cards(sessionId, run)
        } catch {
          run.cards.clear()
        }
      } else run.cards.clear()
      current(sessionId, run)
    } else if (idle && !queued) {
      const ending = snapshot?.values?.conversationContinuation
      canContinue = snapshot?.kind === 'sequenced' && Number.isSafeInteger(ending) && ending >= 0
    }
    return { running: state.running, queued, pendingInput, canContinue, approvals, runId, queueId }
  }

  async function resumeQueue(sessionId, queueId) {
    if (typeof controller.resumeQueue !== 'function') throw failed('UNSUPPORTED')
    const token = queues.get(sessionId)
    if (!token || token.id !== queueId || token.expires <= Date.now()) throw failed('STALE')
    const latest = await inspect(sessionId)
    if (
      latest.queueId !== queueId ||
      queues.get(sessionId) !== token ||
      token.expires <= Date.now() ||
      check(sessionId) !== token.agent
    )
      throw failed('STALE')
    queues.delete(sessionId)
    const receipt = await host(() => controller.resumeQueue({ sessionId }))
    if (receipt?.accepted !== true) throw failed('UNSUPPORTED')
    return accepted
  }

  async function answer(sessionId, run, command) {
    current(sessionId, run)
    const entry = [...run.cards].find(([, item]) => item.id === command.approvalId)
    if (!entry) throw failed('STALE')
    const [eventId, card] = entry
    run.cards.delete(eventId)
    const value = command.decision === 'allow-once' ? 'allowed-once' : 'rejected'
    const { session } = run.agent
    const review = await host(() => reviewContext(session))
    let confirmed = false
    try {
      await replay(ctx, sessionId, signal, async (frame, clientId, peer, lifetime) => {
        if (frame.eventId !== eventId) return
        const live = preview(frame.request, review)
        current(sessionId, run)
        if (
          session.seq !== review.cursor ||
          live?.auditId !== card.auditId ||
          live.title !== card.title ||
          live.detail !== card.detail
        )
          return true
        // The Gateway treats a late result as a successful no-op. Require the
        // matching DSH audit receipt before signalling success to the desktop.
        const receipt = Promise.withResolvers()
        receipts.set(card.auditId, { session, resolve: receipt.resolve })
        const cancel = () => receipt.resolve(null)
        lifetime.addEventListener('abort', cancel, { once: true })
        try {
          confirmed =
            (await reply(ctx, peer, clientId, eventId, value, lifetime)) &&
            (await receipt.promise) === value
        } finally {
          lifetime.removeEventListener('abort', cancel)
          receipts.delete(card.auditId)
        }
        return true
      })
    } catch {
      throw failed('STALE')
    }
    if (!confirmed) throw failed('STALE')
    return accepted
  }

  async function perform(sessionId, command) {
    check(sessionId)
    if (!validCommand(command)) throw failed('INVALID')
    if (busy.has(sessionId)) throw failed('BUSY')
    busy.add(sessionId)
    try {
      const run = runs.get(sessionId)
      switch (command?.kind) {
        case 'resumeQueue':
          return await resumeQueue(sessionId, command.queueId)
        case 'stop':
          current(sessionId, run)
          if (run.id !== command.runId) throw failed('STALE')
          runs.delete(sessionId)
          return await host(() => controller.cancel({ sessionId }))
        case 'approval':
          return await answer(sessionId, run, command)
        case 'continue':
        case 'prompt': {
          const retry = command.kind === 'continue'
          const { text, requestId } = command
          if (retry) {
            if (!(await inspect(sessionId)).canContinue) throw failed('BUSY')
          } else await host(() => controller.state({ sessionId }, signal))
          check(sessionId)
          const content = retry ? [] : [{ type: 'text', text }]
          return await host(() =>
            controller.prompt({ sessionId, requestId, mode: 'queue', content }, signal),
          )
        }
        default:
          throw failed('INVALID')
      }
    } finally {
      busy.delete(sessionId)
    }
  }

  return {
    inspect,
    perform,
    // Project only membership for sidebar badges. Opening a card still requires
    // full event replay and correlation in the selected session.
    waiting() {
      let pending
      try {
        pending = ctx.typertGateway?.getPendingRemoteEvents?.()
      } catch {
        return []
      }
      if (!Array.isArray(pending)) return []
      return [...new Set(pending.filter((p) => p?.event === approval).map((p) => p.agentId))].slice(
        0,
        256,
      )
    },
    dispose() {
      lifetime.abort()
      for (const remove of off.splice(0)) remove()
      runs.clear()
      queues.clear()
    },
  }
}
