const { chromium } = require('playwright')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const read = (name) => readFileSync(join(__dirname, '../web', name), 'utf8')

async function run() {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1030, height: 272 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(3000)
    // Serve only the local modules needed for this fixture. The fixture has no desktop or DSH bridge.
    await page.route('**/*', (route) => {
      const address = route.request().url()
      if (address === 'http://xiyu.test/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta charset="utf-8"><div id="utilities"></div>',
        })
      if (
        [
          'http://xiyu.test/extension-view.js',
          'http://xiyu.test/extensions.js',
          'http://xiyu.test/modules.js',
        ].includes(address)
      )
        return route.fulfill({
          contentType: 'text/javascript',
          body: read(new URL(address).pathname.slice(1)),
        })
      errors.push(address)
      return route.abort()
    })
    await page.clock.install({ time: new Date('2032-01-31T15:59:05Z') })
    await page.clock.pauseAt(new Date('2032-01-31T15:59:10Z'))
    await page.goto('http://xiyu.test/')
    await page.addStyleTag({
      content:
        ['style.css', 'widgets.css', 'extensions.css'].map(read).join('\n') +
        'body{display:flex;gap:14px;padding:16px}section{width:320px;height:240px;flex:none}',
    })
    await page.evaluate(async () => {
      const { examples } = await import('./extensions.js')
      const { createExtensionView } = await import('./extension-view.js')
      window.events = []
      const icon = (name, size) =>
        '<svg aria-hidden="true" width="' +
        size +
        '" height="' +
        size +
        '" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="' +
        {
          world: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3q9 9 0 18-9-9 0-18',
          clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
          list: 'M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1',
          reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h6',
          pause: 'M8 6v12m8-12v12',
          play: 'M6 4l14 8-14 8z',
          check: 'M4 12l5 5L20 6',
        }[name] +
        '"/></svg>'
      window.views = examples.map((manifest, i) => {
        const node = document.createElement('section')
        node.className = 'utility-card'
        node.style.setProperty('--tint', ['#7dccff', '#c1a7ff', '#65efd3'][i])
        document.querySelector('#utilities').append(node)
        return createExtensionView({
          node,
          manifest,
          icon,
          notify: (message) => events.push(message),
        })
      })
      window.current = examples
      window.invalid = () =>
        createExtensionView({
          node: document.createElement('div'),
          manifest: { ...examples[0], url: 'https://example.test' },
          icon,
          notify() {},
        })
    })
    const api = (selector) => page.locator(selector).first()
    const click = (selector) => api(selector).evaluate((el) => el.click())
    const text = (selector) => api(selector).textContent()
    const active = (on) =>
      page.evaluate((value) => views.forEach((view) => view.setActive(value)), on)
    const advance = (ms) => page.clock.fastForward(ms)
    const fits = () =>
      page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.xw-root,.xw-city,.xw-timer,.xw-items,.xw-face,.xw-controls',
          ),
        ].every(
          (el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
        ),
      )
    assert.equal(await page.locator('.xw-root[inert]').count(), 3)
    await assert.rejects(() => page.evaluate(() => invalid()), /组件格式无效/)
    await active(true)
    await active(true)
    assert.deepEqual(await page.locator('.xw-city time').allTextContents(), [
      '23:59',
      '15:59',
      '10:59',
    ])
    assert.equal(await text('[role=timer]'), '45:00')
    await click('.xw-items button')
    assert.equal(await text('[role=status]'), '1 / 4')
    assert.ok(await fits())
    if (process.env.XIYU_EXTENSION_CAPTURE)
      await page.screenshot({ path: process.env.XIYU_EXTENSION_CAPTURE })
    await click('[aria-label="重置清单"]')
    assert.equal(await text('[role=status]'), '0 / 4')
    await click('.xw-start')
    await advance(5000)
    assert.equal(await text('[role=timer]'), '44:55')
    assert.ok(await api('.xw-phase').isDisabled())
    await click('.xw-start')
    await advance(55000)
    assert.equal(await text('[role=timer]'), '44:55')
    assert.equal(await text('.xw-city time'), '00:00')
    assert.match(await text('.xw-city small'), /2月1日/)
    await click('.xw-toggle')
    assert.equal(await text('.xw-city time'), '上午 12:00')
    await click('.xw-phase')
    assert.equal(await text('[role=timer]'), '10:00')
    await click('.xw-start')
    await active(false)
    await advance(121000)
    assert.equal(await text('[role=timer]'), '10:00')
    assert.equal(await text('.xw-city time'), '上午 12:00')
    await page.evaluate(() => views.forEach((view) => view.releaseIdle()))
    assert.equal(await page.locator('.xw-city').count(), 0)
    await page.evaluate(() => views.forEach((view) => view.setActive(false, true)))
    assert.equal(await text('.xw-city time'), '上午 12:02')
    assert.equal(await text('[role=timer]'), '10:00')
    await active(true)
    assert.equal(await text('[role=timer]'), '07:59')
    assert.equal(await text('.xw-city time'), '上午 12:02')
    await page.evaluate(() => document.body.classList.add('watching'))
    await advance(30000)
    assert.equal(await text('[role=timer]'), '07:59')
    await page.evaluate(() => document.body.classList.remove('watching'))
    assert.equal(await text('[role=timer]'), '07:29')
    await advance(449000)
    assert.equal(await text('[role=timer]'), '00:00')
    assert.deepEqual(await page.evaluate(() => events), ['休息时间结束'])
    await click('.xw-start')
    await advance(15000)
    await click('[aria-label="重置计时"]')
    assert.equal(await text('[role=timer]'), '10:00')
    for (const [width, height] of [
      [460, 245],
      [320, 510],
      [345, 340],
      [540, 335],
      [320, 240],
    ]) {
      await page.evaluate(
        ([w, h]) =>
          document.querySelectorAll('section').forEach((el) => {
            el.style.width = w + 'px'
            el.style.height = h + 'px'
          }),
        [width, height],
      )
      assert.ok(await fits(), width + 'x' + height)
    }
    await click('.xw-start')
    await page.evaluate(() =>
      views.forEach((v) => {
        v.destroy()
        v.destroy()
        v.setActive(true)
      }),
    )
    await advance(720000)
    assert.equal(await page.locator('.xw-root').count(), 0)
    assert.deepEqual(await page.evaluate(() => events), ['休息时间结束'])
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), [])
    assert.deepEqual(errors, [])
    console.log(
      'Extension renderer passed. Clock rollover, timer, checklist, size constraints, lifecycle and local-only behavior.',
    )
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
