import childProcess from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const sessionPlugin = 'dsh-plugin-xiyudesk-bridge'
const cardPlugin = 'dsh-plugin-xiyu-kmp-link'
const cardFiles = [
  'package.json',
  'host.js',
  'protocol.js',
  'dist/client.js',
  'cordis.patch.yml',
  'LICENSE',
  'README.md',
]
const legacyFiles = [
  'package.json',
  'LICENSE',
  'cordis.patch.yml',
  'index.js',
  'controller.js',
  'channel.js',
  'protocol.js',
]
const profileFiles = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'cordis.patch.yml']
const executable = 'DeepSeek Harness.exe'
const options = { shell: false, windowsHide: true, encoding: 'utf8' }
const writeNew = (path, data) => writeFileSync(path, data, { flag: 'wx', mode: 0o600 })

function desktopHome(env) {
  const user = env.USERPROFILE || homedir()
  const home = env.DSH_HOME?.trim() ? env.DSH_HOME : join(user, '.dsh')
  return resolve(/^~(?:[\\/]|$)/.test(home) ? join(user, home.slice(2)) : home)
}

function cliEnvironment(env, home) {
  const selected = { DSH_HOME: home, ELECTRON_RUN_AS_NODE: '1', NO_COLOR: '1' }
  for (const key of [
    'SystemRoot',
    'WINDIR',
    'ComSpec',
    'SystemDrive',
    'PATHEXT',
    'USERPROFILE',
    'HOME',
    'LOCALAPPDATA',
    'APPDATA',
    'TEMP',
    'TMP',
    'TMPDIR',
    'PNPM_HOME',
  ]) {
    if (env[key]) selected[key] = env[key]
  }
  selected.PATH = env.SystemRoot ? join(env.SystemRoot, 'System32') : ''
  return selected
}

function directory(parent, child) {
  const path = join(parent, child)
  mkdirSync(path, { recursive: true, mode: 0o700 })
  if (!lstatSync(path).isDirectory()) throw new Error('本机插件目录无效，请勿使用目录链接。')
  return path
}

// Isolated pnpm profiles link node_modules/<package> into their own virtual store.
// Only accept the exact package directory inside this profile, never a linked source.
function installedPackage(profile, packageName) {
  const modules = join(profile, 'node_modules')
  const target = join(modules, packageName)
  if (!lstatSync(modules).isDirectory()) throw new Error('DSH 插件目录无效。')
  if (!lstatSync(target).isSymbolicLink()) return readPackage(target, packageName)
  const store = join(modules, '.pnpm')
  const dir = realpathSync(target)
  const segments = relative(realpathSync(modules), dir).split(/[\\/]/)
  if (
    !lstatSync(store).isDirectory() ||
    segments.length !== 4 ||
    segments[0] !== '.pnpm' ||
    !segments[1].startsWith(packageName + '@') ||
    segments[2] !== 'node_modules' ||
    segments[3] !== packageName
  )
    throw new Error('DSH 插件链接指向未知位置。')
  return readPackage(dir, packageName)
}

function readPackage(dir, packageName) {
  const kmp = packageName === cardPlugin
  const required = kmp ? cardFiles : legacyFiles
  try {
    if (!lstatSync(dir).isDirectory()) throw new Error()
    if (kmp && !lstatSync(join(dir, 'dist')).isDirectory()) throw new Error()
    const read = (name) => {
      const path = join(dir, name)
      if (!lstatSync(path).isFile()) throw new Error()
      return readFileSync(path)
    }
    const manifest = read('package.json')
    const pkg = JSON.parse(manifest)
    if (
      pkg.name !== packageName ||
      typeof pkg.version !== 'string' ||
      !/^\d+\.\d+\.\d+$/.test(pkg.version) ||
      pkg.main !== (kmp ? './host.js' : './index.js') ||
      pkg.dsh?.bundle?.patch !== './cordis.patch.yml' ||
      (!Array.isArray(pkg.files) && pkg.version !== '0.5.0')
    )
      throw new Error()

    const names = [...new Set([...required, ...(pkg.files ?? [])])].sort()
    const files = new Map()
    const hash = createHash('sha256')
    for (const name of names) {
      if (
        typeof name !== 'string' ||
        (!required.includes(name) && (kmp || !/^[a-z][a-z0-9-]*\.js$/.test(name)))
      ) {
        throw new Error()
      }
      const data = name === 'package.json' ? manifest : read(name)
      files.set(name, data)
      hash.update(name + ':' + data.length + ':').update(data)
    }
    return { packageName, version: pkg.version, hash: hash.digest('hex'), files }
  } catch {
    throw new Error(
      (kmp ? '汐屿卡片' : '汐屿会话') + '插件不完整或格式错误，请检查插件文件并完整解压。',
    )
  }
}

