import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createWorkbench } from './http.js'
import { released, releaseStore, storeFor } from './component-host.js'

const live = process.argv.includes('--live')
if (live && !process.env.DEEPSEEK_API_KEY?.trim()) {
  console.error('请设置 DEEPSEEK_API_KEY，或双击 start-live.cmd 在本机输入密钥。')
  process.exit(1)
}
const helper = process.argv.includes('--native-service')
const catalogue = process.argv.includes('--native-catalog')
const native = helper || catalogue || process.argv.includes('--desktop')
const desktopToken = native ? randomBytes(32).toString('hex') : null
const syncToken = native ? randomBytes(32).toString('hex') : null
const privateFolder = (name) =>
  native && process.platform === 'win32'
    ? {
        token: syncToken,
        root: join(
          process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
          'XiyuDesk',
          name,
        ),
      }
    : null
const tutor =
  process.env.XIYU_TUTOR_API_KEY || process.env.DEEPSEEK_API_KEY
    ? (await import('./tutor.js')).tutorConfig(process.env)
    : null
const links = privateFolder('links-v1')
const config = released
  ? releaseStore(native ? 'desktop' : 'browser')
  : await (await import('../tools/build-market.js')).development()
const componentStore = storeFor(config, helper)
// Initial state for the native overview. Never export a session, path or key.
let home = ''
if (native && componentStore.installedSummary) {
  const { nativeOverview } = await import('../web/examples.js')
  home = JSON.stringify(nativeOverview(componentStore.installedSummary()))
}
if (catalogue) {
  process.stdout.write(JSON.stringify({ home, root: config.root }) + '\n')
  process.exitCode = 0
} else startService()

function startService() {
  const app = createWorkbench({
    nativeOnly: native,
    componentStore,
    sampleToken: syncToken,
    desktopToken,
    market: native,
    links,
    tutor: tutor ?? (native ? { setupToken: syncToken } : null),
    personal: native,
    studio: native,
    displays: native,
    crossScreen: native,
    packs: native ? 'native' : 'web',
    resumeLinks:
      !!links && ['moyi', 'kmp'].some((kind) => existsSync(join(links.root, kind + '.state.json'))),
    marketUrl: process.env.XIYU_MARKET_URL,
    media: privateFolder('media-v1'),
    weather: privateFolder('weather-v1'),
    sync: native ? { token: syncToken, root: process.env.XIYU_DSH_SESSIONS } : null,
    live: live
      ? { apiKey: process.env.DEEPSEEK_API_KEY.trim(), installDir: process.env.XIYU_DSH_DIR }
      : null,
  })
  // The Windows host and build tools should never inherit the provider key.
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.XIYU_TUTOR_API_KEY
  let child
  function stop() {
    child?.kill()
    void app.shutdown()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const port = Number(process.env.XIYU_PORT ?? (native ? 0 : 47185))
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid XIYU_PORT')
  app.on('error', (err) => {
    console.error(
      err.code === 'EADDRINUSE' ? '端口已占用，可通过 XIYU_PORT 指定其他端口。' : err.message,
    )
    process.exitCode = 1
  })
  app.listen(port, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + app.address().port + '/'
    if (helper) {
      // Private pipe to the owning WinForms process. Never send credentials in
      // arguments, inherited child environments or a browser document.
      if (process.stdout.isTTY || process.stdin.isTTY) {
        void app.shutdown()
        return
      }
      process.stdin.once('end', () => void app.shutdown())
      process.stdin.resume()
      process.stdout.write(
        JSON.stringify({
          url,
          sync: syncToken,
          market: app.nativeComponentKey,
          tutor: app.nativeTutorKey,
          community: app.nativeCommunityKey,
          live: app.nativeLiveKey,
        }) + '\n',
      )
      return
    }
    console.log('汐屿桌面  ' + url)
    if (live) console.log('实时模式已开启。发送消息可能产生 API 费用，请勿共享或转发本机端口。')
    if (!native) return
    const exe = fileURLToPath(new URL('../windows/XiyuDesk.exe', import.meta.url))
    const packaged = existsSync(exe)
    const childEnv = { ...process.env }
    if (childEnv.XIYU_PRIVATE_POOL === '1') delete childEnv.UV_THREADPOOL_SIZE
    delete childEnv.XIYU_PRIVATE_POOL
    child = spawn(
      packaged ? exe : 'dotnet',
      packaged ? [url] : ['run', '--project', 'windows/XiyuDesk.csproj', '--', url],
      {
        cwd: fileURLToPath(new URL('../', import.meta.url)),
        stdio: 'inherit',
        env: {
          ...childEnv,
          XIYU_DESKTOP_TOKEN: desktopToken,
          XIYU_COMPONENT_ROOT: config.root,
          XIYU_COMMUNITY_TICKET: app.nativeCommunityKey ?? '',
          XIYU_LIVE_TICKET: app.nativeLiveKey ?? '',
          XIYU_TUTOR_TICKET: app.nativeTutorKey ?? '',
          XIYU_COMPONENT_TICKET: app.nativeComponentKey ?? '',
          XIYU_NATIVE_HOME: home,
          XIYU_SCREEN_COMPONENT: componentStore.version('crossScreen') ? '1' : '0',
          XIYU_SYNC_TOKEN: syncToken,
          XIYU_DESKTOP_MODE: live ? 'live' : 'desktop',
          XIYU_AUTOSTART: process.argv.includes('--autostart') ? '1' : '0',
        },
        // The packaged child is the interactive WinForms window. Hide only the SDK console.
        windowsHide: !packaged,
      },
    )
    child.once('error', (err) => {
      console.error(err.message)
      process.exitCode = 1
      void app.shutdown()
    })
    child.once('exit', (code) => {
      process.exitCode = code ?? 1
      void app.shutdown()
    })
  })
}
