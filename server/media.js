import { randomUUID } from 'node:crypto'
import { constants as fs } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { changes, check, maxMusicBytes, metadata, validId, validKey } from '../web/media-schema.js'

const audioBase = '/api/media/audio/'
const types = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  weba: 'audio/webm',
}
// A browser may first request the header, then the end of a track to read
// a seek table. Only a single byte range may be requested in each read.
function playbackRange(header, size) {
  if (header === undefined) return { start: 0, end: size - 1 }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header)
  if (!match || (!match[1] && !match[2])) return
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) return
  return { start, end }
}

const maxHeader = 768 * 1024
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
}
function reply(res, status, value) {
  res.writeHead(status, { ...headers, 'Content-Type': 'application/json' })
  res.end(JSON.stringify(value))
}

// A request consists of a short UTF-8 JSON prefix and the exact bytes of each
// new entry in order. No multipart filenames or absolute paths are accepted.
// Consume at most one network chunk beyond the current entry.
function reader(req) {
  const chunks = req.iterator({ destroyOnReturn: false })
  let rest = Buffer.alloc(0)
  return async (bytes, accept) => {
    while (bytes > 0) {
      if (!rest.length) {
        const chunk = await chunks.next()
        check(!chunk.done)
        rest = chunk.value
      }
      const part = rest.subarray(0, bytes)
      await accept(part)
      bytes -= part.length
      rest = rest.subarray(part.length)
    }
  }
}

async function ensureDirectory(path, create) {
  if (create) {
    try {
      await mkdir(path, { mode: 0o700 })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  const dir = await lstat(path)
  check(dir.isDirectory() && !dir.isSymbolicLink() && relative(path, await realpath(path)) === '')
}

const plain = (s) => s.isFile() && s.nlink === 1n && !s.isSymbolicLink()
async function regular(path) {
  const info = await lstat(path, { bigint: true })
  check(plain(info) && relative(path, await realpath(path)) === '')
  return info
}

async function readOnly(path, size, consume) {
  const before = await regular(path)
  check(size == null ? before.size <= maxHeader : before.size === BigInt(size))
  const handle = await open(path, fs.O_RDONLY | (fs.O_NOFOLLOW ?? 0) | (fs.O_NONBLOCK ?? 0))
  try {
    const now = await handle.stat({ bigint: true })
    check(
      plain(now) && now.dev === before.dev && now.ino === before.ino && now.size === before.size,
    )
    return await consume(handle)
  } finally {
    await handle.close()
  }
}

async function remove(path) {
  await regular(path)
  await unlink(path)
}

async function create(path, fill) {
  // A large upload can span several seconds. Recheck the directory before
  // each new file, including the final manifest.
  await ensureDirectory(dirname(path), false)
  const file = await open(path, 'wx', 0o600)
  try {
    try {
      await fill(file)
      await file.sync()
    } finally {
      await file.close()
    }
  } catch (e) {
    await remove(path).catch(() => {})
    throw e
  }
}

// A collection only references immutable UUID-named files next to its manifest.
// Commit the manifest last. An interrupted upload cannot replace a good list.
function collection(root, key) {
  const manifest = join(root, key + '.json')
  const blob = (id) => join(root, key + '-' + id + '.bin')
  async function load() {
    try {
      const raw = await readOnly(manifest, null, (h) => h.readFile('utf8'))
      return metadata(key, JSON.parse(raw))
    } catch (e) {
      if (e.code === 'ENOENT') return null
      throw e
    }
  }

  // An abrupt process exit can leave an uncommitted binary or a temp manifest.
  // Collect only names in our own namespace, never links or unknown files.
  async function sweep(current) {
    const keep = new Set(current?.files.map((f) => f.id))
    for (const name of await readdir(root)) {
      if (!name.startsWith(key + '-')) continue
      const id = name.slice(key.length + 1, -4)
      if (!validId(id)) continue
      if (name.endsWith('.tmp') || (name.endsWith('.bin') && !keep.has(id)))
        await remove(join(root, name)).catch(() => {})
    }
  }

  async function write(before, input, bytes, take) {
    const next = metadata(key, input.next)
    const { add, remove: outdated } = changes(before, next)
    check(Array.isArray(input.added) && input.added.length === add.length)
    check(add.every((f, i) => input.added[i] === f.id))
    check(bytes === add.reduce((total, f) => total + f.size, 0))
    const temp = join(root, key + '-' + randomUUID() + '.tmp')
    const created = []
    try {
      for (const { id, size } of add) {
        const path = blob(id)
        await create(path, (h) => take(size, (part) => h.writeFile(part)))
        created.push(path)
      }
      if (next.files.length) {
        await create(temp, (h) => h.writeFile(JSON.stringify(next)))
        created.push(temp)
        await ensureDirectory(root, false)
        if (before) await regular(manifest)
        await rename(temp, manifest)
      } else if (before) await remove(manifest)
    } catch (e) {
      for (const path of created) await remove(path).catch(() => {})
      throw e
    }
    for (const { id } of outdated) await remove(blob(id)).catch(() => {})
  }

  async function sendFile(res, list, id, playback = null) {
    check(validId(id))
    const entry = list?.files.find((f) => f.id === id)
    check(entry)
    await readOnly(blob(id), entry.size, async (handle) => {
      if (playback) {
        if (res.destroyed) return
        const bytes = playbackRange(playback.range, entry.size)
        if (!bytes) {
          res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + entry.size })
          return res.end()
        }
        const { start, end } = bytes
        const ext = entry.name.split('.').at(-1).toLowerCase()
        const type = Object.hasOwn(types, ext) ? types[ext] : entry.type
        const partial = playback.range !== undefined
        res.writeHead(partial ? 206 : 200, {
          ...headers,
          'Content-Type': type,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          ...(partial ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + entry.size } : {}),
        })
        // Pipe directly from the verified handle. Backpressure limits each
        // active reader to a small window, even for a 128 MiB track.
        return pipeline(
          handle.createReadStream({ autoClose: false, start, end, highWaterMark: 64 * 1024 }),
          res,
        )
      }
      res.writeHead(200, {
        ...headers,
        'Content-Type': 'application/octet-stream',
        'Content-Length': entry.size,
      })
      await pipeline(handle.createReadStream({ autoClose: false, end: entry.size - 1 }), res)
    })
  }

  return { load, write, sendFile, sweep }
}

