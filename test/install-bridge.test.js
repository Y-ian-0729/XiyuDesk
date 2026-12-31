import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { installBridge } from '../server/install-bridge.js'

const name = 'dsh-plugin-xiyudesk-bridge'
const version = '0.6.0'
const json = (path) => JSON.parse(readFileSync(path))
const save = (path, data) => writeFileSync(path, JSON.stringify(data))

function makePackage(path, release = version) {
  const files = [
    'index.js',
    'channel.js',
    'protocol.js',
    'controller.js',
    'LICENSE',
    'cordis.patch.yml',
  ]
  const manifest = {
    name,
    version: release,
    main: './index.js',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }
  if (release !== '0.5.0') {
    files.push('catalog.js', 'public-events.js', 'compatibility.js')
    manifest.files = files
  }
  mkdirSync(path, { recursive: true })
  for (const file of files) writeFileSync(join(path, file), file + ' ' + release)
  save(join(path, 'package.json'), manifest)
}

// Everything including the previous release and the fake CLI lives below a
// temporary directory. The mock CLI is the only writer to the fake profile.
function fixture(t, legacy = false, plugin = name) {
  const name = plugin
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
    LOCALAPPDATA: join(root, 'Local Data & 本地'),
    DSH_HOME: '~/DSH',
    NODE_OPTIONS: '--require unknown.js',
    DEEPSEEK_API_KEY: 'do-not-forward',
    XIYU_DESKTOP_TOKEN: 'do-not-forward',
  }
  const plugins = join(env.LOCALAPPDATA, 'XiyuDesk', 'plugins')
  const bundles = ['@deepseek-ai/dsh-desktop-host', 'other-plugin']
  const dependencies = { 'other-plugin': '1.0.0' }
  if (legacy) {
    makePackage(target, '0.5.0')
    bundles.push(name)
    dependencies[name] = 'file:removed-old-source'
  }
  mkdirSync(profile, { recursive: true })
  mkdirSync(join(dir, 'resources'), { recursive: true })
  writeFileSync(join(dir, 'DeepSeek Harness.exe'), '')
  writeFileSync(join(dir, 'resources', 'app.asar'), '')
  save(manifest, { dependencies, dsh: { profile: { bundles } } })
  writeFileSync(join(profile, 'cordis.patch.yml'), '# 用户设置\r\n[]\r\n')
  writeFileSync(join(profile, 'pnpm-lock.yaml'), 'old lock\n')
  writeFileSync(join(profile, 'pnpm-workspace.yaml'), 'nodeLinker: hoisted\n')
  makePackage(bridge)

  const drive = (_cmd, args) => {
    const data = json(manifest)
    if (args[5] === 'remove') {
      delete data.dependencies[name]
      data.dsh.profile.bundles = data.dsh.profile.bundles.filter((item) => item !== name)
      rmSync(target, { recursive: true, force: true })
    } else {
      const file = args[6].slice(name.length + 1)
      assert.equal(existsSync(target), false)
      cpSync(file.slice(5), target, { recursive: true })
      data.dependencies[name] = file
      data.dsh.profile.bundles.push(name)
    }
    save(manifest, data)
    writeFileSync(join(profile, 'pnpm-lock.yaml'), 'new lock\n')
    return { status: 0 }
  }
  const cli = t.mock.method(childProcess, 'spawnSync', drive)
  return { env, home, dir, plugins, target, bridge, manifest, profile, cli, drive }
}

test('KMP is an independent plugin with a separate rollback and nested UI bundle', (t) => {
  const plugin = 'dsh-plugin-xiyu-kmp-link'
  const f = fixture(t, false, plugin)
  const { bridge } = f
  const pkg = json(join(bridge, 'package.json'))
  pkg.name = plugin
  pkg.main = './host.js'
  pkg.files = [
    'host.js',
    'protocol.js',
    'dist/client.js',
    'README.md',
    'LICENSE',
    'cordis.patch.yml',
  ]
  mkdirSync(join(bridge, 'dist'))
  for (const file of pkg.files) writeFileSync(join(bridge, file), 'fixture')
  save(join(bridge, 'package.json'), pkg)
  const before = json(f.manifest)
  const opts = { ...f, kmp: true }
  assert.ok(installBridge(opts).backup.includes('kmp-link'))
  assert.ok(existsSync(join(f.target, 'dist', 'client.js')))
  assert.ok(!existsSync(join(f.target, 'controller.js')))
  assert.deepEqual(json(f.manifest).dsh.profile.bundles, [...before.dsh.profile.bundles, plugin])
  assert.ok(!installBridge(opts).backup)
  installBridge({ ...opts, rollback: true })
  assert.deepEqual(json(f.manifest), before)
  pkg.files.push('../outside')
  save(join(bridge, 'package.json'), pkg)
  assert.throws(() => installBridge(opts), /不完整/)
})

