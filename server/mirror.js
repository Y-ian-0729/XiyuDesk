import { randomUUID } from 'node:crypto'
import { controlSession, validAction } from './control.js'
import { fields, safeCode, uuid } from '../bridge/protocol.js'
import { defaultSessionRoot, findSessions, readSession } from './session-reader.js'
import { publicEvent } from './public-events.js'
import { projectEvents } from '../web/sessions.js'

const send = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(data))
}

async function selection(req) {
  const parts = []
  const action = req.url === '/api/sessions/act'
  let n = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if ((n += chunk.length) > (action ? 32768 : 256)) {
      req.resume()
      return null
    }
    parts.push(chunk)
  }
  const data = JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (action) return validAction(data) ? data : null
  const key = (v) => v === null || uuid(v)
  const keys = ['selected', 'version']
  if (req.url === '/api/sessions/sync' && data?.control === true) keys.push('control')
  if (!fields(data, keys) || !key(data.selected) || !key(data.version)) return null
  return data
}

// Project only public surface events. Physical IDs, workspace directories, runtime
// context, request headers, streams and private reasoning never enter the response.
function project(log) {
  const { header, events, partial } = log
  if (['subagent', 'side'].includes(header.origin) || header.delegationDepth > 0) return null
  let model = ''
  const safe = []
  for (const row of events) {
    if (row?.type === 'request/context') {
      const value = row.data?.model
      if (typeof value === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(value)) model = value
      continue
    }
    const item = publicEvent(row)
    if (item) safe.push(item)
  }
  if (!safe.some((row) => ['user/message', 'assistant/message', 'tool/call'].includes(row.type)))
    return null
  const parsed = projectEvents(safe, false, 20000)
  const { title, events: visible, summary, nodes, rounds, ...stats } = parsed
  const waiting = stats.status === '未记录结束'
  if (waiting) stats.status = '未结束'
  return {
    meta: { ...stats, name: title, model, partial, waiting },
    detail: { events: visible, summary, nodes, rounds },
  }
}

// Cache the small catalog only. A change to a file replaces its previous
// snapshot, so retries and partial writes cannot double count tokens.
export function sessionMirror({ token, root = defaultSessionRoot(), batch = 16, bridge }) {
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('Invalid session channel')
  const control = controlSession(root, bridge)
  let cache = new Map(),
    generation = 0,
    expires,
    busy = false
  const clear = () => {
    control.revoke()
    generation++
    cache.clear()
    clearTimeout(expires)
  }
  async function poll({ selected, version }, cancelled) {
    const epoch = generation
    const found = await findSessions(root)
    const files = found.files.slice()
    const active = files.findIndex((f) => cache.get(f.path)?.id === selected)
    if (active > 0) files.unshift(files.splice(active, 1)[0])
    const next = new Map(),
      items = []
    let skipped = found.skipped,
      remaining = 0,
      loaded = 0,
      detail = null
    const seen = new Set()
    for (const file of files) {
      if (epoch !== generation || cancelled()) return null
      let record = cache.get(file.path)
      const changed =
        record?.stamp !== file.stamp ||
        record?.retryOnce ||
        (record?.failed && Date.now() > record.retry)
      const needsDetail = record?.id === selected && record?.version !== version
      if (changed || needsDetail) {
        if (loaded >= batch) {
          remaining++
          if (record) next.set(file.path, record)
          continue
        }
        loaded++
        try {
          const log = await readSession(root, file)
          const value = project(log)
          const id = record?.source === log.header.id ? record.id : randomUUID()
          const rev = changed ? randomUUID() : record.version
          record = { source: log.header.id, id, stamp: file.stamp, version: rev, meta: value?.meta }
          if (value && selected === id) detail = { id, version: rev, ...value.detail }
        } catch {
          // An append can race the read after enumeration. Keep the last
          // good snapshot for one poll so an active draft does not disappear.
          if (record?.meta && !record.retryOnce) {
            record = { ...record, retryOnce: true, meta: { ...record.meta, partial: true } }
          } else record = { stamp: file.stamp, failed: true, retry: Date.now() + 15000 }
        }
      }
      next.set(file.path, record)
    }
    // Prioritizing a read must not reorder tied timestamps or duplicate IDs.
    for (const file of found.files) {
      const record = next.get(file.path)
      if (!record) continue
      if (record.failed) {
        skipped++
        continue
      }
      if (!record.meta || seen.has(record.source)) continue
      seen.add(record.source)
      const recent = Date.now() - file.modified < 10 * 60_000
      const busy = record.meta.waiting && recent
      items.push({
        ...record.meta,
        id: record.id,
        version: record.version,
        modified: file.modified,
        pinned: !!file.pinned,
        busy,
        state: record.meta.waiting && !busy ? 0 : record.meta.state,
      })
    }
    if (epoch !== generation || cancelled()) return null
    if (detail && !items.some((p) => p.id === detail.id)) detail = null
    cache = next
    items.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.modified - a.modified)
    return { items, skipped, remaining, detail }
  }
  return {
    clear,
    async handle(req, res) {
      if (req.method !== 'POST') return send(res, 405, { code: 'METHOD' })
      if (
        req.headers.origin !== 'http://' + req.headers.host ||
        req.headers['x-xiyu-sessions'] !== token
      )
        return send(res, 403, { code: 'DENIED' })
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, { code: 'TYPE' })
      const input = await selection(req).catch(() => null)
      if (!input) return send(res, 400, { code: 'INVALID' })
      if (req.url === '/api/sessions/end') {
        clear()
        return send(res, 200, { closed: true })
      }
      if (req.url === '/api/sessions/act') {
        try {
          const result = await control.act(input, () => res.destroyed)
          send(res, 200, result)
        } catch (err) {
          const code = safeCode(err)
          send(res, code === 'DENIED' ? 403 : code === 'OFFLINE' ? 503 : 409, { code })
        }
        return
      }
      if (busy) return send(res, 409, { code: 'BUSY' })
      if (!input.control) control.revoke()
      busy = true
      clearTimeout(expires)
      try {
        const before = generation
        const snapshot = await poll(input, () => res.destroyed)
        if (snapshot && input.control) {
          const selected = input.selected
          const tracked = !selected || snapshot.items.some((p) => p.id === selected)
          snapshot.control = await control.inspect(
            selected,
            tracked ? cache : new Map(),
            snapshot.items,
          )
          if (before !== generation) return send(res, 409, { code: 'STALE' })
        }
        if (!res.destroyed) send(res, snapshot ? 200 : 409, snapshot ?? { code: 'BUSY' })
      } catch (err) {
        control.revoke()
        send(res, 503, { code: err?.code === 'ENOENT' ? 'MISSING' : 'UNAVAILABLE' })
      } finally {
        busy = false
        expires = setTimeout(clear, 120000)
        expires.unref()
      }
    },
  }
}
