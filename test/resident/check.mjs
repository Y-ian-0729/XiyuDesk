// Windows only. Catalogue setup is deliberately outside the measured tree.
import { syntheticTurn } from './fixture.mjs'
import { parseArgs } from 'node:util'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  constants,
  cpSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { generateKeyPairSync } from 'node:crypto'
import assert from 'node:assert/strict'

const { values } = parseArgs({
  options: {
    width: { type: 'string', default: '1440' },
    height: { type: 'string', default: '900' },
    seconds: { type: 'string', default: '10' },
    resources: { type: 'boolean' },
    activate: { type: 'boolean' },
    all: { type: 'boolean' },
    disk: { type: 'boolean' },
    board: { type: 'boolean' },
    turns: { type: 'string', default: '0' },
    hold: { type: 'string', default: '0' },
    probe: { type: 'string' },
    report: { type: 'string' },
    switch: { type: 'boolean' },
    cycles: { type: 'string', default: '0' },
    shot: { type: 'string' },
    release: { type: 'string' },
    runtime: { type: 'string' },
    enforce: { type: 'boolean' },
    'enforce-commit': { type: 'boolean' },
  },
})
function integer(value, min, max) {
  const n = Number(value)
  assert(
    Number.isInteger(n) && n >= min && n <= max,
    'Expected integer in [' + min + ', ' + max + ']',
  )
  return n
}
const width = integer(values.width, 640, 5120)
const height = integer(values.height, 420, 2880)
const seconds = integer(values.seconds, 3, 180)
const cycles = integer(values.cycles, 0, 60)
const turns = integer(values.turns, 0, 2000)
const hold = integer(values.hold, 0, 86400)
const report = values.report
  ? resolve(values.report)
  : hold > 3600
    ? resolve('artifacts', 'soak-' + Date.now())
    : null
assert(!hold || (turns && hold >= seconds), '--hold needs --turns and must be at least --seconds')
if (values.disk) assert(values.release, '--disk requires the packaged service')
if (turns) values.board = true
if (values.board) values.all = true
assert(!cycles || values.resources, '--cycles needs --resources')
assert(
  !values.activate || !(values.all || values.resources || values.switch || values.shot),
  '--activate requires a standalone home run on an isolated desktop',
)
assert(
  !values.all || !(values.resources || values.switch || (values.shot && !values.board)),
  '--all tests only the fully installed home',
)
const probe = values.probe
  ? resolve(values.probe)
  : join(import.meta.dirname, 'bin/Release/net10.0-windows10.0.17763.0/ResidentProbe.exe')
assert(
  process.platform === 'win32' && existsSync(probe),
  'Build on Windows with dotnet build test/resident/Resident.csproj -c Release',
)
if (values.shot)
  assert(
    !values.resources && !values.switch && /\.png$/i.test(values.shot) && !existsSync(values.shot),
    'Use a fresh PNG path and a separate home-only run',
  )
