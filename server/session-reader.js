// Read the DSH desktop JSONL backend without opening its writer, lease or migration APIs.
// Data returned here is private. Project it to visible events before leaving the server.
import {
  constants as fs,
  closeSync,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs'
import { setImmediate as relinquish } from 'node:timers/promises'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { constants as zlib, createZstdDecompress, zstdDecompressSync } from 'node:zlib'

const limit = 32 * 1024 * 1024
const rowsLimit = 20000
const projectKey = /^(?:--[A-Za-z0-9._~-]{1,251}--|_no-cwd)$/
const segment = /^(?:[A-Za-z0-9._-]|~[0-9A-F]{4})+$/
const generation = /^session(?:\.v([1-9]\d*))?\.jsonl(\.zstd)?$/
const unsafe = () => new Error('无法核验本地 DSH 会话目录或文件。')
const invalid = () => new Error('DSH 会话格式不受支持、记录损坏或超过读取上限。')
const stamp = (s) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')
const samePath = (a, b) => relative(a, b) === ''
const plain = (s) => s.isFile() && s.nlink === 1n && !s.isSymbolicLink()

export function defaultSessionRoot(env = process.env) {
  const home = homedir()
  let root = env.DSH_HOME?.trim() ? env.DSH_HOME : join(home, '.dsh')
  if (/^~(?:[\\/]|$)/.test(root)) root = join(home, root.slice(2))
  return resolve(root, 'sessions')
}

// The native service runs outside the UI process. Windows libuv commits
// an 8 MiB worker stack on the first asynchronous file operation. Read
// bounded chunks here and explicitly yield to commands and cancellation.
// Browser servers retain the asynchronous file adapter.
const asyncFiles = { lstat, open, opendir, realpath, cooperative: false }
const smallFiles = {
  cooperative: true,
  lstat: lstatSync,
  realpath: realpathSync.native,
  async *opendir(path) {
    const dir = opendirSync(path)
    try {
      let count = 0
      for (let item; (item = dir.readSync()) !== null; ) {
        if (++count % 32 === 0) await relinquish()
        yield item
      }
    } finally {
      dir.closeSync()
    }
  },
  open(path, flags) {
    const fd = openSync(path, flags)
    return {
      stat: (opts) => fstatSync(fd, opts),
      close: () => closeSync(fd),
      async read(buffer, offset, length, position) {
        await relinquish()
        return { bytesRead: readSync(fd, buffer, offset, Math.min(length, 65536), position) }
      },
    }
  },
}

// Refuse junctions and aliases, including a directory swapped after enumeration.
async function directory(path, io) {
  const meta = await io.lstat(path)
  if (!meta.isDirectory() || meta.isSymbolicLink() || !samePath(await io.realpath(path), path))
    throw unsafe()
}

async function snapshot(io, path, maximum, expected, read = readBytes) {
  const before = await io.lstat(path, { bigint: true })
  if (
    !plain(before) ||
    before.size > maximum ||
    (expected && stamp(before) !== expected) ||
    !samePath(await io.realpath(path), path)
  )
    throw unsafe()
  const handle = await io.open(path, fs.O_RDONLY | (fs.O_NOFOLLOW ?? 0) | (fs.O_NONBLOCK ?? 0))
  try {
    const opened = await handle.stat({ bigint: true })
    if (!plain(opened) || stamp(opened) !== stamp(before)) throw unsafe()
    // Only the identified prefix. A newly appended batch belongs to the next scan.
    const result = await read(handle, Number(opened.size))
    const after = await handle.stat({ bigint: true })
    if (
      !plain(after) ||
      after.size < opened.size ||
      (after.size === opened.size && stamp(after) !== stamp(opened))
    )
      throw unsafe()
    return result
  } finally {
    await handle.close()
  }
}
async function readBytes(handle, size) {
  const bytes = Buffer.alloc(size)
  for (let offset = 0; offset < size; ) {
    const { bytesRead } = await handle.read(bytes, offset, size - offset, offset)
    if (!bytesRead) throw unsafe()
    offset += bytesRead
  }
  return bytes
}

// DSH stores archive membership outside the log in the workspace singleton.
// Read only this well-known registry, never follow paths in it or expose the tables.
async function workspace(root, io) {
  const empty = { archived: new Set(), pinned: new Set() }
  if (!samePath(root, join(dirname(root), 'sessions'))) return empty
  const dir = join(dirname(root), 'storages')
  const path = join(dir, 'workspace.json')
  try {
    await directory(dir, io)
    await io.lstat(path)
  } catch (e) {
    if (e.code === 'ENOENT') return empty
    throw unsafe()
  }
  const bytes = await snapshot(io, path, 4 * 1024 * 1024)
  let document
  try {
    document = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw invalid()
  }
  if (document?.unit?.name !== 'workspace' || ![1, 2].includes(document.unit.version))
    throw invalid()
  const state = document.global
  if (state == null) return empty
  if (typeof state !== 'object' || Array.isArray(state)) throw invalid()
  function ids(field) {
    const values = state[field] === undefined ? [] : state[field]
    if (!Array.isArray(values) || values.some((x) => typeof x !== 'string')) throw invalid()
    return new Set(values)
  }
  return { archived: ids('archivedSessionIds'), pinned: ids('pinnedSessionIds') }
}

const decode = (name) =>
  name.replace(/~([0-9A-F]{4})/g, (_, n) => String.fromCharCode(parseInt(n, 16)))
async function latest(folder, io) {
  let selected = null,
    count = 0
  for await (const item of await io.opendir(folder)) {
    if (++count > 256) throw invalid()
    const match = generation.exec(item.name)
    if (!match) continue
    const version = Number(match[1] ?? 0)
    if (version > 4) throw invalid()
    if (version !== 4) continue
    // Two encodings of the same generation are ambiguous. Never fall back
    // to old history when a current-generation file cannot be verified.
    if (selected || !item.isFile() || item.isSymbolicLink()) throw invalid()
    selected = join(folder, item.name)
  }
  if (!selected) throw invalid()
  const meta = await io.lstat(selected, { bigint: true })
  if (!plain(meta) || meta.size > limit) throw unsafe()
  return { path: selected, stamp: stamp(meta), modified: Number(meta.mtimeNs) / 1e6 }
}

export async function findSessions(root, cooperative = false) {
  const io = cooperative ? smallFiles : asyncFiles
  if (!isAbsolute(root)) throw unsafe()
  root = resolve(root)
  await directory(root, io)
  const { archived, pinned } = await workspace(root, io)
  const files = []
  let skipped = 0,
    entries = 0
  projects: for await (const project of await io.opendir(root)) {
    if (++entries > 8192) {
      skipped++
      break
    }
    if (!projectKey.test(project.name) || !project.isDirectory() || project.isSymbolicLink()) {
      skipped++
      continue
    }
    const parent = join(root, project.name)
    try {
      await directory(parent, io)
      for await (const session of await io.opendir(parent)) {
        if (++entries > 8192) {
          skipped++
          break projects
        }
        if (
          !segment.test(session.name) ||
          session.name.startsWith('.') ||
          !session.isDirectory() ||
          session.isSymbolicLink()
        ) {
          skipped++
          continue
        }
        const id = decode(session.name)
        if (archived.has(id)) continue
        const folder = join(parent, session.name)
        try {
          await directory(folder, io)
          const entry = await latest(folder, io)
          entry.sessionId = id
          if (pinned.has(id)) entry.pinned = true
          files.push(entry)
        } catch {
          skipped++
        }
      }
    } catch {
      skipped++
    }
  }
  files.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path))
  return { files, skipped }
}