test('offline CLI uses a stable copy and backs up the profile before changing it', (t) => {
  const f = fixture(t)
  const staged = join(f.plugins, version, name)
  const originals = readdirSync(f.profile).map((file) => [
    file,
    readFileSync(join(f.profile, file)),
  ])
  writeFileSync(join(f.bridge, '.env'), 'not part of plugin')
  const { backup } = installBridge(f)
  assert.ok(backup.startsWith(join(f.plugins, 'backups')))
  for (const [file, data] of originals) assert.deepEqual(readFileSync(join(backup, file)), data)
  assert.equal(existsSync(join(staged, '.env')), false)
  const [cmd, args, opts] = f.cli.mock.calls[0].arguments
  assert.equal(cmd, join(f.dir, 'DeepSeek Harness.exe'))
  assert.deepEqual(args, [
    '--expose-internals',
    join(f.dir, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),
    'plugin',
    '--profile',
    'desktop',
    'add',
    name + '@file:' + staged.replaceAll('\\', '/'),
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
  assert.equal(installBridge(f).backup, undefined)
  unlinkSync(join(f.bridge, 'index.js'))
  installBridge({ ...f, rollback: true })
  assert.deepEqual(f.cli.mock.calls[1].arguments[1], [
    ...args.slice(0, 5),
    'remove',
    name,
    '--config.offline=true',
    '--config.ignore-scripts=true',
  ])
  assert.equal(existsSync(f.target), false)
  installBridge({ ...f, remove: true })
  assert.equal(f.cli.mock.callCount(), 2)
  installBridge({ ...f, rollback: true })
  assert.equal(json(join(f.target, 'package.json')).version, version)
})

test('legacy upgrade and rollback work after moving the old source and preserve user changes', (t) => {
  const f = fixture(t, true)
  const { backup } = installBridge(f)
  assert.deepEqual(
    f.cli.mock.calls.map((call) => call.arguments[1][5]),
    ['remove', 'add'],
  )
  assert.equal(json(join(backup, 'package.json')).dependencies[name], 'file:removed-old-source')
  assert.equal(json(join(f.target, 'package.json')).version, version)
  const updated = json(f.manifest)
  updated.dsh.profile.bundles.unshift('added-after-install')
  updated.dependencies['added-after-install'] = '3.0.0'
  save(f.manifest, updated)
  const patch = join(f.profile, 'cordis.patch.yml')
  writeFileSync(patch, 'new user settings')
  installBridge({ ...f, rollback: true })
  const restored = json(f.manifest)
  assert.equal(json(join(f.target, 'package.json')).version, '0.5.0')
  assert.deepEqual(restored.dsh.profile.bundles, updated.dsh.profile.bundles)
  assert.equal(restored.dependencies['added-after-install'], '3.0.0')
  assert.equal(readFileSync(patch, 'utf8'), 'new user settings')
  assert.equal(readFileSync(join(backup, 'cordis.patch.yml'), 'utf8'), '# 用户设置\r\n[]\r\n')
})

test('same-version rebuild never overwrites the old release and rollback checks content', (t) => {
  const f = fixture(t)
  installBridge(f)
  const original = join(f.plugins, version, name, 'catalog.js')
  const data = readFileSync(original)
  writeFileSync(join(f.bridge, 'catalog.js'), 'rebuilt')
  installBridge(f)
  assert.deepEqual(readFileSync(original), data)
  assert.equal(readFileSync(join(f.target, 'catalog.js'), 'utf8'), 'rebuilt')
  assert.equal(installBridge(f).backup, undefined)
  writeFileSync(original, 'tampered')
  assert.throws(() => installBridge({ ...f, rollback: true }), /旧版插件已更改/)
  writeFileSync(original, data)
  installBridge({ ...f, rollback: true })
  assert.deepEqual(readFileSync(join(f.target, 'catalog.js')), data)
  writeFileSync(join(f.target, 'controller.js'), 'external update')
  assert.throws(() => installBridge({ ...f, rollback: true }), /未覆盖当前版本/)
})

test('failed CLI after removal retains the original rollback target and private diagnostics', (t) => {
  const f = fixture(t, true)
  f.cli.mock.mockImplementationOnce(() => ({ status: 1, stderr: 'private' }), 1)
  assert.throws(
    () => installBridge(f),
    (error) => {
      assert.match(error.message, /命令失败/)
      assert.match(error.message, /配置备份目录/)
      assert.match(error.message, /--rollback/)
      assert.ok(!error.message.includes('private'))
      return true
    },
  )
  assert.equal(existsSync(f.target), false)
  installBridge({ ...f, rollback: true })
  assert.equal(json(join(f.target, 'package.json')).version, '0.5.0')
})

test('rollback cleans an interrupted registration but protects a subsequently changed source', (t) => {
  const f = fixture(t, true)
  f.cli.mock.mockImplementationOnce((_cmd, args) => {
    const data = json(f.manifest)
    data.dependencies[name] = args[6].slice(name.length + 1)
    save(f.manifest, data)
    return { status: 1 }
  }, 1)
  assert.throws(() => installBridge(f), /命令失败/)
  installBridge({ ...f, rollback: true })
  assert.equal(json(join(f.target, 'package.json')).version, '0.5.0')
  const external = json(f.manifest)
  external.dependencies[name] = 'file:external-source'
  save(f.manifest, external)
  assert.throws(() => installBridge({ ...f, rollback: true }), /未覆盖当前版本/)
  assert.equal(json(f.manifest).dependencies[name], 'file:external-source')
})

test('other plugins, unrelated settings and user edits cannot silently disappear', (t) => {
  const f = fixture(t, true)
  const original = readFileSync(f.manifest)
  f.cli.mock.mockImplementationOnce((...args) => {
    f.drive(...args)
    const changed = json(f.manifest)
    changed.dsh.profile.bundles.shift()
    delete changed.dependencies['other-plugin']
    save(f.manifest, changed)
    return { status: 0 }
  })
  assert.throws(
    () => installBridge(f),
    (error) => {
      assert.match(error.message, /其他插件或配置/)
      const path = error.message.match(/配置备份目录 (.+)/)[1]
      assert.deepEqual(readFileSync(join(path, 'package.json')), original)
      return true
    },
  )
  assert.equal(f.cli.mock.callCount(), 1)
  assert.equal(json(f.manifest).dependencies['other-plugin'], undefined)
})

test('invalid paths, incomplete package, missing profile and missing backups fail before CLI', (t) => {
  const f = fixture(t)
  assert.throws(() => installBridge({ env: { ...f.env, XIYU_DSH_DIR: '.' } }), /XIYU_DSH_DIR/)
  assert.throws(() => installBridge({ ...f, rollback: true }), /没有可回滚/)
  const manifest = join(f.bridge, 'package.json')
  const original = json(manifest)
  save(manifest, { ...original, files: ['../outside.js'] })
  assert.throws(() => installBridge(f), /完整解压/)
  save(manifest, original)
  unlinkSync(join(f.bridge, 'compatibility.js'))
  assert.throws(() => installBridge(f), /完整解压/)
  unlinkSync(f.manifest)
  assert.throws(() => installBridge(f), /打开一次/)
  assert.equal(f.cli.mock.callCount(), 0)
})

test('CLI success still requires the new files and active Cordis registration', (t) => {
  const f = fixture(t)
  f.cli.mock.mockImplementationOnce((...args) => {
    f.drive(...args)
    writeFileSync(join(f.target, 'public-events.js'), 'stale')
    return { status: 0 }
  })
  assert.throws(() => installBridge(f), /源文件不符/)
  const registered = json(f.manifest)
  registered.dsh.profile.bundles.pop()
  save(f.manifest, registered)
  assert.throws(() => installBridge(f), /已禁用/)
})
