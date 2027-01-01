// Optional operator-run registry. Its HTTP surface only lists approved themes
// and queues submissions. Only local filesystem users can moderate that queue.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { validateTheme } from '../web/themes.js'

const themeBytes = 32 * 1024
const capacity = 100
const requestBytes = themeBytes + 256
const listBytes = requestBytes * capacity
const diskBytes = 2 * listBytes
const identifier = (id) => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)
const newId = () => randomUUID().replaceAll('-', '')
const exact = (value, fields) =>
  value &&
  Object.getPrototypeOf(value) === Object.prototype &&
  Object.keys(value).length === fields.length &&
  fields.every((k) => Object.hasOwn(value, k))
class Failure extends Error {
  constructor(status) {
    super('Community request failed')
    this.status = status
  }
}
function requireValue(valid, status = 503) {
  if (!valid) throw new Failure(status)
}
function safeTheme(value, status) {
  // Do not decode an untrusted wallpaper even if it is valid in private files.
  requireValue(value?.wallpaper === null, status)
  const theme = validateTheme(value)
  requireValue(theme && Buffer.byteLength(JSON.stringify(theme)) <= themeBytes, status)
  return theme
}
function decode(parts, size, status) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts, size)))
  } catch {
    throw new Failure(status)
  }
}
async function readBody(stream, limit, status) {
  let size = 0
  const parts = []
  for await (const chunk of stream) {
    size += chunk.length
    requireValue(size <= limit, status)
    parts.push(chunk)
  }
  return decode(parts, size, status)
}
function reply(res, status, result) {
  if (res.destroyed) return
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'",
  })
  res.end(JSON.stringify(result ?? {}))
}
function limitPerMinute(limit) {
  const times = []
  return () => {
    const now = performance.now()
    while (times.length && times[0] <= now - 60000) times.shift()
    requireValue(times.length < limit, 429)
    times.push(now)
  }
}
// Rates are per local process. No address, account, forwarded client IP or
// session cookie is required. Invalid requests also consume the outer limit.
function handler(path, authenticate, dispatch, { total, submissions, parallel }) {
  const count = limitPerMinute(total),
    post = limitPerMinute(submissions)
  let active = 0
  return async (req, res) => {
    try {
      requireValue(req.url === path, 404)
      requireValue(req.method === 'POST', 405)
      requireValue(req.headers.host === '127.0.0.1:' + req.socket.localPort, 403)
      authenticate(req.headers)
      count()
      requireValue(
        req.headers['content-type'] === 'application/json' && !req.headers['content-encoding'],
        415,
      )
      const size = Number(req.headers['content-length'])
      requireValue(
        Number.isInteger(size) &&
          size > 0 &&
          size <= requestBytes &&
          !req.headers['transfer-encoding'],
        413,
      )
      requireValue(active < parallel, 429)
      active++
      try {
        const data = await readBody(req, requestBytes, 400)
        let packet
        if (data?.action === 'list' && exact(data, ['action'])) packet = { action: 'list' }
        else {
          requireValue(data?.action === 'submit' && exact(data, ['action', 'theme']), 400)
          post()
          packet = { action: 'submit', theme: safeTheme(data.theme, 400) }
        }
        if (!res.destroyed) reply(res, 200, await dispatch(packet, res))
      } finally {
        active--
      }
    } catch (error) {
      req.resume()
      reply(res, error instanceof Failure ? error.status : 503)
    }
  }
}

