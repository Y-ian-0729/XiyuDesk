// This fresh process and every child below it are measured, including cold startup.
import { syntheticTurn } from './fixture.mjs'
import { once } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const run = JSON.parse(process.env.XIYU_PROBE)
const { base, folder, source, publicKey } = run
assert.equal(process.env.LOCALAPPDATA, folder)
const load = (name) => import(pathToFileURL(join(base, name + '.js')))
const { componentFiles: files } = await load('server/component-files')
const { storeFor } = await load('server/component-host')
const root = join(folder, 'XiyuDesk', 'components-v1')
const helper = process.argv.includes('--native-service')
const componentStore = storeFor({ root, source, publicKey, files }, helper)
if (process.argv.includes('--native-catalog')) {
  const { nativeOverview } = await load('web/examples')
  const home = nativeOverview(componentStore.installedSummary())
  const expected = run.all ? Object.keys(files) : run.resources ? ['resources'] : []
  assert.deepEqual(home.components.toSorted(), expected.toSorted())
  process.stdout.write(JSON.stringify({ home: JSON.stringify(home), root }) + '\n')
} else {
  assert(process.argv.includes('--native-service'))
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
      const block = syntheticTurn()
      const events = Array.from(
        { length: run.turns * block.length },
        (_, i) => block[i % block.length],
      )
      return { header: { id: 'probe', model: 'Isolated' }, events, partial: false }
    },
  }
  const server = createWorkbench({
    sync: run.turns ? { token: sampleToken, root: join(folder, 'empty-sessions'), bridge } : null,
    nativeOnly: true,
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

  server.on('request', (req) => {
    if (run.turns && ['/api/sessions/sync', '/api/sessions/end'].includes(req.url)) return
    if (/^\/api\/(?:sessions|live|mirror|links)\b/.test(req.url))
      writeFileSync(join(folder, 'failed'), 'unexpected session request')
  })
  try {
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + server.address().port + '/'
    process.stdout.write(
      JSON.stringify({ url, sync: sampleToken, market: server.nativeComponentKey }) + '\n',
    )
    const closed = once(process.stdin, 'end')
    process.stdin.resume()
    await closed
  } finally {
    await server.shutdown()
  }
}