// Never overwrite a published package. A rebuilt release with the same version
// gets its own directory so earlier backups can still be used for rollback.
function publish(root, pkg) {
  const { packageName } = pkg
  for (const id of [pkg.version, pkg.version + '-' + pkg.hash.slice(0, 16)]) {
    const parent = directory(root, id)
    const path = join(parent, packageName)
    if (!existsSync(path)) {
      const temp = mkdtempSync(join(parent, '.stage-'))
      if (packageName === cardPlugin) directory(temp, 'dist')
      for (const [file, data] of pkg.files) writeNew(join(temp, file), data)
      renameSync(temp, path)
    }
    if (readPackage(path, packageName).hash === pkg.hash) return { id, hash: pkg.hash }
  }
  throw new Error('已保存的插件与本次内容不一致，为保护旧版本已停止安装。')
}

function snapshot(profile, packageName) {
  try {
    const files = {}
    for (const name of profileFiles) {
      const path = join(profile, name)
      if (!existsSync(path)) continue
      if (!lstatSync(path).isFile()) throw new Error()
      files[name] = readFileSync(path)
    }
    const others = JSON.parse(files['package.json'])
    const settings = others.dsh.profile
    const active = settings.bundles.filter((name) => name === packageName).length
    settings.bundles = settings.bundles.filter((name) => name !== packageName)
    others.dependencies ??= {}
    const dependency = others.dependencies[packageName]
    if (dependency !== undefined && typeof dependency !== 'string') throw new Error()
    delete others.dependencies[packageName]
    return { files, others, dependency, active }
  } catch {
    throw new Error(
      '无法读取 DSH 桌面配置。请先打开一次 DeepSeek Harness 桌面版，再从托盘完全退出。',
    )
  }
}

function checkOthers(before, after) {
  if (
    !isDeepStrictEqual(before.others, after.others) ||
    !isDeepStrictEqual(before.files['cordis.patch.yml'], after.files['cordis.patch.yml']) ||
    !isDeepStrictEqual(before.files['pnpm-workspace.yaml'], after.files['pnpm-workspace.yaml'])
  ) {
    throw new Error('其他插件或配置有变动，请对照备份检查并按需合并。回滚只处理汐屿插件。')
  }
}

function historyDirectory(root, profile) {
  const path = realpathSync(profile)
  const key = createHash('sha256').update(process.platform === 'win32' ? path.toLowerCase() : path)
  return directory(directory(root, 'backups'), key.digest('hex').slice(0, 16))
}

function latest(history) {
  return readdirSync(history)
    .filter(
      (id) => /^\d{13}-[a-z0-9]{6}$/i.test(id) && existsSync(join(history, id, 'restore.json')),
    )
    .sort()
    .at(-1)
}

// A rollback always uses the CLI and the saved plugin, never a wholesale rewrite
// of the profile. These byte-for-byte copies are for manual inspection/recovery.
function saveBackup(history, before, previous, next) {
  const timestamp = Math.max(Date.now(), Number(latest(history)?.slice(0, 13) ?? 0) + 1)
  const backup = mkdtempSync(join(history, timestamp + '-'))
  for (const [name, data] of Object.entries(before.files)) writeNew(join(backup, name), data)
  writeNew(join(backup, 'restore.json'), JSON.stringify({ previous, next }))
  return backup
}

