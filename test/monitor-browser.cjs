const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { generateKeyPairSync } = require('node:crypto')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { once } = require('node:events')
const { resolve, join } = require('node:path')
const { pathToFileURL } = require('node:url')

async function run() {
  const tmp = mkdtempSync(join(tmpdir(), 'xiyu-monitor-'))
  const base = resolve(process.argv[2] || '.')
  const load = (name) => import(pathToFileURL(join(base, 'server', name + '.js')))
  const { componentFiles: files } = await load('component-files')
  let b, server
  try {
    let store
    if (process.argv[2]) {
      process.env.LOCALAPPDATA = tmp
      delete process.env.XIYU_COMPONENT_URL
      const { storeFor, releaseStore } = await load('component-host')
      const config = releaseStore('desktop')
      assert(config.root.startsWith(tmp))
      store = storeFor(config)
    } else {
      const { buildCatalog, createComponentStore } = await load('component-store')
      const keys = generateKeyPairSync('ed25519'),
        source = join(tmp, 'source')
      await buildCatalog({ dir: source, version: '0.27.0', web: resolve('web'), files, ...keys })
      store = createComponentStore({
        root: join(tmp, 'root'),
        files,
        publicKey: keys.publicKey,
        source,
      })
    }
    let state = await store.status(true)
    for (const id of [
      'notes',
      'tasks',
      'focus',
      'weather',
      'resources',
      'calendar',
      'countdown',
      'translation',
      'explain',
      'market',
    ]) {
      state = await store.change({ id, action: 'install', revision: state.revision })
    }
    const { createWorkbench } = await load('http')
    server = createWorkbench({
      componentStore: store,
      desktopToken: 'a'.repeat(64),
      packs: 'native',
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port + '/'
    b = await chromium.launch()
    const p = await b.newPage({
      viewport: { width: 1440, height: 960 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(7500)
    const issues = []
    p.on('pageerror', (e) => {
      console.error(e)
      issues.push(e.message)
    })
    p.on('request', (r) => {
      if (!r.url().startsWith(origin) || r.url().includes('api/sessions')) issues.push(r.url())
    })
    p.on('response', (r) => {
      if (r.status() >= 400) issues.push(r.url())
    })
    await p.addInitScript(() => {
      const bus = new EventTarget(),
        MB = 1024 ** 2
      window.calls = []
      if (sessionStorage.getItem('native-monitor')) window.xiyuSurface = true
      window.chrome ??= {}
      window.chrome.webview = {
        addEventListener: (...a) => bus.addEventListener(...a),
        removeEventListener: (...a) => bus.removeEventListener(...a),
        async postMessage(m) {
          window.calls.push(m.method)
          let result = null
          const at = Date.now()
          let nextPid = 5552
          const group = (name, id, cpu, memory, count = 1) => ({
            id,
            name,
            cpu,
            memory: memory * MB,
            read: cpu * 11543,
            write: cpu * 28041,
            gpu: cpu * 1.3,
            processes: Array.from({ length: count }, () => ({
              pid: nextPid++,
              name: name + '.exe',
              cpu: cpu / count,
              memory: (memory * MB) / count,
              read: (cpu * 11543) / count,
              write: (cpu * 28041) / count,
              gpu: (cpu * 1.3) / count,
            })),
          })
          const desk = group('汐屿桌面', 'desk', 1.8, 286, 5)
          switch (m.method) {
            case 'surface.ready':
              result = { speed: 'lean', action: 'resources' }
              break
            case 'packs.load':
              result = { value: null, legacy: false }
              break
            case 'system.sample':
              result = {
                cpu: 32,
                memoryUsed: 18.6 * 1024 * MB,
                memoryTotal: 32 * 1024 * MB,
                diskTotal: 512 * 1024 * MB,
                diskFree: 210 * 1024 * MB,
              }
              break
            case 'system.hardware':
              result = {
                gpu: 47,
                diskActive: 42,
                diskWrite: 28 * MB,
                diskRead: 56 * MB,
                gpuTemperature: 63,
                diskTemperature: 42,
                download: 26.4 * MB,
                upload: 1.2 * MB,
                gpuMemory: 3.6 * 1024 * MB,
              }
              break
            case 'system.apps':
              if (window.delay) await new Promise((r) => (window.resolveApp = r))
              result = {
                at,
                desk,
                memoryKind: 'privateWorkingSet',
                unavailable: 1,
                apps: [
                  group('视频编辑器', 'editor', 12.4, 3280, 4),
                  group('浏览器', 'chrome', 6.2, 3870, 13),
                  group('百度网盘', 'baidu', 3.6, 489, 5),
                  group('DSH', 'chat', 2.7, 680, 3),
                  desk,
                  group('本地播放器', 'audio', 0.5, 148),
                  group('文件管理器', 'files', 0.2, 160),
                  group('输入法', 'ime', 0.2, 100),
                  group('<img src=x>', 'unsafe', 0, 30),
                  ...(window.stress
                    ? Array.from({ length: 180 }, (_, i) =>
                        group('辅助应用 ' + i, 'fixture' + i, i / 100, i + 125),
                      )
                    : []),
                ],
              }
              break
            case 'system.desk':
              result = { at, desk, memoryKind: 'privateWorkingSet' }
              break
          }
          bus.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result } }))
        },
      }
    })
    const click = (s) =>
      p.click(
        s.startsWith('[data-') && !s.includes('data-open') && !s.includes('data-release')
          ? '#resource-monitor ' + s
          : s,
      )
    const capture = async (name) => {
      if (process.env.XIYU_CAPTURE) await p.screenshot({ path: 'artifacts/ui25/' + name + '.png' })
    }
    const count = (name) =>
      p.evaluate((n) => window.calls.filter((method) => method === n).length, name)
    const modal = '#resource-monitor '
    const show = async () => {
      await click('#packs-open')
      await click('[data-open=resources]:enabled')
      await p.waitForSelector('#widget-resources .rs-more')
    }
    await p.goto(origin)
    await show()
    assert.equal(await count('system.apps'), 0)
    assert.equal(await count('system.desk'), 0)
    await click('.rs-more')
    await p.waitForSelector('[data-axis="4"]:has-text("47%")')
    await click('[data-axis="3"]')
    await capture('systems')
    await click('[data-tab="1"]')
    await p.waitForSelector('[data-row=editor]')
    assert.equal(await count('system.apps'), 1)
    assert.equal(await p.locator(modal + 'tbody img').count(), 0)
    assert.equal(await p.locator('.rm-processes > div').count(), 4)
    await p.evaluate(() => {
      window.reused = [
        '[data-row=editor]',
        '[data-by=memory]',
        '.rm-processes strong',
        '.rm-actions [data-star]',
      ].map((s) => document.querySelector(s))
    })
    await p.waitForFunction(
      () => window.calls.filter((method) => method === 'system.apps').length >= 2,
    )
    await p.waitForSelector('.rm-trace svg')
    assert.ok(await p.evaluate(() => window.reused.every((node) => node?.isConnected)))
    await capture('apps')
    await click('[data-by=memory]')
    assert.ok(await p.evaluate(() => window.reused.slice(0, 2).every((node) => node.isConnected)))
    assert.equal(await p.locator('tbody [data-row]').first().getAttribute('data-row'), 'chrome')
    await p.fill('.rm-tools input', '5558')
    assert.equal(await p.locator('tbody [data-row]').count(), 1)
    assert.equal(await p.locator('tbody [data-row]').first().getAttribute('data-row'), 'editor')
    await p.fill('.rm-tools input', '浏览')
    assert.equal(await p.locator('tbody [data-row]').count(), 1)
    await click('[data-star]')
    await p.fill('.rm-tools input', '')
    await click('[data-watchlist]')
    assert.equal(await p.locator('tbody [data-row]').count(), 1)
    await click('[data-pin]')
    await p.waitForSelector('.rm-compact:has-text("浏览器")')
    await p.waitForSelector('#resource-monitor', { state: 'detached' })
    await click('[data-release]')
    await p.evaluate(() => (window.stress = true))
    await click('.rs-more')
    await p.waitForSelector('.rm-pages:not([hidden])')
    assert.equal(await p.locator('tbody [data-row]').count(), 28)
    await click('[data-page="1"]')
    await p.waitForSelector('.rm-pages:has-text("2 / 7")')
    await p.fill('.rm-tools input', '辅助应用 173')
    assert.equal(await p.locator('tbody [data-row]').count(), 1)
    await click('[data-tab="2"]')
    await p.waitForSelector('[data-row=resources]')
    await p.selectOption(modal + 'select', '1000')
    await p.waitForSelector('[data-id=resources] td:has-text("ms/s")')
    // An installed but unopened slot has no decoded cache.
    assert.equal(store.footprint().notes, 0)
    assert.match(await p.locator('[data-id=notes]').innerText(), /\b0 B\b/)
    assert.match(await p.locator('[data-id=resources]').innerText(), /KiB/)
    assert.equal(await p.locator('tbody [data-row]').count(), 10)
    await click('[data-row=resources]')
    assert.equal(await p.evaluate(async () => (await import('./modules.js')).measuring), true)
    if (process.env.XIYU_CAPTURE) await p.waitForTimeout(1200)
    await capture('parts')
    await click('[data-freeze]')
    assert.equal(await p.evaluate(async () => (await import('./modules.js')).measuring), false)
    const n = await count('system.desk')
    await p.waitForTimeout(1200)
    assert.equal(await count('system.desk'), n)
    await click('[data-tab="3"]')
    await p.waitForSelector('.rm-past')
    await click('[data-source="1"]')
    await p.waitForSelector('.rm-past:has-text("视频编辑器")')
    await p.evaluate(() => (window.delay = true))
    await click('[data-tab="1"]')
    await p.waitForFunction(() => typeof window.resolveApp === 'function')
    await click('[data-tab="2"]')
    await p.evaluate(() => window.resolveApp())
    await p.waitForSelector('[data-row=notes]')
    await p.waitForTimeout(100)
    assert.equal(await p.locator('[data-row=chrome]').count(), 0)
    await p.setViewportSize({ width: 690, height: 700 })
    await capture('narrow')
    await click('[data-clear]')
    await click('[data-exit]')
    await p.keyboard.press('Escape')
    await p.waitForSelector('#utility-peek:not([open])', { state: 'attached' })
    const total = await p.evaluate(() => calls.filter((c) => c.startsWith('system.')).length)
    await p.waitForTimeout(2150)
    assert.equal(await p.evaluate(() => calls.filter((c) => c.startsWith('system.')).length), total)
    // The native monitor's full-view action should open details directly.
    await p.evaluate(() => sessionStorage.setItem('native-monitor', '1'))
    await p.reload()
    await p.waitForSelector('#resource-monitor[open]')
    assert.equal(await count('surface.ready'), 1)
    assert.equal(await p.evaluate(() => document.documentElement.dataset.performance), 'lean')
    assert.equal(await p.evaluate(() => window.xiyuReturnHome()), null)
    assert.deepEqual(issues, [])
    console.log(
      'Monitor passed. Signed module, app/child grouping, safe names, filters, pins, components, CPU observation, memory, pause, timeline, late replies and idle cleanup.',
    )
  } finally {
    await b?.close()
    await server?.shutdown()
    rmSync(tmp, { recursive: true, force: true })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
