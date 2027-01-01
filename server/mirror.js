import { randomUUID, createHash } from 'node:crypto'
import { localBridge } from '../bridge/channel.js'
import { controlSession, validAction } from './control.js'
import { fields, safeCode, uuid } from '../bridge/protocol.js'
import { defaultSessionRoot, findSessions, readSession } from './session-reader.js'
import { publicEvent, hidden, visible as publicRow } from '../bridge/public-events.js'
import { eventProjection } from '../web/sessions.js'

const send = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(data))
}

// The selected history can be much larger than the catalogue. Bound the
// serialized copy and respect backpressure instead of materializing a second
// multi-megabyte UTF-16 document and its encoded copy in the Node heap.
async function sendHistory(res, snapshot) {
  const { detail, ...catalogue } = snapshot
  const { events, ...header } = detail
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  let part =
    JSON.stringify(catalogue).slice(0, -1) +
    ',"detail":' +
    JSON.stringify(header).slice(0, -1) +
    ',"events":['
  for (let i = 0; i < events.length; i++) {
    part += (i ? ',' : '') + JSON.stringify(events[i])
    if (part.length < 32768) continue
    if (!res.write(part)) {
      await new Promise((resolve) => {
        const done = () => {
          res.off('close', done)
          res.off('drain', done)
          resolve()
        }
        res.once('close', done)
        res.once('drain', done)
        if (res.destroyed || !res.writableNeedDrain) done()
      })
      if (res.destroyed) return
    }
    part = ''
  }
  res.end(part + ']}}')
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
function project(detail) {
  const parsed = eventProjection(false, 20000, detail)
  let model = '',
    content = false
  function push(row) {
    if (row?.type === 'request/context') {
      if (!publicRow(row)) return
      const value = row.data?.model
      if (typeof value === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(value)) model = value
      return
    }
    const item = publicEvent(row)
    if (!item) return
    if (['user/message', 'assistant/message', 'tool/call'].includes(item.type)) content = true
    parsed.push(item)
  }
  function finish({ header, events, partial }) {
    if (
      hidden(header) ||
      ['subagent', 'side'].includes(header.origin) ||
      header.delegationDepth > 0
    )
      return null
    // The bridge provides an array. Disk snapshots have fed the same visitor
    // during parsing, so raw records need not outlive their read chunk.
    for (const row of events) push(row)
    if (!content) return null
    if (!model && typeof header.model === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(header.model))
      model = header.model
    const { title, events: visible, summary, nodes, rounds, ...stats } = parsed.finish()
    const waiting = stats.status === '未记录结束'
    if (waiting) stats.status = '未结束'
    return {
      meta: { ...stats, name: title, model, partial, waiting },
      detail: { events: visible, summary, nodes, rounds },
    }
  }
  return { push, finish }
}

// Cache the small catalog only. A change to a file replaces its previous
// snapshot, so retries and partial writes cannot double count tokens.
export function sessionMirror({
  token,
  root = defaultSessionRoot(),
  batch = 16,
  bridge,
  cooperative = false,
}) {
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('Invalid session channel')
  bridge ??= localBridge({ root, cooperative })
  const control = controlSession(root, bridge)
  // A successful host read replaces the projection cache. Remember failed
  // disk fingerprints separately so the next poll doesn't switch straight back.
  const unreadable = new Map()
  let cache = new Map(),
    generation = 0,
    retryCatalog = null,
    expires,
    busy = false
  const clear = () => {
    control.revoke()
    generation++
    cache.clear()
    unreadable.clear()
    retryCatalog = null
    clearTimeout(expires)
  }
  // DSH's session controller is the stable read boundary when available.
  // Never interpret a different log schema as v4. A legacy host still works
  // with the local reader. Read-only mode prefers the disk without contacting
  // the host unless that source is missing or cannot be decoded.
  async function discover(dual) {
    let fallback = null
    const local = async () => ({
      ...(await findSessions(root, cooperative)),
      source: 'disk',
      fallback,
    })
    const official = async () => {
      const { items, instance } = await bridge.catalog()
      const files = items.map((p) => {
        if (
          typeof p.id !== 'string' ||
          !p.id ||
          p.id.length > 256 ||
          typeof p.stamp !== 'string' ||
          !Number.isSafeInteger(p.modified) ||
          p.modified < 0 ||
          p.modified > 8640000000000000
        )
          throw new Error()
        return {
          path: 'host:' + p.id,
          sessionId: p.id,
          stamp: instance + ':' + p.stamp,
          instance,
          modified: p.modified,
          pinned: !!p.pinned,
        }
      })
      return { files, skipped: 0, source: 'host', fallback: null }
    }
    if (retryCatalog && retryCatalog.until > Date.now()) {
      const disk = await local().catch(() => null)
      if (disk?.files.length) return { ...disk, fallback: retryCatalog.code }
    }
    if (dual) {
      try {
        return await official()
      } catch (error) {
        fallback = safeCode(error, 'UNSUPPORTED')
      }
      return local()
    }
    let disk
    try {
      disk = await local()
    } catch (error) {
      try {
        return await official()
      } catch {
        throw error
      }
    }
    if (
      !disk.files.length ||
      disk.skipped ||
      disk.files.some((f) => unreadable.get(f.path) === f.stamp)
    ) {
      try {
        const remote = await official()
        if (remote.files.length) return remote
      } catch {}
    }
    return disk
  }
  async function poll({ selected, version, control: dual }, cancelled, alternate) {
    const epoch = generation
    const found = alternate ?? (await discover(dual))
    const previous = new Map(
      [...cache.values()].filter((r) => r.source && r.meta).map((r) => [r.source, r]),
    )
    const byPath = new Map([...cache].filter(([, r]) => r.source).map(([k, v]) => [k, v]))
    const files = found.files.slice()
    const active = files.findIndex(
      (f) => (byPath.get(f.path) ?? previous.get(f.sessionId))?.id === selected,
    )
    if (active > 0) files.unshift(files.splice(active, 1)[0])
    const next = new Map(),
      items = []
    let skipped = found.skipped,
      remaining = 0,
      loaded = 0,
      detail = null
    const seen = new Set()
    let historyFailure = null
    const started = Date.now()
    for (const file of files) {
      if (epoch !== generation || cancelled()) return null
      let record = cache.get(file.path)
      const changed =
        record?.stamp !== file.stamp ||
        record?.retryOnce ||
        (record?.failed && Date.now() > record.retry)
      const needsDetail = record?.id === selected && record?.version !== version
      if (changed || needsDetail) {
        if (loaded >= batch || (loaded > 0 && Date.now() - started > 700)) {
          remaining++
          if (record) next.set(file.path, record)
          continue
        }
        loaded++
        try {
          const projection = project(!!selected && previous.get(file.sessionId)?.id === selected)
          const log = file.instance
            ? await bridge.history(file.sessionId, file.instance)
            : await readSession(root, file, projection.push, cooperative)
          const value = projection.finish(log)
          if (value && file.instance && log.partial) {
            value.meta.truncated = true
            value.meta.partial = false
          }
          const id = previous.get(log.header.id)?.id ?? randomUUID()
          const rev = changed ? randomUUID() : record.version
          record = {
            source: log.header.id,
            // This stable local bookmark never serves as a selection or control token.
            bookmark: createHash('sha256')
              .update('xiyu.star.v1\0' + log.header.id)
              .digest('hex'),
            id,
            stamp: file.stamp,
            instance: file.instance,
            version: rev,
            meta: value?.meta,
          }
          if (value && selected === id) detail = { id, version: rev, ...value.detail }
        } catch (error) {
          if (file.instance && (!historyFailure || previous.get(file.sessionId)?.id === selected)) {
            historyFailure = { code: safeCode(error, 'UNSUPPORTED'), id: file.sessionId }
          }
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
        bookmark: record.bookmark,
        version: record.version,
        modified: file.modified,
        pinned: !!file.pinned,
        busy,
        state: record.meta.waiting && !busy ? 0 : record.meta.state,
      })
    }
    if (epoch !== generation || cancelled()) return null
    if (historyFailure && (!items.length || previous.get(historyFailure.id)?.id === selected)) {
      const disk = await findSessions(root).catch(() => null)
      if (epoch !== generation || cancelled()) return null
      if (disk?.files.some((file) => file.sessionId === historyFailure.id)) {
        control.revoke()
        retryCatalog = { until: Date.now() + 15000, code: historyFailure.code }
        return poll({ selected, version, control: dual }, cancelled, {
          ...disk,
          source: 'disk',
          fallback: historyFailure.code,
        })
      }
    }
    if (detail && !items.some((p) => p.id === detail.id)) detail = null
    if (found.source === 'disk') {
      unreadable.clear()
      for (const [path, record] of next) if (record.failed) unreadable.set(path, record.stamp)
    }
    cache = next
    items.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.modified - a.modified)
    return { items, skipped, remaining, detail, source: found.source, fallback: found.fallback }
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
      if (req.headers['content-type'] !== 'application/json')
        return send(res, 415, { code: 'TYPE' })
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
            snapshot.fallback,
          )
          if (before !== generation) return send(res, 409, { code: 'STALE' })
        }
        if (res.destroyed) return
        if (snapshot?.detail?.events?.length) await sendHistory(res, snapshot)
        else send(res, snapshot ? 200 : 409, snapshot ?? { code: 'BUSY' })
      } catch (err) {
        control.revoke()
        if (res.headersSent) return res.destroy()
        send(res, 503, { code: err?.code === 'ENOENT' ? 'MISSING' : 'UNAVAILABLE' })
      } finally {
        busy = false
        expires = setTimeout(clear, 120000)
        expires.unref()
      }
    },
  }
}
