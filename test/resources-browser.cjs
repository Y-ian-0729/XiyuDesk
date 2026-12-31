const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { chromium } = require('playwright')

async function run() {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 720, height: 280 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 5000))
    const read = (name) => readFileSync(join(__dirname, '../web/resources.' + name), 'utf8')
    await page.setContent(`<style>
      *{box-sizing:border-box}
      body{display:flex;gap:16px;background:#050b14;font-family:system-ui;--mint:#75edca}
      section{width:310px;height:234px;background:#101c2e;border-radius:16px;overflow:hidden}
      ${read('css')}</style><section id="desktop"></section><section id="preview"></section>`)
    await page.evaluate(async (source) => {
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
      const { createResources } = await import(url)
      URL.revokeObjectURL(url)
      const icon = (name) =>
        '<svg width="17" height="17" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="' +
        { pulse: 'M2 12h5l3-8 4 16 3-8h5', pause: 'M8 6v12m8-12v12', play: 'M6 4l14 8-14 8z' }[
          name
        ] +
        '"/></svg>'
      window.chrome ??= {}
      window.chrome.webview = { addEventListener: (_, listener) => (window.motion = listener) }
      const GiB = 1024 ** 3
      window.calls = 0
      window.widget = createResources({
        node: document.querySelector('#desktop'),
        icon,
        sample: async () => {
          window.calls++
          if (window.hold) await new Promise((resolve) => (window.finish = resolve))
          if (window.broken) throw new Error('unavailable')
          return {
            cpu: window.calls === 1 ? null : (window.calls % 5) * 17 + 8,
            memoryUsed: 6 * GiB,
            memoryTotal: 24 * GiB,
            diskFree: 192 * GiB,
            diskTotal: 512 * GiB,
          }
        },
      })
      window.previewWidget = createResources({
        node: document.querySelector('#preview'),
        icon,
        sample: null,
      })
      window.previewWidget.setActive(true)
    }, read('js'))

    const calls = () => page.evaluate(() => window.calls)
    const readText = (selector) => page.locator(selector).textContent()
    assert.match(await readText('#preview'), /Windows 桌面版/)
    assert.match(await readText('#preview'), /720 × 280/)
    assert.equal(await page.locator('#preview .rs-cpu').count(), 0)
    assert.equal(await calls(), 0)
    await page.evaluate(() => {
      widget.setActive(true)
      widget.setActive(true)
    })
    assert.equal(await calls(), 1)
    assert.equal(await readText('.rs-cpu b'), '—')
    assert.equal(await readText('.rs-mem b'), '25%')
    assert.equal(await readText('.rs-disk b'), '63%')
    assert.equal(await readText('.rs-disk small'), '320.0 / 512.0 GiB')
    await page.clock.runFor(72000)
    assert.equal(await calls(), 37)
    assert.equal(await readText('.rs-cpu b'), '42%')
    assert.equal(
      (await page.locator('.rs-chart polyline').getAttribute('points')).split(' ').length,
      31,
    )
    assert.ok(
      await page
        .locator('.rs-panel')
        .evaluateAll((nodes) =>
          nodes.every((n) => n.scrollHeight <= n.clientHeight && n.scrollWidth <= n.clientWidth),
        ),
    )

    assert.equal(await readText('.rs-stats div:nth-child(2) b'), '76%')
    await page.locator('.rs-mem').evaluate((el) => el.click())
    assert.match(await readText('.rs-mem small'), /可用/)
    await page.locator('.rs-chart').evaluate((el) => {
      el.focus()
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }))
    })
    assert.match(await readText('.rs-chart small'), /60 秒前/)
    await page.locator('.rs-chart').evaluate((el) => el.blur())
    assert.equal(await readText('.rs-chart small'), '最近 60 秒')
    await page.locator('button').evaluate((el) => el.click())
    await page.clock.runFor(8000)
    assert.equal(await calls(), 37)
    await page.locator('button').evaluate((el) => el.click())
    assert.equal(await calls(), 38)
    await page.evaluate(() => motion({ data: { type: 'xiyu.motion', paused: true } }))
    await page.clock.runFor(8000)
    assert.equal(await calls(), 38)
    await page.evaluate(() => {
      window.hold = true
      motion({ data: { type: 'xiyu.motion', paused: false } })
    })
    await page.clock.runFor(8000)
    assert.equal(await calls(), 39)
    await page.evaluate(() => {
      widget.setActive(false)
      window.hold = false
      finish()
    })
    await page.clock.runFor(10000)
    assert.equal(await calls(), 39)
    assert.equal(await readText('.rs-cpu b'), '—')
    await page.evaluate(() => {
      window.broken = true
      widget.setActive(true)
    })
    assert.equal(await readText('button'), '立即重试')
    assert.equal(await readText('.rs-disk small'), '—')
    await page.evaluate(() => {
      window.broken = false
      document.querySelector('button').click()
    })
    assert.equal(await readText('.rs-disk b'), '63%')
    assert.equal(await calls(), 41)
    await page.evaluate(() => document.body.classList.add('watching'))
    await page.clock.runFor(8000)
    assert.equal(await calls(), 41)
    await page.evaluate(() => document.body.classList.remove('watching'))
    assert.equal(await calls(), 42)
    assert.deepEqual(errors, [])
    console.log(
      'Resource widget passed (preview, counters, bounded chart, pause, visibility, stale response, retry).',
    )
  } finally {
    await browser.close()
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
