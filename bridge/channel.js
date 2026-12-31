// A dedicated local channel. No WebView gets this address, the local keys or a
// DSH login. A connection handles one bounded message and is never retried.
import { createServer, createConnection } from 'node:net'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { lstat, readFile, mkdir, rename, unlink, writeFile, realpath } from 'node:fs/promises'
import { fields, problem, safeCode, stateOf, uuid, validCommand } from './protocol.js'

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

async function readEndpoint(dir, root) {
  const path = descriptor(dir)
  const file = await lstat(path)
  if (
    !file.isFile() ||
    file.nlink !== 1 ||
    file.size > 8192 ||
    relative(path, await realpath(path)) !== ''
  )
    throw problem('OFFLINE')
  if (process.platform !== 'win32' && (file.uid !== process.getuid() || (file.mode & 0o077) !== 0))
    throw problem('OFFLINE')
  const data = JSON.parse(await readFile(path, 'utf8'))
  if (
    !uuid(data?.instance) ||
    !Number.isInteger(data.port) ||
    data.port < 1 ||
    data.port > 65535 ||
    ![data.greeting, data.key].every((v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)) ||
    typeof data.root !== 'string' ||
    relative(data.root, resolve(root)) !== ''
  )
    throw problem('OFFLINE')
  return data
}
const validSession = (id) =>
  typeof id === 'string' && id.length > 0 && id.length <= 256 && !/[\0-\x1f\x7f]/.test(id)
async function dispatch(api, request, key) {
  if (request?.key !== key) throw problem('DENIED')
  if (request.sessionId !== null && !validSession(request.sessionId)) throw problem('INVALID')
  if (fields(request, ['key', 'sessionId'])) {
    const state =
      request.sessionId === null ? { ready: true } : stateOf(await api.inspect(request.sessionId))
    const waiting = api.waiting?.() ?? []
    return { ...state, waiting: waiting.filter(validSession).slice(0, 256) }
  }
  if (!request.sessionId) throw problem('INVALID')
  if (!fields(request, ['key', 'sessionId', 'command']) || !validCommand(request.command))
    throw problem('INVALID')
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
    const info = { instance, root: resolve(root), port: server.address().port, greeting, key }
    await writeFile(temporary, JSON.stringify(info), { flag: 'wx', mode: 0o600 })
    await rename(temporary, descriptor(directory))
    return { close }
  } catch (e) {
    await close()
    await unlink(temporary).catch(() => {})
    throw e
  }
}

export function localBridge({ root = hostRoot(), directory = home() } = {}) {
  async function call(sessionId, command, instance) {
    const meta = await readEndpoint(directory, root).catch(() => {
      throw problem('OFFLINE')
    })
    if (instance && instance !== meta.instance) throw problem('STALE')
    return new Promise((resolve, reject) => {
      let sent = false
      const socket = createConnection(meta.port, '127.0.0.1')
      const timer = setTimeout(() => socket.destroy(), command ? 15000 : 3500)
      socket.on('error', () => socket.destroy())
      socket.once('close', () => {
        clearTimeout(timer)
        reject(problem(command && sent ? 'UNKNOWN' : 'OFFLINE'))
      })
      frames(socket, 1024 * 1024, (message) => {
        if (!sent) {
          // Stale descriptor or reused port: never disclose a key, message or session ID.
          if (message?.greeting !== meta.greeting) return socket.destroy()
          sent = true
          send(socket, { key: meta.key, sessionId, command })
          return
        }
        socket.destroy()
        if (message?.code) return reject(problem(safeCode(message)))
        const result = message?.result
        if (command) {
          if (result?.accepted !== true) return reject(problem('UNKNOWN'))
          return resolve({ accepted: true })
        }
        if (sessionId === null && result?.ready !== true) return reject(problem('OFFLINE'))
        const waiting = Array.isArray(result?.waiting)
          ? result.waiting.filter(validSession).slice(0, 256)
          : []
        resolve({
          instance: meta.instance,
          waiting,
          state: sessionId === null ? null : stateOf(result),
        })
      })
    })
  }
  return { inspect: (id) => call(id), perform: (id, command, instance) => call(id, command, instance) }
}