// RFC 8878 frame and block headers give each append's byte boundary. Node can
// stop after the first frame or yield the last text before its checksum exists,
// so a successful decode by itself isn't proof that a batch has been committed.
function frameEnd(bytes, start) {
  if (start + 5 > bytes.length) return null
  if (bytes.readUInt32LE(start) !== 0xfd2fb528) throw invalid()
  const flags = bytes[start + 4]
  if (flags & 0x18) throw invalid()
  const single = Boolean(flags & 0x20)
  const dictionaryBytes = [0, 1, 2, 4][flags & 3]
  const sizeBytes = [single ? 1 : 0, 2, 4, 8][flags >>> 6]
  let next = start + 5 + Number(!single) + dictionaryBytes + sizeBytes
  while (next + 3 <= bytes.length) {
    const block = bytes.readUIntLE(next, 3)
    const kind = (block >>> 1) & 3
    if (kind === 3 || block >>> 3 > 131072) throw invalid()
    next += 3 + (kind === 1 ? 1 : block >>> 3)
    if (block & 1) {
      if (flags & 4) next += 4
      return next <= bytes.length ? next : null
    }
  }
  return null
}

// Keep the original append boundary even while a writer extends the file.
// Reuse a 64 KiB buffer and grow only for an individual large Zstd frame.
async function parse(handle, size, compressed, accept, cooperative) {
  let header,
    used = 0,
    count = 0,
    frames = 0
  const events = []
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const fragments = []
  function records(data) {
    used += data.length
    if (used > limit) throw invalid()
    for (let pos = 0; pos < data.length; ) {
      const end = data.indexOf(10, pos)
      if (end === -1) {
        // The read buffer will be reused. Decode only complete lines so a
        // split UTF-8 character or an uncommitted append cannot leak out.
        fragments.push(Buffer.from(data.subarray(pos)))
        return
      }
      let line = data.subarray(pos, end)
      if (fragments.length) {
        fragments.push(line)
        line = Buffer.concat(fragments)
        fragments.length = 0
      }
      if (count >= rowsLimit || !line.length) throw invalid()
      const value = JSON.parse(utf8.decode(line))
      if (typeof value?.type !== 'string') throw invalid()
      if (!header) {
        if (
          value.type !== 'session' ||
          value.version !== 4 ||
          typeof value.id !== 'string' ||
          !value.id
        )
          throw invalid()
        header = value
      } else {
        if (value.type === 'session') throw invalid()
        count++
        if (accept) accept(value)
        else events.push(value)
      }
      pos = end + 1
    }
  }
  let bytes = Buffer.alloc(Math.min(size, 65536))
  let pending = 0
  for (let offset = 0; offset < size; ) {
    if (pending === bytes.length) {
      const grown = Buffer.alloc(Math.min(size, bytes.length * 2))
      bytes.copy(grown)
      bytes = grown
    }
    const available = Math.min(bytes.length - pending, size - offset)
    const { bytesRead } = await handle.read(bytes, pending, available, offset)
    if (!bytesRead) throw unsafe()
    offset += bytesRead
    if (!compressed) {
      records(bytes.subarray(0, bytesRead))
      continue
    }
    pending += bytesRead
    const loaded = bytes.subarray(0, pending)
    let pos = 0
    while (pos < pending) {
      const end = frameEnd(loaded, pos)
      if (end === null) break
      if (++frames > rowsLimit + 1 || used >= limit) throw invalid()
      const prior = used
      const params = { [zlib.ZSTD_d_windowLogMax]: 25 }
      const frame = loaded.subarray(pos, end)
      let small
      if (cooperative && frame.length <= 65536) {
        if (frames % 32 === 0) await relinquish()
        try {
          small = zstdDecompressSync(frame, { params, maxOutputLength: 131072 })
        } catch (err) {
          if (err.code !== 'ERR_BUFFER_TOO_LARGE') throw err
        }
      }
      if (small) records(small)
      else {
        const decoder = createZstdDecompress({ params })
        decoder.end(frame)
        for await (const chunk of decoder) records(chunk)
      }
      if (prior === used || fragments.length) throw invalid()
      pos = end
    }
    if (pos) {
      bytes.copyWithin(0, pos, pending)
      pending -= pos
    }
  }
  const partial = !!(pending || fragments.length)
  if (!header) throw invalid()
  return { header, events, partial }
}