export function communityProxy(url, token, traffic) {
  requireValue(typeof url === 'string' && /^https?:\/\//.test(url) && !/[?#\\@\s]/.test(url))
  const endpoint = new URL(url)
  if (endpoint.hostname === 'localhost') endpoint.hostname = '127.0.0.1'
  requireValue(
    !endpoint.username &&
      !endpoint.password &&
      (endpoint.protocol === 'https:' ||
        (endpoint.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(endpoint.hostname))),
  )
  requireValue(typeof token === 'string' && /^[a-f0-9]{64}$/.test(token))
  const authorize = (headers) =>
    requireValue(
      headers.origin === 'http://' + headers.host && headers['x-xiyu-community'] === token,
      403,
    )
  async function forward(packet, res) {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    res.once('close', cancel)
    try {
      // The URL and headers are operator controlled. Never relay request
      // headers, the local token, upstream cookies, redirects or error text.
      const payload = JSON.stringify(packet)
      const response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', 'X-Xiyu-Protocol': '1' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        body: payload,
      })
      if (response.status !== 200)
        throw new Failure([400, 409, 413, 429].includes(response.status) ? response.status : 502)
      requireValue(
        /^application\/json(?:;\s*charset=utf-8)?$/i.test(response.headers.get('content-type')),
        502,
      )
      const body = traffic?.body('market', endpoint, response.body, payload) ?? response.body
      if (packet.action === 'list') {
        const value = await readBody(body, listBytes, 502)
        requireValue(
          exact(value, ['themes']) &&
            Array.isArray(value.themes) &&
            value.themes.length <= capacity,
          502,
        )
        return { themes: value.themes.map((theme) => safeTheme(theme, 502)) }
      }
      const receipt = await readBody(body, 256, 502)
      requireValue(
        exact(receipt, ['submitted', 'id']) && receipt.submitted === true && identifier(receipt.id),
        502,
      )
      return { submitted: true, id: receipt.id }
    } catch (error) {
      if (error instanceof Failure) throw error
      throw new Failure(502)
    } finally {
      res.off('close', cancel)
      cancel()
    }
  }
  return handler('/api/community', authorize, forward, { total: 40, submissions: 4, parallel: 3 })
}

