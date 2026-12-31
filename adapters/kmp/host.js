import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  contract,
  ensure,
  exact,
  maxBytes,
  namespace,
  packageId,
  uuid,
  validateDesk,
  validatePeer,
} from './protocol.js'

export const inject = ['typert']
const peerName = 'kmp.peer.json'
const deskName = 'kmp.desk.json'
const recoveryName = (scope) => 'kmp.recovery-' + scope + '.json'
const asText = (object) => {
  const json = JSON.stringify(object)
  ensure(Buffer.byteLength(json) <= maxBytes)
  return json
}
const matches = (actual, expected) =>
  actual?.scope === expected.scope && actual?.rev === expected.rev

export function createLinkService({ root }) {
  // Serialize all RPCs for one host including disconnect and recovery.
  let queue = Promise.resolve()
  const handle = (fn) => (input) => {
    const work = queue.then(async () => {
      ensure(typeof input === 'string' && Buffer.byteLength(input) <= maxBytes)
      const reply = await fn(JSON.parse(input))
      return JSON.stringify(reply)
    })
    queue = work.catch(() => {})
    return work
  }
  const files = new Map()
  async function read(name) {
    const path = join(root, name)
    try {
      const directory = await lstat(root)
      ensure(directory.isDirectory() && !directory.isSymbolicLink())
      const meta = await lstat(path, { bigint: true })
      ensure(meta.isFile() && meta.nlink === 1n && meta.size <= maxBytes)
      const key = [meta.ino, meta.size, meta.mtimeNs, meta.ctimeNs].join('/')
      if (files.get(name)?.key === key) return files.get(name).value
      const handle = await open(path, 'r')
      try {
        const info = await handle.stat({ bigint: true })
        ensure(info.isFile() && info.nlink === 1n && info.ino === meta.ino && info.size <= maxBytes)
        const data = await handle.readFile()
        ensure(data.length <= maxBytes)
        const decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data))
        const value = name === deskName ? validateDesk(decoded) : validatePeer(decoded)
        if (name === deskName || name === peerName) files.set(name, { key, value })
        return value
      } finally {
        await handle.close()
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      files.delete(name)
      return null
    }
  }
  async function put(name, data) {
    const json = asText(data)
    await mkdir(root, { recursive: true, mode: 0o700 })
    const directory = await lstat(root)
    ensure(directory.isDirectory() && !directory.isSymbolicLink())
    const path = join(root, name)
    const scratch = path + '.' + randomUUID() + '.tmp'
    const handle = await open(scratch, 'wx', 0o600)
    try {
      try {
        await handle.writeFile(json, 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(scratch, path)
      files.delete(name)
    } finally {
      await unlink(scratch).catch(() => {})
    }
  }
  function stamp(request) {
    exact(request, ['scope', 'rev'])
    ensure(uuid(request.scope) && uuid(request.rev))
    return request
  }
  async function poll(peer) {
    if (peer.blocked) return { desk: null }
    const desk = await read(deskName)
    if (!desk || desk.scope !== peer.scope || desk.base !== peer.rev || desk.op === peer.ack)
      return { desk: null }
    // Save the previous full deck before returning a command to the browser.
    // No side effects when looking at an old command or a different workspace.
    if (!isDeepStrictEqual(peer.cards, desk.cards)) {
      const backup = await read(recoveryName(peer.scope))
      if (!matches(backup, peer)) await put(recoveryName(peer.scope), peer)
    }
    return { desk }
  }
  return {
    sync: handle(async (request) => {
      const peer = validatePeer(request)
      const existing = await read(peerName)
      // No-op commands may advance ack while leaving the content revision intact.
      if (matches(existing, peer)) ensure(isDeepStrictEqual({ ...existing, ack: peer.ack }, peer))
      if (!isDeepStrictEqual(existing, peer)) await put(peerName, peer)
      return poll(peer)
    }),
    check: handle(async (request) => {
      const expected = stamp(request)
      const current = await read(peerName)
      if (!current) return { desk: null, missing: true }
      if (!matches(current, expected)) return { desk: null, changed: true }
      return poll(current)
    }),
    close: handle(async (request) => {
      const expected = stamp(request)
      if (!matches(await read(peerName), expected)) return { closed: false }
      await unlink(join(root, peerName))
      files.delete(peerName)
      return { closed: true }
    }),
    restore: handle(async (request) => {
      const expected = stamp(request)
      const current = await read(peerName)
      ensure(matches(current, expected) && !current.blocked)
      const backup = await read(recoveryName(expected.scope))
      if (!backup) return { cards: null }
      ensure(backup.scope === current.scope && !backup.blocked)
      // Do not consume the recovery point if the browser races with a local edit.
      await put('kmp.before-restore-' + current.scope + '.json', current)
      return { cards: backup.cards }
    }),
  }
}

export function apply(ctx) {
  if (!process.env.LOCALAPPDATA) throw Error('汐屿卡片需要 Windows LOCALAPPDATA')
  const service = createLinkService({
    root: join(process.env.LOCALAPPDATA, 'XiyuDesk', 'links-v1'),
  })
  const endpoint = Object.freeze({ service, serviceKey: namespace, namespace })
  Object.assign(service, { typertRemote: endpoint, typertGateway: endpoint })
  ctx.provide(namespace, service)
  ctx.typert.register({
    package: packageId,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: contract.descriptors,
  })
}
