const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const token = '3'.repeat(64)
  const server = createWorkbench({
    desktopToken: token,
    displays: true,
    crossScreen: true,
    studio: true,
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port + '/'
  const b = await chromium.launch()
  let multi = false,
    confirm = false
  const calls = [],
    errors = []
  try {
    const p = await b.newPage({
      locale: 'zh-CN',
      viewport: { width: 1520, height: 940 },
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(9500)
    p.on('pageerror', (e) => errors.push(e.message))
    const assets = new Set()
    p.on('request', (r) => {
      if (!r.url().startsWith(origin) || r.method() !== 'GET') errors.push(r.url())
      assets.add(new URL(r.url()).pathname.slice(1))
    })
    await p.exposeFunction('bridge', ({ ticket, method, params }) => {
      if (ticket !== token) errors.push('wrong ticket')
      if (method === 'display.current')
        return {
          id: '1'.repeat(64),
          name: '显示器 1',
          width: 1920,
          height: 1080,
          multi,
          leader: true,
        }
      if (method === 'display.multi') {
        calls.push(params)
        if (confirm) multi = params.enabled
        return multi
      }
      if (method === 'apps.list') return []
      if (method.endsWith('.load')) return null
      errors.push(method)
      return null
    })
    await p.addInitScript(() => {
      const bus = new EventTarget()
      window.chrome ??= {}
      window.chrome.webview = {
        addEventListener: (...a) => bus.addEventListener(...a),
        removeEventListener: (...a) => bus.removeEventListener(...a),
        async postMessage(m) {
          const result = await window.bridge(m)
          bus.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result } }))
        },
      }
      window.tray = () =>
        bus.dispatchEvent(new MessageEvent('message', { data: { type: 'xiyu.displays' } }))
      const Native = window.BroadcastChannel
      window.channels = new Set()
      window.BroadcastChannel = class extends Native {
        constructor(name) {
          super(name)
          window.channels.add(this)
        }
        close() {
          window.channels.delete(this)
          super.close()
        }
      }
    })
    const shot = async (name) => {
      if (!process.env.XIYU_CAPTURE) return
      await p.mouse.move(5, 5)
      await p.screenshot({ path: 'artifacts/ui21/' + name + '.png' })
    }
    const modules = ['transfer-component', 'shared-cards', 'scene-link', 'screen-bundle']
    const inactive = () => {
      for (const name of modules)
        for (const ext of ['.js', '.css']) assert(!assets.has(name + ext), name + ext)
    }
    const button = p.locator('[data-enable=crossScreen]')
    const state = async (on) => {
      await p.locator('[data-enable=crossScreen][aria-pressed="' + on + '"]:enabled').waitFor()
      assert.equal(
        await p.evaluate(() => document.documentElement.hasAttribute('data-shared-cards')),
        on,
      )
      assert.equal(await p.evaluate(() => window.channels.size > 0), on)
    }
    const shortcut = async () => {
      await p.keyboard.press('Control+Alt+m')
      await button.waitFor()
    }
    await p.goto(origin)
    await p.waitForSelector('#plot')
    inactive()
    for (const name of [
      'components',
      'canvas',
      'widgets',
      'studio',
      'automation',
      'market',
      'moyi',
      'kmp',
      'resources',
      'weather',
      'planner',
    ]) {
      for (const ext of ['.js', '.css']) assert(!assets.has(name + ext), name + ext)
    }
    assert.equal(await p.locator('#mast #components-open').count(), 0)
    await p.click('#widgets-open')
    await p.click('#widget-library #components-open')
    await state(false)
    assert.equal(await p.locator('[data-enable]').count(), 1)
    assert.equal(await p.locator('#board-tools').count(), 0)
    inactive()
    await shot('component')
    await button.click()
    await state(false)
    inactive()
    assert.deepEqual(calls, [{ enabled: true }])
    confirm = true
    await button.click()
    await state(true)
    for (const name of modules) assert(assets.has(name + '.js'), name)
    assert.equal(await p.locator('[data-component]').count(), 4)
    assert.equal(await p.locator('[data-link-direction]').inputValue(), 'manual')
    for (const id of ['transfer', 'link', 'shared', 'bundle']) {
      await p.click('[data-component=' + id + ']')
      await p.locator('[data-component-panel=' + id + ']').waitFor()
      assert.equal(await p.locator('[data-component-panel]:visible').count(), 1)
      await shot('component-' + id)
    }
    assert.equal(await p.evaluate(() => localStorage.getItem('xiyu.cross-screen.v1')), null)
    await p.click('[data-component=transfer]')
    await p.click('[data-edit-layout]')
    await p.waitForSelector('#board-tools')
    await p.click('[data-cmd=cancel]')
    await p.reload()
    await p.waitForSelector('#plot')
    await p.waitForFunction(() => document.documentElement.hasAttribute('data-shared-cards'))
    await shortcut()
    await state(true)
    multi = false
    await p.evaluate(() => window.tray())
    await state(false)
    multi = true
    await p.evaluate(() => window.tray())
    await state(true)
    confirm = false
    await button.click()
    await state(true)
    confirm = true
    await button.click()
    await state(false)
    assert.deepEqual(calls, [
      { enabled: true },
      { enabled: true },
      { enabled: false },
      { enabled: false },
    ])
    await p.keyboard.press('Escape')
    await p.click('#widgets-open')
    await p.click('[data-toggle=notes]')
    await p.click('#components-open')
    await state(false)
    await p.keyboard.press('Escape')
    await p.waitForSelector('#board-tools')
    assert(await p.locator('[data-cmd=undo]').isEnabled())
    // A failed stylesheet cannot turn the native switch off, or leave half the tools running.
    multi = true
    await p.route('**/screen-bundle.css', (route) => route.abort())
    await p.reload()
    await p.waitForSelector('#plot')
    await shortcut()
    await p.waitForSelector('#components-center [data-retry]')
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
    assert.equal(await p.evaluate(() => window.channels.size), 0)
    assert.equal(await p.locator('html[data-shared-cards]').count(), 0)
    await p.unroute('**/screen-bundle.css')
    await p.click('#components-center [data-retry]')
    await state(true)
    assert.equal(calls.length, 4)
    await button.click()
    await state(false)
    assert.deepEqual(errors, [])
    console.log(
      'Single cross-screen component passed: cold start, one switch, native cancel, reload, tray events, listener teardown, failed load recovery and draft safety.',
    )
  } finally {
    await b.close()
    await server.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
