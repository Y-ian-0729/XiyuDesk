// A dedicated local channel. No WebView gets this address, the local keys or a
// DSH login. A connection handles one bounded message and is never retried.
import { createServer, createConnection } from 'node:net'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { lstat, readFile, mkdir, rename, unlink, writeFile, realpath } from 'node:fs/promises'
import { fields, problem, safeCode, stateOf, uuid, validCommand } from './protocol.js'

import { advertised, compatible, protocol } from './compatibility.js'

const secret = () => randomBytes(32).toString('hex')
const home = () => join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'XiyuDesk')
const descriptor = (dir) => join(dir, 'dsh-bridge-v1.json')
const send = (socket, value) => socket.write(JSON.stringify(value) + '\n')
function frames(socket, maxBytes, onFrame) {
  let length = 0,
    buffer = []
  socket.on('data', (chunk) => {
    length += chunk.length
    if (length > maxBytes) return socket.destroy()
    buffer.push(chunk)
    if (!chunk.includes(10)) return
    const bytes = Buffer.concat(buffer)
    buffer = []
    if (bytes.indexOf(10) !== length - 1) return socket.destroy()
    length = 0
    try {
      onFrame(JSON.parse(bytes.toString('utf8')))
    } catch {
      socket.destroy()
    }
  })
}

export function hostRoot() {
  const base = process.env.DSH_HOME?.trim() ? process.env.DSH_HOME : join(homedir(), '.dsh')
  return resolve(/^~(?:[\\/]|$)/.test(base) ? join(homedir(), base.slice(2)) : base, 'sessions')
}

async function readEndpoint(dir, root, cooperative = false) {
  const path = descriptor(dir)
  const file = cooperative ? lstatSync(path) : await lstat(path)
  if (
    !file.isFile() ||
    file.nlink !== 1 ||
    file.size > 8192 ||
    relative(path, cooperative ? realpathSync.native(path) : await realpath(path)) !== ''
  )
    throw problem('OFFLINE')
  if (process.platform !== 'win32' && (file.uid !== process.getuid() || (file.mode & 0o077) !== 0))
    throw problem('OFFLINE')
  const data = JSON.parse(cooperative ? readFileSync(path, 'utf8') : await readFile(path, 'utf8'))
  if (
    !uuid(data?.instance) ||
    !Number.isInteger(data.port) ||
    data.port < 1 ||
    data.port > 65535 ||
    ![data.greeting, data.key].every((v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)) ||
    typeof data.root !== 'string'
  )
    throw problem('OFFLINE')
  if (relative(data.root, resolve(root)) !== '') throw problem('MISMATCH')
  if (data.protocol !== undefined && data.protocol !== protocol) throw problem('INCOMPATIBLE')
  return data
}
const validSession = (id) =>
  typeof id === 'string' && id.length > 0 && id.length <= 256 && !/[\0-\x1f\x7f]/.test(id)
async function dispatch(api, request, key) {
  if (request?.key !== key) throw problem('DENIED')
  if (request.sessionId !== null && !validSession(request.sessionId)) throw problem('INVALID')
  const info = advertised(api)
  if (fields(request, ['key', 'sessionId', 'read'])) {
    if (!info.features.catalog) throw problem('UNSUPPORTED')
    if (request.read === 'catalog' && request.sessionId === null)
      return { items: await api.list(), info }
    if (request.read === 'history' && request.sessionId)
      return { log: await api.history(request.sessionId), info }
    throw problem('INVALID')
  }
  if (fields(request, ['key', 'sessionId'])) {
    const state =
      request.sessionId === null ? { ready: true } : stateOf(await api.inspect(request.sessionId))
    if (!info.features.approval && state.approvals) state.approvals = []
    const waiting = info.features.approval ? (api.waiting?.() ?? []) : []
    return { ...state, info, waiting: waiting.filter(validSession).slice(0, 256) }
  }
  if (!request.sessionId) throw problem('INVALID')
  if (!fields(request, ['key', 'sessionId', 'command']) || !validCommand(request.command))
    throw problem('INVALID')
  if (!info.features[request.command.kind]) throw problem('UNSUPPORTED')
  const response = await api.perform(request.sessionId, request.command)
  if (response?.accepted !== true) throw problem('UNKNOWN')
  return { accepted: true }
}

