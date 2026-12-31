import { randomUUID } from 'node:crypto'
import { DshClient } from './dsh-client.js'
import { createProfile } from './profile.js'
import { publicEvent } from './public-events.js'

const models = ['deepseek-flash', 'deepseek-v4-pro']
const allowedErrors = new Set([
  'DSH_PROFILE',
  'DSH_START',
  'DSH_PROTOCOL',
  'DSH_TIMEOUT',
  'DSH_LIMIT',
  'DSH_DISCONNECTED',
  'DSH_CLOSED',
])
const json = (res, status, code) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ code }))
}
async function readBody(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > 32768) {
      req.resume()
      return null
    }
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

// A session owns one SDK process and one temporary workspace for its entire lifetime.
// Client-provided IDs are local handles only. DSH session IDs never cross HTTP.
export function liveApi(
  nonce,
  {
    apiKey,
    installDir,
    profile = createProfile,
    client = (opts) => new DshClient(opts),
    idleMs = 30 * 60_000,
  },
) {
  if (!apiKey?.trim()) throw new Error('实时模式需要 DEEPSEEK_API_KEY。')
  const sessions = new Map()
  let shuttingDown = false

  function release(s) {
    if (s.closing) return s.closing
    clearTimeout(s.timer)
    s.closing = (async () => {
      try {
        // Preflight may still be in progress when the user closes the window.
        await s.preparing.catch(() => {})
        await s.client?.close()
      } finally {
        await s.profile?.dispose()
      }
    })()
      .catch(() => console.error('DSH 临时会话清理失败。'))
      .finally(() => sessions.delete(s.id))
    return s.closing
  }
  function allocate(id, model) {
    const s = { id, model, sessionId: randomUUID(), seq: 0 }
    sessions.set(id, s)
    s.preparing = Promise.resolve()
      .then(() => profile({ apiKey, installDir }))
      .then((config) => {
        s.profile = config
        if (s.closing) return
        s.client = client({
          ...config,
          provider: 'deepseek-official',
          model,
          onEvent(sessionId, event) {
            if (s.closing || !s.send || sessionId !== s.sessionId) return
            const safe = publicEvent(event, [apiKey])
            if (safe) s.send(safe)
          },
        })
      })
    return s
  }
  async function turn(res, { id, model, text, seq }) {
    if (
      !models.includes(model) ||
      !Number.isSafeInteger(seq) ||
      seq < 1 ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 4000
    )
      return json(res, 400, 'INVALID')
    let s = sessions.get(id)
    if (!s && seq !== 1) return json(res, 410, 'EXPIRED')
    if (!s && sessions.size >= 4) return json(res, 429, 'CAPACITY')
    s ??= allocate(id, model)
    if (s.closing || s.send || s.model !== model || seq !== s.seq + 1) return json(res, 409, 'CONFLICT')
    clearTimeout(s.timer)
    s.seq = seq
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
    res.flushHeaders()
    res.once('close', () => {
      if (!res.writableEnded) void release(s)
    })
    const send = (data) => {
      if (!res.destroyed) res.write(JSON.stringify(data) + '\n')
    }
    let ended = false,
      bytes = 0,
      count = 0,
      limited = false
    s.send = (event) => {
      bytes += Buffer.byteLength(JSON.stringify(event))
      if (++count > 256 || bytes > 1024 * 1024) {
        limited = true
        void release(s)
        return
      }
      if (event.type === 'turn/end') ended = true
      send({ type: 'event', event })
    }
    try {
      send({ type: 'status', status: s.seq === 1 ? 'connecting' : 'running' })
      await s.preparing
      if (s.closing) throw new Error()
      if (seq === 1) {
        await s.client.start()
        send({ type: 'status', status: 'running' })
      }
      await s.client.run(s.sessionId, text.trim())
      if (s.closing || !ended) throw new Error()
      const expires = Date.now() + idleMs
      s.timer = setTimeout(() => void release(s), idleMs)
      s.timer.unref()
      send({ type: 'done', expires })
    } catch (e) {
      const code = limited
        ? 'DSH_LIMIT'
        : s.closing
          ? 'DSH_CLOSED'
          : allowedErrors.has(e?.code)
            ? e.code
            : 'DSH_RPC'
      send({ type: 'error', code })
      void release(s)
    } finally {
      s.send = null
      res.end()
    }
  }

  return {
    async handle(req, res, path) {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      if (req.method !== 'POST') return json(res, 405, 'METHOD')
      if (req.headers.origin !== 'http://' + req.headers.host || req.headers['x-xiyu-live'] !== nonce)
        return json(res, 403, 'DENIED')
      if (req.headers['content-type'] !== 'application/json') return json(res, 415, 'TYPE')
      const data = await readBody(req).catch(() => null)
      if (
        !data ||
        typeof data.id !== 'string' ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(data.id)
      )
        return json(res, 400, 'INVALID')
      if (shuttingDown) return json(res, 503, 'CLOSED')
      if (path === '/api/live/stop') {
        if (Object.keys(data).length !== 1) return json(res, 400, 'INVALID')
        const s = sessions.get(data.id)
        if (s) await release(s)
        return json(res, 200, 'STOPPED')
      }
      if (Object.keys(data).some((k) => !['id', 'seq', 'text', 'model'].includes(k)))
        return json(res, 400, 'INVALID')
      return turn(res, data)
    },
    close() {
      shuttingDown = true
      return Promise.all([...sessions.values()].map(release))
    },
  }
}
