// Read-only fallback for DSH Desktop/web-app 0.3.0-rc.4 and compatible hosts.
// Requires sessionController.list + events (legacy page), workspaceRegistry
// and the host-filtered list. Recheck remoteAccess when provided. No Agent
// activation, direct persistence access or unfiltered event crosses this API.
import { createHash } from 'node:crypto'
import { setImmediate as yieldToHost } from 'node:timers/promises'
import { hidden, visible, publicEvent } from './public-events.js'
import { problem } from './protocol.js'

const maxSessions = 512
const maxEvents = 20000
const maxBytes = 8 * 1024 * 1024 - 2048 // Reserve space for the header and envelope.
const validId = (id) =>
  typeof id === 'string' && id.length > 0 && id.length <= 256 && !/[\0-\x1f\x7f]/.test(id)
const modelName = (value) =>
  typeof value === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(value) ? value : ''
function archivedIds(ctx) {
  const ids = ctx.workspaceRegistry?.archivedSessionIds
  if (!Array.isArray(ids) || !ids.every(validId)) throw problem('UNSUPPORTED')
  return ids
}

function allowed(ctx, id) {
  const policy = ctx.remoteAccess
  return policy === undefined || policy.allows({ kind: 'session', id }) === true
}

function summary(row, pinned) {
  // DSH's history controller rejects records lacking a working directory.
  // Rewinds are independent conversations; side and subagent histories are not.
  if (
    hidden(row) ||
    typeof row.cwd !== 'string' ||
    !row.cwd.trim() ||
    row.blank !== false ||
    typeof row.running !== 'boolean' ||
    (row.origin !== undefined && row.origin !== 'rewind') ||
    (row.parentSessionId !== undefined && row.origin !== 'rewind') ||
    (row.delegationDepth !== undefined && row.delegationDepth !== 0) ||
    (row.formatStatus !== undefined && row.formatStatus !== 'current') ||
    !Number.isSafeInteger(row.updatedAt) ||
    row.updatedAt < 0
  )
    return null
  const { sessionId: id, updatedAt: modified, running, projections } = row
  const hints = projections?.values
  const title = hints?.title
  const name = typeof title === 'string' ? title.trim().slice(0, 120) : ''
  const model = modelName(hints?.modelSelection?.lastUsed?.model)
  // updatedAt only tracks human input. Include the projection watermark and
  // active state so a later assistant response also invalidates the snapshot.
  const seq = Number.isSafeInteger(projections?.asOfSeq) ? projections.asOfSeq : -1
  const stamp = createHash('sha256')
    .update(JSON.stringify([modified, running, projections?.kind === 'sequenced', seq, name, model]))
    .digest('hex')
  return { id, name, modified, stamp, pinned, running, model }
}