// The optional visitor accumulates a private, provisional projection only.
// Never publish it until the identity, checksum and final stat checks pass.
export async function readSession(root, file, accept, cooperative = false) {
  const io = cooperative ? smallFiles : asyncFiles
  if (
    !isAbsolute(root) ||
    typeof file?.path !== 'string' ||
    typeof file.stamp !== 'string' ||
    !file.stamp
  )
    throw unsafe()
  root = resolve(root)
  const path = file.path
  const folder = dirname(path)
  const parent = dirname(folder)
  const id = basename(folder)
  if (
    !isAbsolute(path) ||
    path !== normalize(path) ||
    !samePath(dirname(parent), root) ||
    !projectKey.test(basename(parent)) ||
    !segment.test(id) ||
    id.startsWith('.') ||
    !/^session\.v4\.jsonl(?:\.zstd)?$/.test(basename(path))
  )
    throw unsafe()
  await directory(root, io)
  await directory(parent, io)
  await directory(folder, io)
  return snapshot(io, path, limit, file.stamp, async (handle, size) => {
    try {
      const parsed = await parse(handle, size, path.endsWith('.zstd'), accept, cooperative)
      if (parsed.header.id !== decode(id)) throw invalid()
      return parsed
    } catch {
      // JSON errors and provider rows can contain private message fragments.
      throw invalid()
    }
  })
}
