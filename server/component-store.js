// The host owns the allowlist and trust anchor. The market never supplies a
// path, URL or key. Both formats are deterministic, signed JSON envelopes.
// A .xiyu envelope is followed by LF and one Brotli stream of the listed files.
import { createHash, createPublicKey, randomUUID, sign, verify } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { brotliCompressSync, brotliDecompressSync, constants as z } from 'node:zlib'

const headerLimit = 64 * 1024
const packageLimit = 2 * 1024 * 1024
const contentLimit = 4 * 1024 * 1024
const hash = (data) => createHash('sha256').update(data).digest('hex')
const bytes = (data) => Buffer.from(JSON.stringify(data))
const catalogName = 'catalog.json'
const packageName = (id) => id + '.xiyu'
const exact = (obj, keys) =>
  !!obj &&
  Object.getPrototypeOf(obj) === Object.prototype &&
  Object.keys(obj).length === keys.length &&
  keys.every((key) => Object.hasOwn(obj, key))
const validVersion = (s) =>
  typeof s === 'string' && /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(s)
const validHash = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
const bounded = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max
const reserved = (s) => /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s)
class Failure extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}
function check(ok, code = 'untrusted') {
  if (!ok) throw new Failure(code)
}
function failure(e, fallback = 'storage') {
  return e instanceof Failure ? e : new Failure(fallback)
}
function options(files, publicKey) {
  check(files && Object.getPrototypeOf(files) === Object.prototype, 'invalid')
  const ids = Object.keys(files).sort()
  const unique = (keys) => new Set(keys.map((k) => k.toLowerCase())).size === keys.length
  check(ids.length > 0 && ids.length <= 64 && unique(ids), 'invalid')
  const names = {}
  for (const id of ids) {
    check(
      /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(id) && !(id in Object.prototype) && !reserved(id),
      'invalid',
    )
    const list = files[id]
    check(
      Array.isArray(list) &&
        list.length <= 128 &&
        [...list].every(
          (name) =>
            typeof name === 'string' &&
            /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,90}\.(?:css|js)$/.test(name) &&
            !reserved(name),
        ) &&
        unique(list),
      'invalid',
    )
    names[id] = [...list].sort()
  }
  const key = publicKey?.type === 'public' ? publicKey : createPublicKey(publicKey)
  check(key.asymmetricKeyType === 'ed25519', 'invalid')
  return { key, names, ids }
}

function absolute(path) {
  check(typeof path === 'string' && isAbsolute(path) && !/^[\\/]{2}|\0/.test(path), 'invalid')
  return resolve(path)
}
function directory(path, create = false) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) {
    if (!create) return false
    check(dirname(path) !== path, 'storage')
    directory(dirname(path), true)
    mkdirSync(path, { mode: 0o700 })
    return directory(path)
  }
  check(
    info.isDirectory() && !info.isSymbolicLink() && !relative(path, realpathSync(path)),
    'storage',
  )
  return true
}
function regular(path) {
  const info = lstatSync(path, { bigint: true, throwIfNoEntry: false })
  if (info)
    check(info.isFile() && info.nlink === 1n && !relative(path, realpathSync(path)), 'storage')
  return info
}
// Bound local reads too, including a source or cache changed during a read.
function read(path, cap) {
  const info = regular(path)
  if (!info) return null
  check(info.size <= BigInt(cap))
  const fd = openSync(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  try {
    const now = fstatSync(fd, { bigint: true })
    check(
      now.isFile() &&
        now.nlink === 1n &&
        now.ino === info.ino &&
        now.dev === info.dev &&
        now.size === info.size,
      'storage',
    )
    const data = Buffer.alloc(Number(now.size) + 1)
    let n = 0
    while (n < data.length) {
      const count = readSync(fd, data, n, data.length - n)
      if (!count) break
      n += count
    }
    check(n === Number(now.size))
    return data.subarray(0, n)
  } finally {
    closeSync(fd)
  }
}
function replace(root, name, data) {
  const tmp = join(root, randomUUID() + '.tmp')
  const fd = openSync(tmp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, data)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    check(directory(root), 'storage')
    const path = join(root, name)
    regular(path)
    renameSync(tmp, path)
  } catch (e) {
    try {
      if (directory(root)) unlinkSync(tmp)
    } catch {}
    throw e
  }
}
// Only the short compare-and-commit step takes the cross-process lock.
function commit(root, fn) {
  directory(root, true)
  const lock = join(root, '.write.lock')
  let fd
  try {
    fd = openSync(lock, 'wx', 0o600)
  } catch (e) {
    throw failure(e, e.code === 'EEXIST' ? 'conflict' : 'storage')
  }
  try {
    return fn()
  } finally {
    closeSync(fd)
    if (directory(root)) unlinkSync(lock)
  }
}

