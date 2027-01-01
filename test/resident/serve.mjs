// This fresh process and every child below it are measured, including cold startup.
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const run = JSON.parse(process.env.XIYU_PROBE)
const { base, folder, probe, source, publicKey } = run
assert.equal(process.env.LOCALAPPDATA, folder)
if (run.launcher) {
  assert.equal(process.cwd(), folder)
  const dotnet = join(run.runtime, 'runtime', 'dotnet')
  process.env.DOTNET_ROOT = process.env.DOTNET_ROOT_X64 = dotnet
}
const load = (name) => import(pathToFileURL(join(base, name + '.js')))
const { componentFiles: files } = await load('server/component-files')
const { createComponentStore } = await load('server/component-store')
const root = join(folder, 'XiyuDesk', 'components-v1')
const componentStore = createComponentStore({ root, source, publicKey, files })
const { nativeOverview } = await load('web/examples')
const home = nativeOverview(componentStore.installedSummary())
const expected = run.all ? Object.keys(files) : run.resources ? ['resources'] : []
assert.deepEqual(home.components.toSorted(), expected.toSorted())
const { createWorkbench } = await load('server/http')
const desktopToken = randomBytes(32).toString('hex')
const server = createWorkbench({
  componentStore,
  desktopToken,
  market: true,
  personal: true,
  studio: true,
  displays: true,
  crossScreen: true,
  packs: 'native',
}).listen(0, '127.0.0.1')
// No DSH resolver, session token, live API, sync root or links service. A
// regression trying to request this data from the page must fail the test.
let requestedSessions = false
server.on('request', (req) => {
  if (/^\/api\/(?:sessions|live|mirror|links)\b/.test(req.url)) requestedSessions = true
})
try {
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const child = spawn(probe, [url], {
    windowsHide: true,
    stdio: 'inherit',
    timeout: 120000 + run.seconds * 4000,
    env: {
      ...process.env,
      XIYU_PROBE_TOKEN: desktopToken,
      XIYU_NATIVE_HOME: JSON.stringify(home),
      XIYU_COMPONENT_ROOT: root,
    },
  })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0, 'Workbench interaction failure')
  assert.equal(requestedSessions, false, 'Unexpected request for session data')
} finally {
  await server.shutdown()
}
