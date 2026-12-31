import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { installBridge } from '../server/install-bridge.js'

const name = 'dsh-plugin-xiyudesk-bridge'

// No real DSH profile or executable is used. Only the mock CLI changes this manifest.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'xiyu-install-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'user', 'DSH')
  const profile = join(home, 'profiles', 'desktop')
  const dir = join(root, 'DeepSeek Harness')
  const bridge = join(root, '汐屿 & 桌面', 'bridge')
  const target = join(profile, 'node_modules', name)
  const manifest = join(profile, 'package.json')
  const env = {
    XIYU_DSH_DIR: dir,
    USERPROFILE: join(root, 'user'),
    DSH_HOME: '~/DSH',
    NODE_OPTIONS: '--require unknown.js',
    DEEPSEEK_API_KEY: 'do-not-forward',
    XIYU_DESKTOP_TOKEN: 'do-not-forward',
  }
  const record = (installed = false, active = installed) => {
    const bundles = ['@deepseek-ai/dsh-desktop-host', 'other-plugin']
    if (active) bundles.push(name)
    const dependencies = { 'other-plugin': '1.0.0' }
    if (installed) dependencies[name] = 'file:bridge'
    writeFileSync(manifest, JSON.stringify({ dependencies, dsh: { profile: { bundles } } }))
  }
  mkdirSync(profile, { recursive: true })
  mkdirSync(join(dir, 'resources'), { recursive: true })
  writeFileSync(join(dir, 'DeepSeek Harness.exe'), '')
  writeFileSync(join(dir, 'resources', 'app.asar'), '')
  cpSync(new URL('../bridge', import.meta.url), bridge, { recursive: true })
  record()
  return { env, home, dir, target, bridge, manifest, record }
}

test('desktop plugin install and removal use only the official offline CLI and a local package', (t) => {
  const f = fixture(t)
  const original = readFileSync(f.manifest)
  const cli = t.mock.method(childProcess, 'spawnSync', (_cmd, args) => {
    assert.deepEqual(readFileSync(f.manifest), original)
    assert.equal(args[5], 'add')
    cpSync(f.bridge, f.target, { recursive: true })
    f.record(true)
    return { status: 0 }
  })
  installBridge(f)
  const [cmd, args, opts] = cli.mock.calls[0].arguments
  assert.equal(cmd, join(f.dir, 'DeepSeek Harness.exe'))
  assert.deepEqual(args, [
    '--expose-internals',
    join(f.dir, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),
    'plugin',
    '--profile',
    'desktop',
    'add',
    name + '@file:' + f.bridge.replaceAll('\\', '/'),
    '--config.package-import-method=copy',
    '--config.offline=true',
    '--config.ignore-scripts=true',
  ])
  assert.equal(opts.shell, false)
  assert.equal(opts.windowsHide, true)
  assert.equal(opts.env.DSH_HOME, f.home)
  assert.equal(opts.env.ELECTRON_RUN_AS_NODE, '1')
  assert.equal(opts.env.NODE_OPTIONS, undefined)
  assert.ok(!JSON.stringify(opts).includes('do-not-forward'))

  // A missing local plugin should not prevent uninstalling the installed copy.
  unlinkSync(join(f.bridge, 'index.js'))
  cli.mock.mockImplementation(() => {
    f.record()
    return { status: 0 }
  })
  installBridge({ ...f, remove: true })
  assert.deepEqual(cli.mock.calls[1].arguments[1], [
    ...args.slice(0, 5),
    'remove',
    name,
    '--config.offline=true',
    '--config.ignore-scripts=true',
  ])
  assert.deepEqual(readFileSync(f.manifest), original)
  installBridge({ ...f, remove: true })
  assert.equal(cli.mock.callCount(), 2)
})

test('missing profile, invalid runtime and incomplete bridge fail before any package operation', (t) => {
  const f = fixture(t)
  const cli = t.mock.method(childProcess, 'spawnSync', () => assert.fail('unexpected CLI call'))
  assert.throws(() => installBridge({ env: { ...f.env, XIYU_DSH_DIR: '.' } }), /XIYU_DSH_DIR/)
  unlinkSync(join(f.bridge, 'controller.js'))
  assert.throws(() => installBridge(f), /完整解压/)
  unlinkSync(f.manifest)
  assert.throws(() => installBridge(f), /打开一次/)
  assert.equal(cli.mock.callCount(), 0)
})

test('failed commands, disabled bundles and stale installed files never report success', (t) => {
  const f = fixture(t)
  const cli = t.mock.method(childProcess, 'spawnSync', () => ({ status: 1, stderr: 'private' }))
  assert.throws(
    () => installBridge(f),
    (e) => /命令失败/.test(e.message) && !e.message.includes('private'),
  )
  cli.mock.mockImplementation(() => ({ status: 0 }))
  cpSync(f.bridge, f.target, { recursive: true })
  f.record(true, false)
  assert.throws(() => installBridge(f), /--remove/)
  f.record(true)
  writeFileSync(join(f.target, 'index.js'), 'stale')
  assert.throws(() => installBridge(f), /--remove/)
  assert.throws(() => installBridge({ ...f, remove: true }), /仍保留/)
})