function seal(payload, privateKey) {
  const signature = sign(null, bytes(payload), privateKey).toString('base64')
  return bytes({ payload, signature })
}
function inspect(raw, key, format) {
  try {
    const envelope = JSON.parse(raw.toString('utf8'))
    check(exact(envelope, ['payload', 'signature']) && bytes(envelope).equals(raw))
    const { payload, signature } = envelope
    check(payload?.format === format && typeof signature === 'string' && signature.length === 88)
    const sig = Buffer.from(signature, 'base64')
    check(
      sig.length === 64 &&
        sig.toString('base64') === signature &&
        verify(null, bytes(payload), key, sig),
    )
    return payload
  } catch {
    throw new Failure('untrusted')
  }
}
function catalog(raw, { key, ids }) {
  const doc = inspect(raw, key, 'xiyu.catalog.1')
  check(exact(doc, ['format', 'items']) && exact(doc.items, ids))
  for (const row of Object.values(doc.items)) {
    check(
      exact(row, ['version', 'size', 'sha256']) &&
        validVersion(row.version) &&
        bounded(row.size, packageLimit) &&
        row.size > 0 &&
        validHash(row.sha256),
    )
  }
  return doc.items
}
function unpack(raw, id, { key, names }) {
  check(raw.length <= packageLimit)
  const newline = raw.indexOf(10)
  check(newline > 0 && newline <= headerLimit)
  const doc = inspect(raw.subarray(0, newline), key, 'xiyu.component.1')
  const compressed = raw.subarray(newline + 1)
  check(
    exact(doc, ['format', 'id', 'version', 'files', 'sha256']) &&
      doc.id === id &&
      validVersion(doc.version) &&
      exact(doc.files, names[id]) &&
      doc.sha256 === hash(compressed),
  )
  let length = 0
  for (const meta of Object.values(doc.files)) {
    check(
      exact(meta, ['size', 'sha256']) &&
        validHash(meta.sha256) &&
        bounded(meta.size, contentLimit - length),
    )
    length += meta.size
  }
  let data
  try {
    data = brotliDecompressSync(compressed, { maxOutputLength: Math.max(1, length) })
  } catch {
    throw new Failure('untrusted')
  }
  check(data.length === length)
  const assets = new Map()
  let start = 0
  for (const name of names[id]) {
    const meta = doc.files[name]
    const file = data.subarray(start, start + meta.size)
    check(hash(file) === meta.sha256)
    assets.set(name, file)
    start += meta.size
  }
  return {
    version: doc.version,
    size: raw.length,
    sha256: hash(raw),
    assets,
    cacheBytes: data.byteLength,
  }
}
const summary = (items) =>
  Object.fromEntries(
    Object.entries(items).map(([id, { version, size }]) => [id, { version, size }]),
  )