const base = values.release ? resolve(values.release) : resolve(import.meta.dirname, '../..')
assert(
  !(values.release && values.runtime),
  '--release already includes its own launcher and runtime',
)
const launcher = !!(values.release || values.runtime)
const runtime = values.runtime ? resolve(values.runtime) : base
const load = (name) => import(pathToFileURL(join(base, 'server', name + '.js')))
if (report) {
  mkdirSync(dirname(report), { recursive: true })
  mkdirSync(report)
  console.error('Resident report', report)
}
const folder = mkdtempSync(join(tmpdir(), 'xiyu-resident-'))
try {
  for (const name of Object.keys(process.env)) {
    if (/^(?:XIYU_|DSH_|DEEPSEEK_|WEBVIEW2_)/i.test(name)) delete process.env[name]
  }
  process.env.LOCALAPPDATA = folder
  process.env.XIYU_DSH_SESSIONS = join(folder, 'sessions')
  if (values.disk && turns) {
    const path = join(folder, 'sessions', '--probe--', 'probe')
    mkdirSync(path, { recursive: true })
    const header = {
      type: 'session',
      version: 4,
      id: 'probe',
      model: 'Isolated',
      delegationDepth: 0,
    }
    const turn = syntheticTurn()
      .map((x) => JSON.stringify(x) + '\n')
      .join('')
    writeFileSync(
      join(path, 'session.v4.jsonl'),
      JSON.stringify(header) + '\n' + turn.repeat(turns),
      { flag: 'wx' },
    )
  }
  if (launcher) {
    // The launcher starts the production WinForms host with only the startup
    // entry point replaced. Everything lives under the disposable fixture.
    const copy = (from, to) => copyFileSync(from, to, constants.COPYFILE_EXCL)
    mkdirSync(join(folder, 'runtime'))
    mkdirSync(join(folder, 'windows'))
    for (const file of ['XiyuDesk.exe', 'runtime/node.exe'])
      copy(join(runtime, file), join(folder, file))
    cpSync(join(runtime, 'runtime', 'dotnet'), join(folder, 'runtime', 'dotnet'), {
      recursive: true,
    })
    copy(probe, join(folder, 'windows', 'XiyuDesk.exe'))
    for (const name of [
      'ResidentProbe.dll',
      'ResidentProbe.deps.json',
      'ResidentProbe.runtimeconfig.json',
      'WinRT.Runtime.dll',
      'Microsoft.Windows.SDK.NET.dll',
    ])
      copy(join(dirname(probe), name), join(folder, 'windows', name))
  }
  const { componentFiles: files } = await load('component-files')
  const { buildCatalog, createComponentStore } = await load('component-store')
  let config
  if (values.release) {
    const { releaseStore } = await load('component-host')
    config = releaseStore('desktop')
    assert.equal(config.root, join(folder, 'XiyuDesk', 'components-v1'))
    assert(
      [resolve(base, '../XiyuDesk-Market'), join(base, 'XiyuDesk-Market')].includes(
        resolve(config.source),
      ),
      'Expected local offline catalogue',
    )
  } else {
    const source = join(folder, 'source')
    const keys = generateKeyPairSync('ed25519')
    await buildCatalog({ dir: source, version: '1.0.0', web: join(base, 'web'), files, ...keys })
    config = {
      root: join(folder, 'XiyuDesk', 'components-v1'),
      source,
      publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }),
      files,
    }
  }
  const store = createComponentStore(config)
  if (values.resources || values.all) {
    let state = await store.status(true)
    for (const id of values.all ? Object.keys(files) : ['resources'])
      state = await store.change({ action: 'install', id, revision: state.revision })
  }
  const run = {
    base,
    folder,
    probe,
    width,
    height,
    seconds,
    cycles,
    launcher,
    runtime,
    all: !!values.all,
    board: !!values.board,
    turns,
    hold,
    report,
    disk: !!values.disk,
    resources: !!values.resources,
    activate: !!values.activate,
    switch: !!values.switch,
    shot: !!values.shot,
    enforce: !!values.enforce || !!values['enforce-commit'],
    enforceCommit: !!values['enforce-commit'],
    source: config.source,
    publicKey: config.publicKey,
  }
  console.error(
    'Resident probe',
    JSON.stringify({
      width,
      height,
      seconds,
      cycles,
      resources: run.resources,
      activate: run.activate,
      all: run.all,
      board: run.board,
      turns,
      hold,
      disk: !!values.disk,
      switch: run.switch,
      shot: run.shot,
      release: !!values.release,
      launcher,
      enforce: run.enforce,
      enforceCommit: run.enforceCommit,
    }),
  )
  const observer = spawn(
    probe,
    [
      '--observe',
      process.execPath,
      values.disk ? join(base, 'server', 'start.js') : join(import.meta.dirname, 'serve.mjs'),
    ],
    {
      windowsHide: true,
      stdio: 'inherit',
      env: { ...process.env, XIYU_PROBE: JSON.stringify(run) },
    },
  )
  if (report) {
    const stop = () => {
      const marker = join(report, 'STOP')
      if (!existsSync(marker)) writeFileSync(marker, '', { flag: 'wx' })
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  }
  const [code] = await once(observer, 'exit')
  assert.equal(code, 0, 'Resident probe failed')
  if (values.shot) copyFileSync(join(folder, 'sample.png'), values.shot, constants.COPYFILE_EXCL)
} catch (error) {
  // A crashed observer or setup error must never look like a successful run.
  if (report && !existsSync(join(report, 'result.json'))) {
    const status = existsSync(join(report, 'STOP')) ? 'stopped' : 'failed'
    writeFileSync(
      join(report, 'result.json'),
      JSON.stringify({ status, utc: new Date().toISOString(), reason: 'setup-or-observer' }),
      { flag: 'wx' },
    )
  }
  throw error
} finally {
  // Allow the last pipe reader to finish after host shutdown.
  if (values.all || values.switch) await delay(1200)
  await rm(folder, { force: true, recursive: true, maxRetries: 10, retryDelay: 250 })
}