// Only return stable error categories. Remote errors can include IDs, user
// text and paths. Unknown API shapes must never silently replace a good view.
async function read(lifetime, action) {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(9000)])
  const stopped = Promise.withResolvers()
  const abort = () => stopped.reject(signal.reason)
  try {
    signal.throwIfAborted()
    signal.addEventListener('abort', abort, { once: true })
    const value = await Promise.race([action(signal), stopped.promise])
    signal.throwIfAborted()
    return value
  } catch (error) {
    if (lifetime.aborted) throw problem('STALE')
    if (signal.aborted) throw problem('BUSY')
    switch (error?.code) {
      case 'session/not-found':
      case 'NOT_FOUND':
        throw problem('NOT_FOUND')
      case 'DENIED':
      case 'gateway/forbidden':
        throw problem('DENIED')
      default:
        throw problem('UNSUPPORTED')
    }
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

export function createCatalog(ctx) {
  const lifetime = new AbortController()
  let directory = new Map()
  let refreshed = 0
  let updating

  function refresh() {
    return read(lifetime.signal, async (signal) => {
      const controller = ctx.sessionController
      if (typeof controller.events !== 'function' && typeof controller.page !== 'function')
        throw problem('UNSUPPORTED')
      if (ctx.remoteAccess !== undefined && typeof ctx.remoteAccess?.allows !== 'function')
        throw problem('UNSUPPORTED')
      const result = await controller.list({}, signal)
      signal.throwIfAborted()
      if (!Array.isArray(result?.items)) throw problem('UNSUPPORTED')
      const archived = new Set(archivedIds(ctx))
      const pins = ctx.workspaceRegistry.pinnedSessionIds
      const pinned = new Set(Array.isArray(pins) ? pins : [])
      const rows = new Map()
      const seen = new Set()
      let recognized = false
      for (const row of result.items.slice(0, 20000)) {
        try {
          const id = row?.sessionId
          if (!validId(id)) continue
          if (typeof row.blank === 'boolean' && typeof row.running === 'boolean') recognized = true
          if (archived.has(id)) continue
          if (seen.has(id)) {
            rows.delete(id)
            continue
          }
          seen.add(id)
          if (!allowed(ctx, id)) continue
          const entry = summary(row, pinned.has(id))
          if (entry) rows.set(id, entry)
        } catch {
          // One malformed optional projection or denied resource stays local.
        }
      }
      if (result.items.length && !recognized) throw problem('UNSUPPORTED')
      const items = [...rows.values()]
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.modified - a.modified)
        .slice(0, maxSessions)
      signal.throwIfAborted()
      directory = new Map(items.map((item) => [item.id, item.model]))
      refreshed = Date.now()
      return items
    })
  }

  // Share an in-flight refresh. A second poll cannot accidentally invalidate
  // history already being read, or replace a newer authorization list.
  function list() {
    updating ??= refresh()
      .catch((error) => {
        directory.clear()
        refreshed = 0
        throw error
      })
      .finally(() => {
        updating = undefined
      })
    return updating
  }

  function authorize(id) {
    if (!directory.has(id) || archivedIds(ctx).includes(id)) throw problem('NOT_FOUND')
    if (!allowed(ctx, id)) throw problem('DENIED')
  }

  async function history(id) {
    if (!validId(id)) throw problem('NOT_FOUND')
    if (updating || !refreshed || Date.now() - refreshed > 5000) await list()
    return read(lifetime.signal, async (signal) => {
      const controller = ctx.sessionController
      const page = typeof controller.events === 'function' ? controller.events : controller.page
      const address = { kind: 'session', sessionId: id }
      const events = []
      let bytes = 0,
        scanned = 0,
        model = '',
        partial = false
      let throughSeq, beforeSeq
      // A page is chronological. Walk it backwards, retaining the newest public
      // suffix on overflow. Pin the first inclusive cursor across older pages.
      pages: for (let index = 0; ; index++) {
        if (index >= 64) {
          partial = true
          break
        }
        authorize(id)
        const request = { address, maxMessages: 512 }
        if (index > 0) Object.assign(request, { throughSeq, beforeSeq })
        const { cursor, records, hasMore } = await page.call(controller, request, signal)
        signal.throwIfAborted()
        if (
          !Number.isSafeInteger(cursor) ||
          cursor < -1 ||
          cursor === Number.MAX_SAFE_INTEGER ||
          (index > 0 && cursor !== throughSeq) ||
          typeof hasMore !== 'boolean' ||
          !Array.isArray(records) ||
          (!records.length && (cursor !== -1 || hasMore))
        )
          throw problem('UNSUPPORTED')
        throughSeq = cursor
        beforeSeq ??= cursor + 1
        for (let i = records.length - 1; i >= 0; i--) {
          if (++scanned > 100000) {
            partial = true
            break pages
          }
          if (scanned % 512 === 0) {
            await yieldToHost()
            signal.throwIfAborted()
          }
          const entry = records[i]
          const event = entry?.event
          beforeSeq--
          if (entry?.type !== 'event' || typeof event?.type !== 'string' || event.seq !== beforeSeq)
            throw problem('UNSUPPORTED')
          if (event.type === 'request/context') {
            if (!visible(event)) continue
            model ||= modelName(event.data?.model)
            continue
          }
          const safe = publicEvent(event)
          if (!safe) continue
          bytes += Buffer.byteLength(JSON.stringify(safe)) + 1
          if (events.length >= maxEvents || bytes > maxBytes) {
            partial = true
            break pages
          }
          events.push(safe)
        }
        if (beforeSeq < 0 || hasMore !== beforeSeq > 0) throw problem('UNSUPPORTED')
        if (!hasMore) break
      }
      authorize(id)
      return { header: { id, model: model || directory.get(id) }, events: events.reverse(), partial }
    })
  }

  return {
    list,
    history,
    dispose() {
      lifetime.abort()
      directory.clear()
    },
  }
}