// Release-time publisher. Neither the signing key nor its path is serialized.
// Publish catalog.json last so readers cannot discover incomplete releases.
export async function buildCatalog({ dir, publicKey, privateKey, files, web, version }) {
  const config = options(files, publicKey)
  dir = absolute(dir)
  web = absolute(web)
  check(directory(web) && directory(dir, true) && !readdirSync(dir).length, 'invalid')
  check(validVersion(version) || exact(version, config.ids), 'invalid')
  // Validate the entire release before touching the destination. If a file
  // or per-component version is missing, the same empty directory is reusable.
  const items = {},
    artifacts = new Map()
  for (const id of config.ids) {
    const v = typeof version === 'string' ? version : version[id]
    check(validVersion(v), 'invalid')
    const entries = {},
      chunks = []
    let size = 0
    for (const name of config.names[id]) {
      const file = read(join(web, name), contentLimit - size)
      check(file, 'invalid')
      size += file.length
      entries[name] = { size: file.length, sha256: hash(file) }
      chunks.push(file)
    }
    const body = brotliCompressSync(Buffer.concat(chunks), {
      params: { [z.BROTLI_PARAM_QUALITY]: 6 },
    })
    const doc = { format: 'xiyu.component.1', id, version: v, files: entries, sha256: hash(body) }
    const raw = Buffer.concat([seal(doc, privateKey), Buffer.from('\n'), body])
    const { version: checkedVersion, size: checkedSize, sha256 } = unpack(raw, id, config)
    items[id] = { version: checkedVersion, size: checkedSize, sha256 }
    artifacts.set(packageName(id), raw)
  }
  const index = seal({ format: 'xiyu.catalog.1', items }, privateKey)
  check(index.length <= headerLimit)
  catalog(index, config)
  artifacts.set(catalogName, index)
  for (const [name, data] of artifacts) replace(dir, name, data)
  return summary(items)
}

