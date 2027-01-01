// Opt-in test for Windows releases. Run with a trusted unpacked build.
// Only monitor methods are bridged. No DSH connector, sessions or user profile.
import { spawn } from 'node:child_process'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'

if (process.platform !== 'win32' || !process.argv[2])
  throw Error('Usage on Windows: node test/monitor-webview/check.mjs <release folder> [--stress]')
const base = resolve(process.argv[2])
const folder = mkdtempSync(join(tmpdir(), 'xiyu-webview-test-'))
const load = (name) => import(pathToFileURL(join(base, 'server', name + '.js')))
let server
try {
  process.env.LOCALAPPDATA = folder
  delete process.env.XIYU_COMPONENT_URL
  const { storeFor, releaseStore } = await load('component-host')
  const config = releaseStore('desktop')
  assert(config.root.startsWith(folder))
  assert.equal(
    resolve(config.source),
    resolve(base, '../XiyuDesk-Market'),
    'Expected a sibling offline catalog',
  )
  const store = storeFor(config)
  const state = await store.status(true)
  await store.change({ id: 'resources', action: 'install', revision: state.revision })
  const { createWorkbench } = await load('http')
  const ticket = randomBytes(32).toString('hex')
  server = createWorkbench({ componentStore: store, desktopToken: ticket, packs: 'native' }).listen(
    0,
    '127.0.0.1',
  )
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const probe = join(
    import.meta.dirname,
    'bin/Release/net10.0-windows10.0.17763.0/MonitorProbe.exe',
  )
  const args = [url, folder, ...(process.argv.includes('--stress') ? ['--stress'] : [])]
  const p = spawn(probe, args, {
    env: { ...process.env, XIYU_PROBE_TOKEN: ticket },
    windowsHide: true,
    timeout: 180000,
    stdio: 'inherit',
  })
  const [code] = await once(p, 'exit')
  assert.equal(code, 0, 'WebView2 monitor probe failed')
} finally {
  await server?.shutdown()
  await new Promise((r) => setTimeout(r, 1200))
  rmSync(folder, { force: true, recursive: true, maxRetries: 8, retryDelay: 300 })
}
