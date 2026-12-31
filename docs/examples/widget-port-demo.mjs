// Run with node docs/examples/widget-port-demo.mjs. This simulates one export
// in memory. It never opens an input document or starts an external program.
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, parse, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const title = '模拟导出'
const revision = () => 'demo-' + randomUUID().replaceAll('-', '')
const labels = { pause: '暂停', resume: '继续', reset: '重置' }

function directory() {
  const root = process.env.LOCALAPPDATA
  if (
    !root ||
    !isAbsolute(root) ||
    resolve(root) === parse(root).root ||
    (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(root))
  )
    throw new Error('请将 LOCALAPPDATA 设置为已存在的本机目录。')
  let dir = resolve(root)
  for (const name of ['', 'XiyuDesk', 'Ports', 'app-export-demo']) {
    dir = join(dir, name)
    if (name && !lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 })
    if (!lstatSync(dir).isDirectory()) throw new Error('请选择普通本机目录，不能使用目录链接。')
  }
  return dir
}

function regular(file) {
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (info && (!info.isFile() || info.nlink !== 1 || info.size > 16384))
    throw new Error('端口文件异常，请检查文件类型、大小和链接。')
  return info
}

function run() {
  const folder = directory()
  const state = join(folder, 'state.json')
  const request = join(folder, 'request.json')
  const used = new Map()
  let progress = 0,
    paused = false,
    rev = revision(),
    last = Date.now()
  const available = () => (progress === 100 ? ['reset'] : [paused ? 'resume' : 'pause', 'reset'])

  // Keep the revision stable across progress updates. A new action set, reset
  // or restart invalidates previous buttons even if the label is unchanged.
  function publish(stopped = false) {
    const status = stopped
      ? '演示已退出'
      : progress === 100
        ? '导出完成'
        : paused
          ? '已暂停'
          : '正在导出'
    const actions = stopped ? [] : available().map((id) => ({ id, label: labels[id] }))
    const snapshot = { version: 1, revision: rev, title, status, progress, actions }
    const temp = join(folder, randomUUID() + '.part')
    writeFileSync(temp, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600 })
    try {
      renameSync(temp, state)
    } catch (error) {
      unlinkSync(temp)
      throw error
    }
  }

  // A previous instance of this demo may have left its last snapshot behind.
  if (regular(state)) {
    const old = JSON.parse(readFileSync(state, 'utf8'))
    if (old?.title !== title || !/^demo-[a-f0-9]{32}$/.test(old.revision))
      throw new Error('export-demo 已由其他软件使用，原文件已保留。')
  }
  publish()
  console.log(
    '模拟导出已启动。请在汐屿选择「自研软件接口」，填写 export-demo。按 Ctrl+C 或输入 q 回车退出。',
  )

  function ownsState() {
    return regular(state) && JSON.parse(readFileSync(state, 'utf8'))?.revision === rev
  }

  function consume(file) {
    let msg
    try {
      msg = JSON.parse(readFileSync(request, 'utf8'))
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
    const now = Date.now()
    for (const [nonce, expiry] of used) if (expiry <= now) used.delete(nonce)
    const valid =
      msg?.version === 1 &&
      Object.keys(msg).length === 5 &&
      msg.revision === rev &&
      available().includes(msg.action) &&
      typeof msg.nonce === 'string' &&
      /^[a-f0-9]{32}$/.test(msg.nonce) &&
      !used.has(msg.nonce) &&
      Number.isSafeInteger(msg.expires) &&
      now < msg.expires &&
      msg.expires <= now + 30000
    if (valid) {
      used.set(msg.nonce, now + 30000)
      if (msg.action === 'reset') progress = 0
      paused = msg.action === 'pause'
      last = now
      rev = revision()
      publish()
    } else console.log('已忽略过期、重复或与当前按钮不符的请求。')
    // Acknowledge the consumed request only. Never execute data as code.
    const current = regular(request)
    if (current && current.dev === file.dev && current.ino === file.ino) unlinkSync(request)
  }

  const timer = setInterval(() => {
    try {
      if (!ownsState()) throw new Error('演示状态已由其他实例接管。')
      const now = Date.now()
      const file = regular(request)
      if (file) consume(file)
      if (!paused && progress < 100 && now - last >= 1000) {
        last = now
        if (++progress === 100) rev = revision()
        publish()
      }
    } catch (error) {
      finish(error)
    }
  }, 250)

  function finish(error) {
    clearInterval(timer)
    process.stdin.destroy()
    if (error) return fail(error)
    try {
      if (ownsState()) {
        rev = revision()
        publish(true)
      }
    } catch (e) {
      fail(e)
    }
  }
  process.once('SIGINT', () => finish())
  process.once('SIGTERM', () => finish())
  process.stdin.on('data', (input) => {
    if (String(input).trim() === 'q') finish()
  })
}

function fail(error) {
  console.error('演示已停止。' + error.message)
  process.exitCode = 1
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    run()
  } catch (error) {
    fail(error)
  }
}
