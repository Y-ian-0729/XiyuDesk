const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')
const { randomBytes } = require('node:crypto')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const token = randomBytes(32).toString('hex')
  const server = createWorkbench({ desktopToken: token }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      reducedMotion: 'no-preference',
    })
    const issues = []
    page.on('request', (req) => {
      if (!req.url().startsWith(url) || req.method() !== 'GET')
        issues.push('external or non-GET request')
    })
    page.on('pageerror', (e) => issues.push(e.message))
    await page.addInitScript(() => {
      const hub = new EventTarget()
      window.xiyuSurface = true
      window.preset = (speed) =>
        hub.dispatchEvent(
          new MessageEvent('message', { data: { type: 'xiyu.performance', speed } }),
        )
      window.motion = (paused, saver) =>
        hub.dispatchEvent(
          new MessageEvent('message', { data: { type: 'xiyu.motion', paused, saver } }),
        )
      window.chrome ??= {}
      window.chrome.webview = {
        addEventListener: (k, fn) => hub.addEventListener(k, fn),
        postMessage({ method, params, id }) {
          let result = null
          if (method === 'surface.ready') result = { speed: 'lean' }
          if (method === 'background.load') result = localStorage.getItem('motion')
          if (method === 'background.save') {
            localStorage.setItem('motion', params.mode)
            result = true
          }
          if (method === 'dock.load') result = null
          hub.dispatchEvent(new MessageEvent('message', { data: { id, result } }))
        },
      }
    })
    page.setDefaultTimeout(6000)
    const rate = (n) =>
      page.waitForFunction((n) => document.querySelector('#ambient').dataset.rate === String(n), n)
    const disc = page.locator('#mo-pilot')
    const transform = () => disc.evaluate((el) => el.style.transform)
    await page.goto(url)
    await rate(60)
    await page.waitForFunction(() => document.documentElement.dataset.performance === 'lean')
    for (const [name, max] of [
      ['smooth', 90],
      ['studio', 120],
      ['unknown', 120],
      ['balanced', 60],
      ['lean', 60],
    ]) {
      await page.evaluate((speed) => window.preset(speed), name)
      await rate(max)
    }
    const count = () => page.locator('#ambient *').count()
    const nodes = await count()
    assert.equal(await page.locator('#ambient video,#ambient canvas,#ambient img').count(), 0)
    const ids = await page.locator('[id]').evaluateAll((list) => list.map((el) => el.id))
    assert.equal(new Set(ids).size, ids.length)
    await page.locator('.proj').first().click()
    await page.locator('#draft').fill('模拟内容保留')
    await page.locator('#mo-open').click()
    assert.ok(await page.locator('#desktop').evaluate((el) => el.inert))
    await page.mouse.click(520, 340)
    await page.locator('#ambient>b').waitFor({ state: 'visible' })
    await page.locator('[data-motion="eco"]').click()
    await rate(20)
    await page.locator('#mo-back').click()
    assert.equal(await page.locator('#draft').inputValue(), '模拟内容保留')
    await page.reload()
    await rate(20)
    await page.locator('#mo-open').click()
    await page.locator('[data-motion="auto"]').click()
    await page.evaluate(() => window.motion(false, true))
    await rate(20)
    await page.evaluate(() => window.motion(true, false))
    await rate(0)
    const stopped = await transform()
    await page.waitForTimeout(170)
    assert.equal(await transform(), stopped)
    await page.evaluate(() => window.motion(false, false))
    await rate(60)
    await page.waitForFunction(
      (old) => document.getElementById('mo-pilot').style.transform !== old,
      stopped,
    )
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await rate(0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await rate(60)
    await page.locator('[data-motion="still"]').click()
    await rate(0)
    await page.keyboard.press('Escape')
    await page.locator('#mo-view').waitFor({ state: 'hidden' })
    await page.reload()
    await rate(0)
    const before = await transform()
    await page.waitForTimeout(190)
    assert.equal(await transform(), before)
    for (const [width, height] of [
      [1280, 720],
      [1600, 1000],
      [2560, 1080],
    ]) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(90)
      const fits = await page.evaluate(() => {
        const box = (s) => document.querySelector(s).getBoundingClientRect()
        const disc = box('#mo-pilot'),
          dock = box('#dock')
        return (
          disc.right < dock.left &&
          disc.left > box('.demo').right &&
          disc.bottom < innerHeight &&
          disc.top >= box('#work').bottom &&
          dock.right < box('#miniMusic').left &&
          box('#miniMusic').top > box('#work').bottom &&
          box('#mast').bottom < box('#side').top &&
          box('#mo-open').right <= innerWidth &&
          box('.distribution').bottom <= box('#work').bottom + 1
        )
      })
      assert.equal(fits, true, 'desktop bounds ' + width)
      await page.locator('#mo-open').click()
      await page.locator('#mo-back').click()
    }
    // A delayed import error can show a modal after the user has entered the scene.
    for (const method of ['key', 'button']) {
      await page.locator('#mo-open').click()
      await page.locator('#pop').evaluate((el) => {
        el.innerHTML = '<section role="dialog"><button data-act="close">关闭</button></section>'
      })
      if (method === 'key') await page.keyboard.press('Escape')
      else await page.locator('#mo-back').click()
      assert.ok(!(await page.locator('#desktop').evaluate((el) => el.inert)))
      assert.ok(await page.locator('#pop button').evaluate((el) => document.activeElement === el))
      await page.locator('#pop button').click()
    }
    assert.equal(await count(), nodes)
    // Exercise the optional private build with a tiny synthetic PNG.
    const dot =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    await page.evaluate(() => localStorage.removeItem('motion'))
    await page.route(url, async (route) => {
      const response = await route.fetch()
      const body = (await response.text()).replace(
        '<body>',
        '<body><img id="mo-art" hidden alt="" src="' + dot + '">',
      )
      await route.fulfill({ response, body })
    })
    await page.reload()
    await rate(0)
    const art = page.locator('#mo-art')
    await art.evaluate((el) => el.decode())
    assert.ok(await art.isVisible())
    assert.equal(await page.locator('#ambient').isVisible(), false)
    await page.locator('#mo-mini').click()
    assert.equal(await art.evaluate((el) => getComputedStyle(el).objectFit), 'contain')
    await page.locator('[data-motion="eco"]').click()
    await rate(20)
    assert.equal(await art.isVisible(), false)
    assert.ok(await page.locator('#ambient').isVisible())
    await page.locator('[data-motion="still"]').click()
    await rate(0)
    await page.keyboard.press('Escape')
    assert.ok(await page.locator('#mo-mini').isVisible())
    assert.deepEqual(issues, [])
    console.log(
      'Seascape passed: draft retention, motion hints, static, power saving, resize, no external requests or new scene nodes.',
    )
  } finally {
    await browser.close()
    await server.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