export async function startChannel(api, { directory = home(), root = hostRoot() } = {}) {
  const instance = randomUUID(),
    key = secret(),
    greeting = secret()
  const sockets = new Set()
  let closing = false
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.setTimeout(18000, () => socket.destroy())
    let received = false
    send(socket, { greeting })
    frames(socket, 32768, (message) => {
      if (received || closing) return socket.destroy()
      received = true
      dispatch(api, message, key).then(
        (result) => socket.end(JSON.stringify({ result }) + '\n'),
        (e) => socket.end(JSON.stringify({ code: safeCode(e) }) + '\n'),
      )
    })
  })
  server.maxConnections = 16
  const temporary = join(directory, '.bridge-' + instance + '.tmp')
  const close = async () => {
    if (closing) return
    closing = true
    for (const socket of sockets) socket.destroy()
    if (server.listening) server.close()
    try {
      if ((await readEndpoint(directory, root)).instance === instance)
        await unlink(descriptor(directory))
    } catch {}
  }
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    if (relative(directory, await realpath(directory)) !== '') throw problem('DENIED')
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const info = {
      instance,
      protocol,
      root: resolve(root),
      port: server.address().port,
      greeting,
      key,
    }
    await writeFile(temporary, JSON.stringify(info), { flag: 'wx', mode: 0o600 })
    await rename(temporary, descriptor(directory))
    return { close }
  } catch (e) {
    await close()
    await unlink(temporary).catch(() => {})
    throw e
  }
}

export function localBridge({ root = hostRoot(), directory = home(), cooperative = false } = {}) {
  async function call(sessionId, command, instance, read) {
    const meta = await readEndpoint(directory, root, cooperative).catch((e) => {
      throw problem(safeCode(e, 'OFFLINE'))
    })
    if (read && meta.protocol === undefined) throw problem('UNSUPPORTED')
    if (instance && instance !== meta.instance) throw problem('STALE')
    return new Promise((resolve, reject) => {
      let sent = false
      const socket = createConnection(meta.port, '127.0.0.1')
      const timer = setTimeout(
        () => socket.destroy(),
        command ? 15000 : read === 'history' ? 10000 : 3500,
      )
      socket.on('error', () => socket.destroy())
      socket.once('close', () => {
        clearTimeout(timer)
        reject(problem(command && sent ? 'UNKNOWN' : 'OFFLINE'))
      })
      frames(socket, (read === 'history' ? 10 : 1) * 1024 * 1024, (message) => {
        if (!sent) {
          // Stale descriptor or reused port: never disclose a key, message or session ID.
          if (message?.greeting !== meta.greeting) return socket.destroy()
          sent = true
          send(socket, { key: meta.key, sessionId, command: command ?? undefined, read })
          return
        }
        socket.destroy()
        if (message?.code) return reject(problem(safeCode(message)))
        const result = message?.result
        if (command) {
          if (result?.accepted !== true) return reject(problem('UNKNOWN'))
          return resolve({ accepted: true })
        }
        if (meta.protocol !== undefined && result?.info === undefined)
          return reject(problem('INCOMPATIBLE'))
        const info = compatible(result?.info)
        if (!info) return reject(problem('INCOMPATIBLE'))
        if (read === 'catalog') {
          if (!info.features.catalog || !Array.isArray(result?.items) || result.items.length > 512)
            return reject(problem('UNSUPPORTED'))
          return resolve({ instance: meta.instance, info, items: result.items })
        }
        if (read === 'history') {
          if (
            result?.log?.header?.id !== sessionId ||
            !Array.isArray(result.log.events) ||
            result.log.events.length > 20000
          )
            return reject(problem('UNSUPPORTED'))
          return resolve(result.log)
        }
        if (sessionId === null && result?.ready !== true) return reject(problem('OFFLINE'))
        const waiting = Array.isArray(result?.waiting)
          ? result.waiting.filter(validSession).slice(0, 256)
          : []
        resolve({
          instance: meta.instance,
          info,
          waiting,
          state: sessionId === null ? null : stateOf(result),
        })
      })
    })
  }
  return {
    catalog: () => call(null, null, undefined, 'catalog'),
    history: (id, instance) => call(id, null, instance, 'history'),
    inspect: (id) => call(id),
    perform: (id, command, instance) => call(id, command, instance),
  }
}