function rollbackTarget(root, history, current, profile, state, packageName) {
  const id = latest(history)
  if (!id) throw new Error('当前 DSH 配置没有可回滚的汐屿插件备份。')
  const backup = join(history, id)
  const { previous, next } = JSON.parse(readFileSync(join(backup, 'restore.json'), 'utf8'))
  const interrupted = !existsSync(join(backup, 'complete'))
  // A failed add may have written only the dependency, before extraction or
  // activation. Never remove a different version or an external registration.
  const matches = next
    ? pointsTo(profile, state, join(root, next.id, packageName)) &&
      (state.active || interrupted) &&
      (current ? current.hash === next.hash : interrupted)
    : !state.dependency
  const unchanged =
    current?.hash === previous?.hash &&
    state.dependency ===
      JSON.parse(readFileSync(join(backup, 'package.json'))).dependencies?.[packageName]
  if (!matches && !(interrupted && (!state.dependency || unchanged))) {
    throw new Error('本机插件已在上次操作后更改，未覆盖当前版本。请检查备份目录 ' + backup)
  }
  if (previous === null) return null
  try {
    if (
      /^\d+\.\d+\.\d+(-[a-f0-9]{16})?$/.test(previous.id) &&
      lstatSync(join(root, previous.id)).isDirectory() &&
      readPackage(join(root, previous.id, packageName), packageName).hash === previous.hash
    )
      return previous
  } catch {}
  throw new Error('备份中的旧版插件已更改，未执行回滚。请检查备份目录 ' + backup)
}

// Desktop's own CLI owns the profile lock, pnpm and the Cordis bundle list.
function runCli(dir, env, home, packageName, path) {
  const cli = join(
    dir,
    'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js',
  )
  const action = path
    ? [
        'add',
        packageName + '@file:' + path.replaceAll('\\', '/'),
        '--config.package-import-method=copy',
      ]
    : ['remove', packageName]
  const args = [
    '--expose-internals',
    cli,
    'plugin',
    '--profile',
    'desktop',
    ...action,
    '--config.offline=true',
    '--config.ignore-scripts=true',
  ]
  const result = childProcess.spawnSync(join(dir, executable), args, {
    ...options,
    env: cliEnvironment(env, home),
    cwd: dir,
    timeout: 180_000,
  })
  if (result.status !== 0) {
    throw new Error(
      'DSH 插件管理命令失败。请确认已退出桌面版，并检查 desktop 配置下的 .plugin-manager/logs。',
    )
  }
}

function pointsTo(profile, state, path) {
  return (
    state.dependency?.startsWith('file:') &&
    relative(path, resolve(profile, state.dependency.slice(5))) === ''
  )
}

