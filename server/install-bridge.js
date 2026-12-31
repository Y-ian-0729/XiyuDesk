import childProcess from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageName = 'dsh-plugin-xiyudesk-bridge'
const source = fileURLToPath(new URL('../bridge', import.meta.url))
const files = [
  'package.json',
  'cordis.patch.yml',
  'index.js',
  'controller.js',
  'channel.js',
  'protocol.js',
]
const executable = 'DeepSeek Harness.exe'
const options = { shell: false, windowsHide: true, encoding: 'utf8' }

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

function registration(profile) {
  try {
    const manifest = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'))
    const bundles = manifest.dsh?.profile?.bundles
    if (Array.isArray(bundles)) {
      return {
        installed: Object.hasOwn(manifest.dependencies ?? {}, packageName),
        active: bundles.includes(packageName),
      }
    }
  } catch {}
  throw new Error('无法读取 DSH 桌面配置。请先打开一次 DeepSeek Harness 桌面版，再从托盘完全退出。')
}

function checkPackage(bridge) {
  try {
    const manifest = JSON.parse(readFileSync(join(bridge, 'package.json'), 'utf8'))
    if (
      manifest.name === packageName &&
      manifest.dsh?.bundle?.patch === './cordis.patch.yml' &&
      files.every((name) => existsSync(join(bridge, name)))
    )
      return
  } catch {}
  throw new Error('汐屿会话插件不完整，请完整解压后重试。')
}

function samePackage(bridge, profile) {
  try {
    const target = join(profile, 'node_modules', packageName)
    return files.every((name) =>
      readFileSync(join(bridge, name)).equals(readFileSync(join(target, name))),
    )
  } catch {
    return false
  }
}

export function installBridge({ remove = false, env = process.env, bridge = source } = {}) {
  const dir = env.XIYU_DSH_DIR || join(env.LOCALAPPDATA || '', 'Programs', 'DeepSeek Harness')
  const command = join(dir, executable)
  if (!isAbsolute(dir) || !existsSync(command) || !existsSync(join(dir, 'resources', 'app.asar'))) {
    throw new Error('未找到 DeepSeek Harness 桌面版。自定义安装位置请用 XIYU_DSH_DIR 指向安装目录。')
  }
  const home = desktopHome(env)
  const profile = join(home, 'profiles', 'desktop')
  const before = registration(profile)
  if (remove && !before.installed && !before.active) return
  if (!remove) checkPackage(bridge)

  // Only the CLI shipped with Desktop can manage its reserved profile. It owns
  // the profile lock, pnpm operation and the ordered list of Cordis bundles.
  const cli = join(dir, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js')
  const action = remove
    ? ['remove', packageName]
    : [
        'add',
        packageName + '@file:' + bridge.replaceAll('\\', '/'),
        '--config.package-import-method=copy',
      ]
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
  const result = childProcess.spawnSync(command, args, {
    ...options,
    env: cliEnvironment(env, home),
    cwd: dir,
    timeout: 180_000,
  })
  if (result.status !== 0) {
    throw new Error(
      'DSH 插件管理命令失败。请确认已完全退出桌面版，检查 desktop 配置下的 .plugin-manager/logs 后重试。',
    )
  }
  const after = registration(profile)
  if (remove) {
    if (after.installed || after.active) {
      throw new Error('DSH 仍保留汐屿会话插件，请检查桌面版的插件设置。')
    }
  } else if (!after.installed || !after.active || !samePackage(bridge, profile)) {
    throw new Error('未能确认插件已更新并启用。请先运行 install-bridge.cmd --remove，再重新安装。')
  }
}

function main(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--remove')) {
    throw new Error('安装请运行 install-bridge.cmd，卸载请运行 install-bridge.cmd --remove。')
  }
  const remove = args[0] === '--remove'
  if (process.platform !== 'win32') throw new Error('请在 Windows 上运行此安装程序。')
  const running = childProcess.spawnSync(
    join(process.env.SystemRoot, 'System32', 'tasklist.exe'),
    ['/FI', 'IMAGENAME eq ' + executable, '/FO', 'CSV', '/NH'],
    { ...options, timeout: 5000 },
  )
  if (running.stdout?.toLowerCase().includes(executable.toLowerCase())) {
    throw new Error('请先从系统托盘完全退出 DeepSeek Harness，再重新运行。')
  }
  console.log(remove ? '正在卸载汐屿会话插件…' : '正在为 DSH 桌面版安装汐屿会话插件…')
  installBridge({ remove })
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
