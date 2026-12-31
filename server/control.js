import { randomUUID } from 'node:crypto'
import { fields, problem, safeCode, uuid, validCommand } from '../bridge/protocol.js'
import { localBridge } from '../bridge/channel.js'
import { findSessions } from './session-reader.js'

export function validAction(input) {
  return (
    fields(input, ['selected', 'grant', 'command']) &&
    uuid(input.selected) &&
    uuid(input.grant) &&
    validCommand(input.command)
  )
}

const offline = (selected, code) => ({
  selected,
  online: false,
  code,
  grant: null,
  running: false,
  runId: null,
  queued: 0,
  canContinue: false,
  pendingInput: false,
  approvals: [],
})

// The renderer only sees a short-lived grant for the currently selected
// snapshot. It can never name a session path, host, tool or RPC method.
export function controlSession(root, bridge = localBridge({ root })) {
  let binding = null,
    epoch = 0,
    acting = false
  const revoke = () => {
    binding = null
    epoch++
  }
  return {
    revoke,
    async inspect(selected, cache, items, fallback = null) {
      if (fallback && fallback !== 'UNSUPPORTED') {
        revoke()
        return offline(selected, fallback)
      }
      if (binding?.id !== selected) revoke()
      const now = epoch
      const match = selected && [...cache].find(([, r]) => r.id === selected && r.meta && !r.retryOnce)
      if (selected && !match) {
        revoke()
        return offline(selected, 'NOT_FOUND')
      }
      const source = match ? match[1].source : null
      try {
        const { instance, state, info, waiting = [] } = await bridge.inspect(source)
        if (now !== epoch) return offline(selected, 'STALE')
        // A host that advertised its own directory but failed to authorize or
        // decode it must not grant writes against an independent log snapshot.
        if (fallback && info?.features?.catalog) {
          revoke()
          return offline(selected, fallback)
        }
        if (waiting.length) {
          const pending = new Set(waiting)
          const ids = new Set([...cache.values()].filter((r) => pending.has(r.source)).map((r) => r.id))
          for (const item of items)
            if (ids.has(item.id)) {
              item.status = '待审批'
              item.state = 0
            }
        }
        if (!source) return { online: true, selected: null, grant: null, info }
        if (match[1].instance && match[1].instance !== instance) {
          revoke()
          return offline(selected, 'STALE')
        }
        if (
          binding?.instance !== instance ||
          binding?.source !== source ||
          binding.path !== match[0] ||
          JSON.stringify(binding.info) !== JSON.stringify(info) ||
          binding?.expires < Date.now()
        ) {
          binding = {
            id: selected,
            instance,
            source,
            info,
            api: !!match[1].instance,
            path: match[0],
            grant: randomUUID(),
          }
        }
        binding.expires = Date.now() + 30000
        binding.state = state
        return { ...state, online: true, selected, grant: binding.grant, info }
      } catch (e) {
        if (now === epoch) revoke()
        return offline(selected, safeCode(e, 'OFFLINE'))
      }
    },
    async act({ selected, grant, command }, cancelled) {
      const target = binding
      if (!target || target.id !== selected || target.grant !== grant || target.expires < Date.now())
        throw problem('STALE')
      if (acting) throw problem('BUSY')
      if (target.info && !target.info.features[command.kind]) throw problem('UNSUPPORTED')
      const { state } = target
      if (
        (command.kind === 'stop' && (!state.running || command.runId !== state.runId)) ||
        (command.kind === 'resumeQueue' && (state.running || state.queueId !== command.queueId)) ||
        (command.kind === 'continue' && !state.canContinue) ||
        (command.kind === 'approval' && !state.approvals.some((p) => p.id === command.approvalId))
      )
        throw problem('STALE')
      acting = true
      try {
        const stillPresent = target.api
          ? await bridge.catalog().then(
              (r) => r.instance === target.instance && r.items.some((p) => p.id === target.source),
              () => false,
            )
          : await findSessions(root).then(
              (r) => r.files.some((f) => f.path === target.path),
              () => false,
            )
        if (target !== binding || cancelled() || !stillPresent) throw problem('STALE')
        // A host restart invalidates all run IDs, approvals and selection grants.
        // No automatic retry, even when the result transport disconnects.
        return await bridge.perform(target.source, command, target.instance)
      } finally {
        acting = false
      }
    },
  }
}