export function installBridge({
  remove = false,
  rollback = false,
  env = process.env,
  kmp = false,
  bridge = fileURLToPath(new URL(kmp ? '../adapters/kmp' : '../bridge', import.meta.url)),
} = {}) {
  const packageName = kmp ? cardPlugin : sessionPlugin
  const dir = env.XIYU_DSH_DIR || join(env.LOCALAPPDATA || '', 'Programs', 'DeepSeek Harness')
  if (
    !isAbsolute(dir) ||
    !existsSync(join(dir, executable)) ||
    !existsSync(join(dir, 'resources', 'app.asar'))
  ) {
    throw new Error(
      '未找到 DeepSeek Harness 桌面版。自定义安装位置请用 XIYU_DSH_DIR 指向安装目录。',
    )
  }
  const home = desktopHome(env)
  const profile = join(home, 'profiles', 'desktop')
  const before = snapshot(profile, packageName)
  if (remove && !before.dependency && !before.active) return {}
  if (!isAbsolute(env.LOCALAPPDATA || ''))
    throw new Error('无法定位本机应用数据目录 LOCALAPPDATA。')
  if (before.active !== (before.dependency ? 1 : 0) && !(rollback && before.active === 0)) {
    throw new Error('汐屿插件已禁用或注册异常。请先在 DSH 检查插件设置。')
  }
  const plugins = directory(directory(env.LOCALAPPDATA, 'XiyuDesk'), 'plugins')
  const root = kmp ? directory(plugins, 'kmp-link') : plugins
  const history = historyDirectory(root, profile)
  const target = join(profile, 'node_modules', packageName)
  const previous =
    before.dependency && !(rollback && !existsSync(target))
      ? publish(root, installedPackage(profile, packageName))
      : null
  const next = rollback
    ? rollbackTarget(root, history, previous, profile, before, packageName)
    : remove
      ? null
      : publish(root, readPackage(bridge, packageName))
  const path = next && join(root, next.id, packageName)
  if (!next && !before.dependency) return {}
  if (next && previous?.hash === next.hash && before.active && pointsTo(profile, before, path))
    return {}

  const backup = saveBackup(history, before, previous, next)
  try {
    if (!isDeepStrictEqual(before.files, snapshot(profile, packageName).files)) {
      throw new Error('DSH 配置正在被其他程序修改，已停止操作。')
    }
    // pnpm 11 can report success for add over an existing file: dependency
    // while keeping the previous version in the lockfile and node_modules.
    if (before.dependency) {
      runCli(dir, env, home, packageName)
      const after = snapshot(profile, packageName)
      checkOthers(before, after)
      if (after.dependency || after.active || existsSync(target)) {
        throw new Error('DSH 仍保留旧版汐屿插件，已停止操作。')
      }
    }
    if (next) {
      runCli(dir, env, home, packageName, path)
      const after = snapshot(profile, packageName)
      checkOthers(before, after)
      if (
        after.active !== 1 ||
        !pointsTo(profile, after, path) ||
        installedPackage(profile, packageName).hash !== next.hash
      ) {
        throw new Error('DSH 未正确启用插件，或已安装版本与源文件不符。')
      }
    }
    writeNew(join(backup, 'complete'), '')
    return { backup }
  } catch (error) {
    throw new Error(
      error.message +
        '\n配置备份目录 ' +
        backup +
        '\n请先检查备份。可运行 ' +
        (kmp ? 'install-kmp.cmd' : 'install-bridge.cmd') +
        ' --rollback 恢复上一次的插件状态。',
    )
  }
}

function main(args) {
  const kmp = args[0] === '--kmp'
  if (kmp) args = args.slice(1)
  if (args.length > 1 || (args.length === 1 && !['--remove', '--rollback'].includes(args[0]))) {
    throw new Error(
      '运行 ' +
        (kmp ? 'install-kmp.cmd' : 'install-bridge.cmd') +
        ' 安装或更新。加 --remove 卸载，加 --rollback 回滚。',
    )
  }
  const remove = args[0] === '--remove'
  const rollback = args[0] === '--rollback'
  if (process.platform !== 'win32') throw new Error('请在 Windows 上运行此安装程序。')
  const running = childProcess.spawnSync(
    join(process.env.SystemRoot, 'System32', 'tasklist.exe'),
    ['/FI', 'IMAGENAME eq ' + executable, '/FO', 'CSV', '/NH'],
    { ...options, timeout: 5000 },
  )
  if (running.status !== 0) throw new Error('无法检查 DSH 桌面版运行状态，请确认任务列表可用。')
  if (running.stdout?.toLowerCase().includes(executable.toLowerCase())) {
    throw new Error('请先从系统托盘完全退出 DeepSeek Harness，再重新运行。')
  }
  const action = rollback ? '回滚' : remove ? '卸载' : '安装或更新'
  console.log('正在' + action + (kmp ? '汐屿卡片插件…' : '汐屿会话插件…'))
  const { backup } = installBridge({ remove, rollback, kmp })
  if (backup) console.log('配置备份目录 ' + backup)
  if (rollback) console.log('已恢复先前的插件状态，请重新打开 DSH 桌面版。')
  else if (kmp)
    console.log(
      remove
        ? '汐屿卡片插件已卸载。'
        : '安装完成。重新打开 DSH，在侧栏点「汐屿卡片库」，选择工作区并连接。',
    )
  else
    console.log(
      remove
        ? '插件已卸载。重新打开 DSH 后，汐屿桌面仍可只读同步会话。'
        : '安装完成。请重新打开 DSH 桌面版，再打开汐屿桌面。继续会话会使用 DSH 的模型额度。',
    )
}

if (
  import.meta.main ??
  (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