export function mediaService({ token, root }) {
  check(typeof token === 'string' && /^[a-f0-9]{64}$/.test(token))
  check(isAbsolute(root) && !/^[/\\]{2}/.test(root))
  root = resolve(root)
  const pending = new Map()
  const clean = new Set()
  // HTMLAudioElement cannot send our secret POST header. Use a revocable,
  // single-track capability issued by that authenticated channel. URLs have
  // no desktop token, path, user-provided name or playlist credential.
  const streams = new Map()
  function revoke(url) {
    const grant = streams.get(url)
    streams.delete(url)
    if (grant) for (const res of grant.readers) res.destroy()
  }
  return async (req, res) => {
    const fail = (status) => {
      req.resume()
      if (res.headersSent) res.destroy()
      else reply(res, status, { error: 'MEDIA' })
    }
    if (req.url.startsWith(audioBase)) {
      if (req.method !== 'GET') return fail(405)
      if (
        req.headers['sec-fetch-site'] !== 'same-origin' ||
        req.headers['sec-fetch-dest'] !== 'audio' ||
        (req.headers.origin !== undefined && req.headers.origin !== 'http://' + req.headers.host)
      )
        return fail(403)
      const grant = streams.get(req.url)
      if (!grant) return fail(404)
      if (grant.readers.size >= 4) return fail(429)
      grant.readers.add(res)
      try {
        // Do not hold the playlist write queue open for a paused download.
        // Recheck the current manifest and file identity on every seek.
        await ensureDirectory(dirname(dirname(root)), false)
        await ensureDirectory(dirname(root), false)
        await ensureDirectory(root, false)
        const store = collection(root, 'music')
        const list = await store.load()
        if (streams.get(req.url) !== grant || res.destroyed) return
        await store.sendFile(res, list, grant.id, { range: req.headers.range })
      } catch {
        if (!res.destroyed) fail(404)
      } finally {
        grant.readers.delete(res)
      }
      return
    }
    if (req.method !== 'POST') return fail(405)
    if (
      req.headers.origin !== 'http://' + req.headers.host ||
      req.headers['x-xiyu-media'] !== token
    )
      return fail(403)
    if (req.headers['content-type'] !== 'application/octet-stream') return fail(415)
    const prefix = Number(req.headers['x-xiyu-metadata'])
    const size = Number(req.headers['content-length'])
    if (
      !Number.isSafeInteger(prefix) ||
      prefix < 1 ||
      prefix > maxHeader ||
      !Number.isSafeInteger(size) ||
      size < prefix ||
      size > prefix + maxMusicBytes
    )
      return fail(413)
    const take = reader(req)
    try {
      const parts = []
      await take(prefix, (part) => parts.push(part))
      const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
      const { key, op } = input
      check(validKey(key) && ['read', 'file', 'write', 'audio', 'release'].includes(op))
      if (op !== 'write') check(size === prefix)
      if (op === 'release') {
        check(key === 'music' && validId(input.grant))
        revoke(audioBase + input.grant)
        return reply(res, 204)
      }
      // A WebView may already have received the last response bytes while
      // the server is closing its file handle. Queue the next request instead
      // of treating a normal, rapid song switch as a failed write.
      const prior = pending.get(key)
      const gate = Promise.withResolvers()
      pending.set(key, gate.promise)
      try {
        await prior
        if (res.destroyed) return
        await ensureDirectory(dirname(dirname(root)), false)
        await ensureDirectory(dirname(root), true)
        await ensureDirectory(root, true)
        const store = collection(root, key)
        const before = await store.load()
        if (!clean.has(key)) {
          await store.sweep(before)
          clean.add(key)
        }
        if (op === 'read') return reply(res, 200, before)
        if (op === 'file') return await store.sendFile(res, before, input.id)
        if (op === 'audio') {
          check(
            key === 'music' && validId(input.id) && before?.files.some((f) => f.id === input.id),
          )
          if (streams.size >= 64) revoke(streams.keys().next().value)
          const grant = randomUUID()
          streams.set(audioBase + grant, { id: input.id, readers: new Set() })
          return reply(res, 200, { grant })
        }
        await store.write(before, input, size - prefix, take)
        if (key === 'music') {
          const retained = new Set(input.next.files.map((f) => f.id))
          for (const [url, grant] of streams) if (!retained.has(grant.id)) revoke(url)
        }
        reply(res, 204)
      } finally {
        gate.resolve()
        if (pending.get(key) === gate.promise) pending.delete(key)
      }
    } catch {
      fail(400)
    }
  }
}