function validateCatalog(value) {
  requireValue(exact(value, ['version', 'pending', 'published']) && value.version === 1)
  const ids = new Set()
  const entries = (items) => {
    requireValue(Array.isArray(items) && items.length <= capacity)
    return items.map((entry) => {
      requireValue(exact(entry, ['id', 'theme']) && identifier(entry.id) && !ids.has(entry.id))
      ids.add(entry.id)
      return { id: entry.id, theme: safeTheme(entry.theme, 503) }
    })
  }
  return { version: 1, pending: entries(value.pending), published: entries(value.published) }
}
async function directory(path, create = false) {
  if (create) {
    try {
      await mkdir(path, { mode: 0o700 })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  const stat = await lstat(path)
  requireValue(
    stat.isDirectory() && !stat.isSymbolicLink() && relative(path, await realpath(path)) === '',
  )
}
async function regular(path) {
  try {
    const stat = await lstat(path, { bigint: true })
    requireValue(stat.isFile() && stat.nlink === 1n && stat.size <= diskBytes)
    return stat
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return null
  }
}
function registry(folder) {
  requireValue(typeof folder === 'string' && isAbsolute(folder) && !/^[/\\]{2}/.test(folder))
  const root = resolve(folder)
  requireValue(dirname(root) !== root)
  const file = join(root, 'catalog-v1.json'),
    lock = join(root, 'catalog.lock')
  const checkRoot = async () => {
    await directory(dirname(root))
    await directory(root, true)
  }
  async function read() {
    await checkRoot()
    const before = await regular(file)
    if (!before) return { version: 1, pending: [], published: [] }
    const source = await open(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    )
    try {
      const now = await source.stat({ bigint: true })
      requireValue(
        now.isFile() &&
          now.nlink === 1n &&
          now.size === before.size &&
          now.dev === before.dev &&
          now.ino === before.ino,
      )
      const stream = source.createReadStream({ autoClose: false, end: diskBytes })
      return validateCatalog(await readBody(stream, diskBytes, 503))
    } finally {
      await source.close()
    }
  }
  async function write(catalog) {
    const bytes = Buffer.from(JSON.stringify(catalog))
    requireValue(bytes.length <= diskBytes)
    const temp = join(root, newId() + '.tmp')
    const out = await open(temp, 'wx', 0o600)
    try {
      try {
        await out.writeFile(bytes)
        await out.sync()
      } finally {
        await out.close()
      }
      await directory(root)
      await regular(file)
      await rename(temp, file)
    } catch (error) {
      await unlink(temp).catch(() => {})
      throw error
    }
  }
  // Atomic snapshots let clients keep reading during local moderation. The
  // exclusive lock serializes edits from independent CLI and server processes.
  async function change(edit) {
    await checkRoot()
    let held
    for (let i = 0; !held; i++) {
      try {
        held = await open(lock, 'wx', 0o600)
      } catch (e) {
        if (e.code !== 'EEXIST' || i >= 30) throw e
        await wait(30)
      }
    }
    try {
      const catalog = await read()
      const result = edit(catalog)
      await write(catalog)
      return result
    } finally {
      await held.close()
      await directory(root)
      await unlink(lock)
    }
  }
  return { read, change }
}

export function createCommunity(folder) {
  const store = registry(folder)
  function authorize(headers) {
    // No browser API or CORS. The trusted reverse proxy must preserve Origin,
    // and use the backend loopback host name in its Host header.
    requireValue(
      headers['x-xiyu-protocol'] === '1' &&
        headers.origin === undefined &&
        headers['sec-fetch-site'] === undefined,
      403,
    )
  }
  async function dispatch(packet) {
    if (packet.action === 'list') {
      const { published } = await store.read()
      return { themes: published.map((entry) => entry.theme) }
    }
    return store.change(({ pending, published }) => {
      const { theme } = packet
      requireValue(
        ![...pending, ...published].some((entry) => isDeepStrictEqual(entry.theme, theme)),
        409,
      )
      requireValue(pending.length < capacity, 429)
      const id = newId()
      pending.unshift({ id, theme })
      return { submitted: true, id }
    })
  }
  const serve = handler('/', authorize, dispatch, { total: 120, submissions: 12, parallel: 8 })
  const app = createServer(
    {
      maxHeaderSize: 8192,
      headersTimeout: 7000,
      requestTimeout: 12000,
      connectionsCheckingInterval: 2000,
    },
    serve,
  )
  app.maxConnections = 32
  app.setTimeout(15000, (socket) => socket.destroy())
  return app
}

async function main(args) {
  const root = process.env.XIYU_COMMUNITY_DIR || join(homedir(), '.xiyudesk-community')
  const [command = 'serve', id] = args
  if (command === 'serve' && args.length <= 1) {
    const port = Number(process.env.XIYU_COMMUNITY_PORT || 47930)
    requireValue(Number.isInteger(port) && port > 0 && port <= 65535)
    const app = createCommunity(root)
    app.on('error', () => {
      console.error('社区服务启动失败，请检查端口与配置。')
      process.exitCode = 1
    })
    await registry(root).read()
    app.listen(port, '127.0.0.1', () =>
      console.log('社区服务已启动 http://127.0.0.1:' + port + '/'),
    )
    return
  }
  const store = registry(root)
  if (['pending', 'published'].includes(command) && args.length === 1) {
    const catalog = await store.read()
    console.log(
      JSON.stringify(
        catalog[command].map(({ id, theme }) => ({ id, name: theme.name, author: theme.author })),
        null,
        2,
      ),
    )
    return
  }
  requireValue(args.length === 2 && identifier(id))
  if (command === 'show') {
    const { pending, published } = await store.read()
    const entry = [...pending, ...published].find((item) => item.id === id)
    requireValue(entry, 404)
    console.log(JSON.stringify(entry, null, 2))
    return
  }
  requireValue(['approve', 'reject', 'remove'].includes(command))
  await store.change(({ pending, published }) => {
    const source = command === 'remove' ? published : pending
    const i = source.findIndex((entry) => entry.id === id)
    requireValue(i !== -1, 404)
    const [entry] = source.splice(i, 1)
    if (command === 'approve') {
      requireValue(published.length < capacity, 429)
      published.unshift(entry)
    }
  })
  console.log('已处理', command, id)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(
      error.status === 404
        ? '指定列表中没有此投稿。'
        : error.status === 429
          ? '发布列表已满，请先下架旧主题。'
          : '操作失败，请检查命令、数据目录、目录权限和审核锁。',
    )
    process.exitCode = 1
  })
}
