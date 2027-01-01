import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { parseSession } from '../web/sessions.js'

// Only the JSONL chosen by the user crosses loopback. Never accept paths,
// arbitrary archive members, a session selector or any kind of operation.
const limit = 8 * 1024 * 1024

function* projection({ title, events, nodes, rounds, summary, ...stats }) {
  // The full text is in events. Do not expand the same multi-MiB prompt or
  // response again for the overview, graph and per-turn counters.
  const project = { ...stats, name: title, model: 'DSH' }
  const graph = {
    nodes: nodes.map(([name, icon, state, status, text]) => [
      name,
      icon,
      state,
      status,
      text.slice(0, 512),
    ]),
    rounds: rounds.map(({ tokens }) => ({ tokens })),
    summary: events.some((row) => row[1] === 'ai') ? '' : summary,
  }
  yield '{"project":' + JSON.stringify(project) + ',"detail":{'
  yield JSON.stringify(graph).slice(1, -1) + ',"events":['
  for (let i = 0; i < events.length; i++) yield (i ? ',' : '') + JSON.stringify(events[i])
  yield ']}}'
}

export async function nativeArchive(req, res, token) {
  const fail = (status, code) => {
    req.resume()
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ code }))
  }
  if (
    req.method !== 'POST' ||
    !/^[0-9a-f]{64}$/.test(token) ||
    req.headers['x-xiyu-sync'] !== token ||
    req.headers.host !== '127.0.0.1:' + req.socket.localPort ||
    req.headers.origin !== 'http://' + req.headers.host ||
    req.headers['sec-fetch-site'] !== 'same-origin'
  )
    return fail(403, 'DENIED')
  if (req.headers['content-type'] !== 'application/octet-stream') return fail(415, 'TYPE')
  const length = Number(req.headers['content-length'])
  if (!Number.isSafeInteger(length) || length < 1 || length > limit) return fail(413, 'SIZE')
  let bytes = Buffer.allocUnsafeSlow(length)
  let offset = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (offset + chunk.length > length) return fail(413, 'SIZE')
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  if (offset !== length) return fail(400, 'INVALID')
  let session
  try {
    session = parseSession(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return fail(400, 'INVALID')
  } finally {
    bytes.fill(0)
    bytes = null
  }
  res.writeHead(200, {
    'Content-Type': 'application/json',
    'Content-Encoding': 'gzip',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  await pipeline(projection(session), createGzip({ level: 1 }), res)
}
