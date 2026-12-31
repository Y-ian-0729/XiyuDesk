import childProcess from 'node:child_process'
import { lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'

// The stock sdk-minimal profile includes command execution and image reads.
// Replace the disabled plugins' configs, including their platform expressions.
const disabled = [
  'deepseek-llm-api-extensions',
  'session-log-deepseek',
  'plugin-package-inventory-deepseek',
  'tool-fs',
  'subprocess',
  'pty',
  'terminal-bash',
  'terminal-pwsh',
  'mcp-resources',
  'persistent-bash',
  'persistent-pwsh',
]
// A custom, text-only model catalog also turns off the provider's /models discovery.
const policy = {
  'sandbox-policy': '  config:\n    mode: read-only',
  'llm-deepseek': `  config:
    apiKeyEnv: DEEPSEEK_API_KEY
    models:
      - id: deepseek-flash
      - id: deepseek-v4-pro`,
}
const patch =
  [
    ...disabled.map((id) => `- id: ${id}\n  disabled: true\n  config: {}`),
    ...Object.entries(policy).map(([id, body]) => `- id: ${id}\n${body}`),
  ].join('\n') + '\n'

// Compare the complete rendered profile. DSH outputs executable YAML tags, so
// treat them as inert text. A changed SDK needs review before we pass it a key.
const plugins = [
  ['sdk-app-startup', 'sdk-app', '  config:\n    profile: sdk-minimal'],
  [
    'sdk-jsonrpc-server',
    'sdk-jsonrpc-server',
    `  inject:
    - sdkAppStartup
    - loader
  config:
    maxTokensAsSuccess: false`,
  ],
  ['deepseek-llm-api-extensions'],
  ['session-log-deepseek'],
  ['plugin-package-inventory-deepseek'],
  ['deepseek-auth'],
  ['llm-deepseek', 'llm-deepseek-api-key'],
  ['sandbox', 'sandbox-local'],
  ['filesystem', 'fs-local'],
  ['attachment-local'],
  ['tool-fs'],
  ['working-directory'],
  ['working-directory-context'],
  ['session-projection'],
  ['token-meter'],
  ['compaction-basic'],
  ['image-offload', 'compaction-image-offload'],
  ['sandbox-policy'],
  ['subprocess', 'subprocess-local'],
  ['pty', 'terminal'],
  ['terminal-bash'],
  ['terminal-pwsh', 'terminal-bash'],
  ['timer'],
  ['llm'],
  ['session', 'session-store'],
  [
    'session-title',
    'session-title',
    `  config:
    fallbackMaxWords: 5
    fallbackMaxBytes: 40
    maxTitleBytes: 80`,
  ],
  [
    'system-prompt',
    'system-prompt',
    `  config:
    includeHarnessIdentity: false
    includeRuntimeContext: false
    personaPrefix: !!js process.env.DSH_SYSTEM_PROMPT ?? 'You are a helpful software
      engineer assistant.'`,
  ],
  ['tools'],
  ['tool-registry-native'],
  ['mcp-resources'],
  ['agent'],
  ['llm-retry'],
  ['jobs', 'jobs-local'],
  ['agent-loop'],
  ['persistent-bash', 'tool-bash-persistent'],
  ['persistent-pwsh', 'tool-pwsh-persistent'],
  [
    'sessions',
    'session-persistence-jsonl',
    `  config:
    root: !!js dshHomePath('sessions')
    compression: none`,
  ],
  ['session-data-persisted'],
  ['session-checkpoint-policy'],
]
export const approvedDump = plugins
  .map(([id, name = id, body = policy[id]]) => {
    const pkg = id === 'timer' ? 'cordis-plugin-timer' : 'dsh-' + name
    if (disabled.includes(id)) {
      // tool-fs already has a config field when Cordis merges the patch.
      body = id === 'tool-fs' ? '  config: {}\n  disabled: true' : '  disabled: true\n  config: {}'
    }
    return [`- id: ${id}`, `  name: '@deepseek-ai/${pkg}'`, body].filter(Boolean).join('\n')
  })
  .join('\n')

function failure() {
  return Object.assign(new Error('DSH 隔离配置验证失败，请检查桌面版安装目录和版本。'), {
    code: 'DSH_PROFILE',
  })
}

async function preflight(command, args, cwd, env) {
  const output = await new Promise((resolve, reject) => {
    childProcess.execFile(
      command,
      [...args, '--dump-config'],
      {
        cwd,
        env,
        timeout: 15_000,
        maxBuffer: 128 * 1024,
        shell: false,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error || stderr.trim()) reject(failure())
        else resolve(stdout)
      },
    )
  })
  const dump = output
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('# == '))
    .join('\n')
  if (dump !== approvedDump) throw failure()
}

function environment(root) {
  const env = {
    ELECTRON_RUN_AS_NODE: '1',
    NO_COLOR: '1',
    DSH_HOME: join(root, 'dsh'),
    USERPROFILE: join(root, 'user'),
    HOME: join(root, 'user'),
    LOCALAPPDATA: join(root, 'local'),
    APPDATA: join(root, 'data'),
    TEMP: join(root, 'temp'),
    TMP: join(root, 'temp'),
    TMPDIR: join(root, 'temp'),
  }
  for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'SystemDrive', 'PATHEXT']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  env.PATH = env.SystemRoot ? join(env.SystemRoot, 'System32') : ''
  return env
}

export async function createProfile({ apiKey, installDir } = {}) {
  let dispose
  try {
    if (installDir === undefined && process.env.LOCALAPPDATA) {
      installDir = join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness')
    }
    if (!isAbsolute(installDir) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(installDir)))
      throw failure()
    const command = join(installDir, 'DeepSeek Harness.exe')
    const cli = join(
      installDir,
      'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js',
    )
    const parent = await realpath(tmpdir())
    const root = await mkdtemp(join(parent, 'xiyu-dsh-'))
    const identity = await lstat(root, { bigint: true })
    const env = environment(root)
    let cleanup
    dispose = () =>
      (cleanup ??= (async () => {
        delete env.DEEPSEEK_API_KEY
        const current = await lstat(root, { bigint: true })
        if (
          dirname(root) !== parent ||
          !/^xiyu-dsh-[a-z0-9]{6}$/i.test(basename(root)) ||
          !current.isDirectory() ||
          current.dev !== identity.dev ||
          current.ino !== identity.ino ||
          (await realpath(root)) !== root
        )
          throw failure()
        await rm(root, { recursive: true, force: true, maxRetries: 3 })
      })())
    const cwd = join(root, 'work')
    const path = join(root, 'restrict.yml')
    const args = ['--expose-internals', cli, '--profile', 'sdk-minimal', '--patch', path]
    for (const dir of [cwd, env.DSH_HOME, env.HOME, env.LOCALAPPDATA, env.APPDATA, env.TEMP]) {
      await mkdir(dir, { mode: 0o700 })
    }
    await writeFile(path, patch, { flag: 'wx', mode: 0o600 })
    await preflight(command, args, cwd, { ...env })
    if (apiKey) env.DEEPSEEK_API_KEY = apiKey
    return { command, args, cwd, env, dispose }
  } catch {
    await dispose?.().catch(() => {})
    throw failure()
  }
}
