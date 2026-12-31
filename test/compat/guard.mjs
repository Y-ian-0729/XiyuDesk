// Loaded before the DSH CLI in the disposable profile. Node permissions
// restrict filesystem and process access. Only the synthetic model may be dialed.
import dns from 'node:dns'
import dgram from 'node:dgram'
import net from 'node:net'
import os from 'node:os'
import fs, { writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { dirname, parse, toNamespacedPath } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'

const { HOME, DEEPSEEK_BASE_URL: origin } = process.env
if (!process.permission || process.cwd() !== HOME) throw Error('Missing isolated runtime')
const deny = () => {
  writeFileSync('blocked', 'network')
  throw Error('Only the loopback model is allowed')
}
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const opts = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (opts?.host !== '127.0.0.1' || String(opts.port) !== new URL(origin).port || opts.path || opts.lookup)
    deny()
  return connect.apply(this, args)
}
const lookup = dns.lookup
for (const key of ['lookup', 'resolve', 'resolve4', 'resolve6', 'lookupService', 'reverse'])
  dns[key] = dns.promises[key] = deny
dns.lookup = (address, ...args) => address === '127.0.0.1' ? lookup(address, ...args) : deny()
dgram.createSocket = deny
const fetch = globalThis.fetch
globalThis.fetch = (url, ...args) =>
  new URL(url?.url ?? url).origin === origin ? fetch(url, ...args) : deny()
os.homedir = () => HOME
// Package discovery probes node_modules in every parent directory. Treat
// paths outside the read allowlist as absent, without touching them.
const exists = fs.existsSync
fs.existsSync = (path) => process.permission.has('fs.read', path) && exists(path)
// DSH walks from the drive root to validate existing parent directories.
// Their existence follows from creating the temp directory. Supply only
// isDirectory() for those exact ancestors, never grant access to their files.
const parents = new Set([parse(HOME).root])
for (let dir = dirname(HOME); dir !== dirname(dir); dir = dirname(dir)) parents.add(toNamespacedPath(dir))
const stat = fs.promises.stat
fs.promises.stat = async (path, options) =>
  parents.has(path) ? { isDirectory: () => true } : stat(path, options)
// Node 24 disables fsync in permission mode, including on allowed files.
// This disposable test checks live APIs only, not crash durability.
const handle = await open('guarded', 'w')
const prototype = Object.getPrototypeOf(handle)
const sync = prototype.sync
prototype.sync = async function () {
  try { await sync.call(this) }
  catch (error) {
    if (error.code !== 'ERR_ACCESS_DENIED' || !error.message.includes('fsync')) throw error
  }
}
await handle.close()
syncBuiltinESMExports()
writeFileSync('guarded', 'yes')