function reader(source, root) {
  check(typeof source === 'string', 'invalid')
  if (isAbsolute(source)) {
    const path = absolute(source)
    check(relative(path, root) !== '', 'invalid')
    return async (name, cap) => {
      try {
        check(directory(path), 'unavailable')
        const data = read(join(path, name), cap)
        check(data, 'unavailable')
        return data
      } catch (e) {
        throw failure(e, 'unavailable')
      }
    }
  }
  check(
    /^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/[a-zA-Z0-9._~-]+)*\/?$/.test(source) &&
      !source.split('/').some((part) => part === '.' || part === '..'),
    'invalid',
  )
  const base = new URL(source.endsWith('/') ? source : source + '/')
  check(base.protocol === 'https:' || /^http:\/\/127\.0\.0\.1:\d+(?:\/|$)/.test(source), 'invalid')
  return async (name, cap) => {
    const controller = new AbortController()
    try {
      const response = await fetch(new URL(name, base), {
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Accept-Encoding': 'identity' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      })
      check(response.status === 200 && response.body, 'unavailable')
      check(
        !response.headers.has('content-encoding') &&
          bounded(Number(response.headers.get('content-length')), cap),
      )
      let size = 0
      const parts = []
      for await (const chunk of response.body) {
        size += chunk.length
        check(size <= cap)
        parts.push(chunk)
      }
      return Buffer.concat(parts, size)
    } catch (e) {
      throw failure(e, 'unavailable')
    } finally {
      controller.abort()
    }
  }
}

function compare(a, b) {
  const x = a.split('.'),
    y = b.split('.')
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}
function forward(next, prior) {
  if (!prior) return
  const delta = compare(next.version, prior.version)
  check(delta > 0 || (delta === 0 && next.sha256 === prior.sha256 && next.size === prior.size))
}

export function createComponentStore({ root, source, publicKey, files }) {
  root = absolute(root)
  const config = options(files, publicKey)
  const download = reader(source, root)
  // Installation metadata remains resident. Expanded files are shared across
  // screens, evicted in access order and dropped after the last request.
  const decoded = new Map()
  const byteLimit = 512 * 1024
  let retained = 0,
    expiry
  function evict(id) {
    const slot = decoded.get(id)
    if (slot) retained -= slot.cacheBytes
    decoded.delete(id)
    if (!decoded.size) clearTimeout(expiry)
  }
  function retain(id, slot) {
    if (slot.cacheBytes > byteLimit) return
    evict(id)
    while (retained + slot.cacheBytes > byteLimit) evict(decoded.keys().next().value)
    decoded.set(id, slot)
    retained += slot.cacheBytes
    clearTimeout(expiry)
    expiry = setTimeout(() => {
      decoded.clear()
      retained = 0
    }, 30000).unref()
  }
  let installed = {},
    available = {},
    revision,
    error
  function state() {
    return {
      revision,
      installed: summary(installed),
      available: summary(available),
      ...(error && { error }),
    }
  }
  // Revalidate disk contents at boot and before comparing against a caller's
  // revision. Keep only the metadata after successful validation.
  function scan() {
    const next = {}
    let index = {},
      alert
    if (directory(root)) {
      const load = (fn) => {
        try {
          fn()
        } catch (e) {
          alert = failure(e).code
        }
      }
      load(() => {
        const raw = read(join(root, catalogName), headerLimit)
        if (raw) index = catalog(raw, config)
      })
      for (const id of config.ids)
        load(() => {
          const raw = read(join(root, packageName(id)), packageLimit)
          if (!raw) return
          const prev = installed[id]
          const item = prev?.sha256 === hash(raw) ? prev : unpack(raw, id, config)
          if (index[id]?.version === item.version) forward(index[id], item)
          next[id] = { version: item.version, size: item.size, sha256: item.sha256 }
        })
    }
    for (const [id, slot] of decoded) if (slot.sha256 !== next[id]?.sha256) evict(id)
    installed = next
    available = index
    error = alert
    revision = hash(bytes([index, config.ids.map((id) => next[id]?.sha256)]))
    return state()
  }
  scan()
  async function status(refresh = false) {
    check(typeof refresh === 'boolean', 'invalid')
    try {
      if (!refresh) return scan()
      const raw = await download(catalogName, headerLimit)
      const index = catalog(raw, config)
      return commit(root, () => {
        scan()
        // The cached signed catalog is retained after removal. A release ID
        // names one immutable artifact, even when nothing is installed.
        for (const id of config.ids) {
          forward(index[id], available[id])
          forward(index[id], installed[id])
        }
        replace(root, catalogName, raw)
        return scan()
      })
    } catch (e) {
      return { ...state(), error: failure(e).code }
    }
  }
  async function change(request) {
    check(exact(request, ['action', 'id', 'revision']), 'invalid')
    const { id, action, revision: expected } = request
    check(
      config.ids.includes(id) &&
        ['install', 'update', 'remove'].includes(action) &&
        validHash(expected),
      'invalid',
    )
    try {
      scan()
      check(revision === expected, 'conflict')
      const current = installed[id],
        target = available[id]
      check(action === 'install' ? !current : current, 'conflict')
      let raw
      if (action !== 'remove') {
        check(target, 'unavailable')
        if (current) check(compare(target.version, current.version) > 0, 'conflict')
        raw = await download(packageName(id), target.size)
        check(raw.length === target.size && hash(raw) === target.sha256)
        const item = unpack(raw, id, config)
        check(item.version === target.version)
      }
      return commit(root, () => {
        scan()
        check(revision === expected, 'conflict')
        if (action === 'remove') unlinkSync(join(root, packageName(id)))
        else replace(root, packageName(id), raw)
        return scan()
      })
    } catch (e) {
      throw failure(e)
    }
  }
  function asset(id, name) {
    if (!config.ids.includes(id) || !config.names[id].includes(name)) return null
    const meta = installed[id]
    if (!meta) return null
    let slot = decoded.get(id)
    if (!slot) {
      // Never serve a file changed since the trusted scan, even if it is
      // another valid release. Reload only that component on a cache miss.
      try {
        const raw = read(join(root, packageName(id)), packageLimit)
        if (!raw || raw.length !== meta.size || hash(raw) !== meta.sha256) return null
        slot = unpack(raw, id, config)
      } catch {
        return null
      }
    }
    retain(id, slot)
    const item = slot.assets.get(name)
    return item ? Buffer.from(item) : null
  }
  const version = (id) => (config.ids.includes(id) ? (installed[id]?.version ?? null) : null)
  // All decoded assets in one installed slot are views of one byte buffer.
  // Count it once per slot, irrespective of the number of active screens.
  // These are cached asset bytes only, not JavaScript heap or process memory.
  const footprint = () =>
    Object.fromEntries(Object.keys(installed).map((id) => [id, decoded.get(id)?.cacheBytes ?? 0]))
  const installedSummary = () => summary(installed)
  return { status, change, asset, version, footprint, installedSummary }
}
