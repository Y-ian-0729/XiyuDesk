// This fresh process and every child below it are measured, including cold startup.
import { once } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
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
const sampleToken = randomBytes(32).toString('hex')
// A private synthetic bridge for the optional history load test. There is no
// default resolver, host IPC or access to a real session directory.
const instance = randomUUID()
const bridge = {
  async catalog() {
    return { instance, items: [{ id: 'probe', stamp: '1', modified: 5000 }] }
  },
  async history() {
    const block = [
      ['turn/start', {}],
      [
        'user/message',
        { source: { kind: 'user' }, content: [{ type: 'text', text: '检查示例项目' }] },
      ],
      ['tool/call', { callId: '1', name: '示例', arguments: { count: 2 } }],
      ['tool/result', { message: { toolCallId: '1', content: [{ type: 'text', text: '完成' }] } }],
      [
        'assistant/message',
        {
          message: { content: [{ type: 'text', text: '示例项目核对完成。' }] },
          usage: { inputTokens: 100, outputTokens: 20 },
        },
      ],
      ['turn/end', { reason: { kind: 'completed' } }],
    ].map(([type, data]) => ({ time: Date.now(), type, data, surfaceOp: 'append' }))
    const events = Array.from(
      { length: run.turns * block.length },
      (_, i) => block[i % block.length],
    )
    return { header: { id: 'probe', model: 'Isolated' }, events, partial: false }
  },
}
const server = createWorkbench({
  sync: run.turns ? { token: sampleToken, root: join(folder, 'empty-sessions'), bridge } : null,
  sampleToken,
  componentStore,
  desktopToken,
  market: true,
  personal: true,
  studio: true,
  displays: true,
  crossScreen: true,
  packs: 'native',
}).listen(0, '127.0.0.1')
// Never allow actions. Without an explicit history fixture, reject even reads.
let requestedSessions = false
server.on('request', (req) => {
  if (run.turns && ['/api/sessions/sync', '/api/sessions/end'].includes(req.url)) return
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
      XIYU_COMPONENT_TICKET: server.nativeComponentKey,
      XIYU_PROBE_SESSION: sampleToken,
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
