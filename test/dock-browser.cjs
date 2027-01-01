const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')

// Hit testing uses visual coordinates. Cover zoomed desktop coordinates, a
// manually placed shelf, reduced motion and the old persisted Dock schema.
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const ticket = '7'.repeat(64)
  const server = createWorkbench({ desktopToken: ticket }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/'
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'no-preference',
    })
    const errors = []
    page.setDefaultTimeout(5400)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (r.method() !== 'GET' || !r.url().startsWith(base)) errors.push(r.url())
    })
    const $ = (s) => page.locator(s)
    const click = (s) => $(s).click()
    const key = (k) => page.keyboard.press(k)
    const wait = () => page.waitForTimeout(230)
    const tray = $('#dock')
    const icons = $('#dock .appIcon')
    const keyAt = (i) => icons.nth(i).getAttribute('data-app')
    const current = () => $('#dock [data-aim]').getAttribute('data-app')
    const focus = () => page.evaluate(() => document.activeElement.dataset.app)
    const dot = (id) =>
      $('#dock [data-app="' + id + '"]').evaluate(
        (el) => getComputedStyle(el, '::after').content !== 'none',
      )
    const stationary = async () => {
      await page.mouse.move(2, 2)
      await wait()
      assert.equal(await $('#dock [data-aim]').count(), 0)
    }
    const measure = () =>
      icons.evaluateAll((buttons) =>
        buttons.map((b) => {
          const rect = b.querySelector('.app-art').getBoundingClientRect()
          return {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
            w: rect.width,
            left: rect.left,
            right: rect.right,
            top: rect.top,
          }
        }),
      )
    const hover = async ({ x, y }) => {
      await page.mouse.move(x, y)
      await wait()
      return measure()
    }
    const picture = async (name) => {
      if (!process.env.XIYU_CAPTURE) return
      const r = await tray.boundingBox()
      await page.screenshot({
        path: 'artifacts/ui18/' + name + '.png',
        clip: {
          x: Math.floor(r.x) - 120,
          y: Math.floor(r.y) - 120,
          width: Math.ceil(r.width) + 240,
          height: Math.ceil(r.height) + 140,
        },
      })
    }
    await page.goto(base)
    await $('#plot').waitFor()
    assert.ok(await dot('1'))
    assert.ok(!(await dot('3')))
    const rest = await measure()
    const box = await tray.boundingBox()
    await picture('dock-rest')
    const wave = await hover(rest[3])
    assert.equal(await current(), '3')
    assert.equal(
      await $('#dock [data-aim]').evaluate((el) => getComputedStyle(el, '::before').content),
      '"项目对话"',
    )
    assert.ok(wave[3].w > rest[3].w * 1.5)
    assert.ok(wave[2].w > wave[1].w && wave[2].w < wave[3].w)
    assert.ok(wave[2].x < rest[2].x && wave[4].x > rest[4].x)
    assert.ok(Math.abs(wave[3].x - rest[3].x) < 1)
    assert.deepEqual(await tray.boundingBox(), box)
    await picture('dock-wave')
    await page.mouse.click(wave[3].x, wave[3].top + 7)
    await $('#draft').waitFor()
    assert.ok(await dot('3'))
    assert.ok(!(await dot('1')))
    await $('#draft').fill('原来的内容')
    await stationary()
    await icons.first().focus()
    await key('End')
    await wait()
    assert.equal(await focus(), '8')
    assert.equal(await current(), '8')
    await key('Home')
    await key('ArrowRight')
    assert.equal(await focus(), '1')
    await key('Alt+End')
    assert.equal(await keyAt(-1), '1')
    assert.equal(await focus(), '1')
    await key('Alt+ArrowLeft')
    assert.equal(await keyAt(-2), '1')
    await key('Escape')
    assert.equal(await $('#draft').inputValue(), '原来的内容')
    await click('#dock [data-app="0"]')
    await $('[data-dock-lens]').selectOption('3')
    await key('Escape')
    assert.equal(await $('#draft').inputValue(), '原来的内容')
    await page.reload()
    await tray.waitFor()
    assert.equal(await keyAt(-2), '1')
    const boosted = await hover((await measure())[3])
    assert.ok(boosted[3].w > rest[3].w * 1.8)
    await stationary()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.deepEqual(await hover(rest[1]), rest)
    assert.equal(await current(), '2')
    await stationary()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await click('#dock [data-app="0"]')
    assert.equal(await $('[data-dock-lens]').inputValue(), '3')
    await $('[data-dock-lens]').selectOption('0')
    await key('Escape')
    assert.deepEqual(await hover(rest[3]), rest)
    await stationary()
    await click('#dock [data-app="0"]')
    await $('[data-reset]').click()
    assert.equal(await $('[data-dock-lens]').inputValue(), '2')
    await key('Escape')
    await page.evaluate(() =>
      localStorage.setItem('xiyu.dock.v1', JSON.stringify({ order: ['0'], groups: {} })),
    )
    await page.reload()
    await tray.waitFor()
    assert.equal(await icons.count(), 1)
    assert.ok((await hover((await measure())[0]))[0].w > rest[0].w * 1.5)
    // Simulate a full 13-slot Windows shelf. No real applications are read or opened.
    await page.addInitScript((ticket) => {
      const events = new EventTarget()
      window.chrome ??= {}
      const apps = Array.from({ length: 7 }, (_, i) => ({
        id: String(i + 1).repeat(64),
        name: '试用软件 ' + i,
        category: '办公学习',
      }))
      const order = ['0', '1', '2', '3', '7', '8', ...apps.map((a) => a.id)]
      window.nativeMethods = []
      window.chrome.webview = {
        addEventListener: (k, fn) => events.addEventListener(k, fn),
        postMessage({ ticket: token, method, id }) {
          if (token !== ticket) throw new Error('invalid ticket')
          nativeMethods.push(method)
          const result =
            method === 'dock.load'
              ? { order, groups: {}, magnify: 3 }
              : method === 'apps.list'
                ? apps
                : method === 'background.load'
                  ? 'auto'
                  : null
          queueMicrotask(() =>
            events.dispatchEvent(new MessageEvent('message', { data: { id, result } })),
          )
        },
      }
    }, ticket)
    await page.reload()
    await $('#dock button:nth-child(13)').waitFor()
    for (const [width, height] of [
      [1280, 720],
      [1600, 1000],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width, height })
      await stationary()
      const before = await measure()
      for (const n of [12, 0, 6]) {
        const after = await hover(before[n])
        assert.equal(await current(), await keyAt(n))
        assert.ok(after[n].w > before[n].w * 1.8)
        assert.ok(after.every((r, i) => i === 0 || r.left > after[i - 1].right))
        assert.deepEqual(
          await page.evaluate(
            ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-app]')?.dataset.app,
            before[n],
          ),
          await keyAt(n),
        )
      }
    }
    await stationary()
    // Activate the layout renderer before simulating a custom dock position.
    await key('Alt+q')
    await $('#utility-peek[open]').waitFor()
    await key('Escape')
    await stationary()
    await page.evaluate(() => {
      const root = document.querySelector('#desktop')
      const node = document.querySelector('#dock')
      root.classList.add('freeboard')
      node.dataset.widget = 'dock'
      node.style.cssText = '--fx:0px;--fy:0px;--fw:812px;--fh:76px;--fz:1'
    })
    const placed = await measure()
    const outer = await hover(placed[0])
    const frame = await $('#desktop').boundingBox()
    assert.ok(outer[0].left >= frame.x - 1 && outer[0].top >= frame.y - 1)
    assert.equal(await tray.getAttribute('data-below'), '')
    await stationary()
    await tray.evaluate((el) => el.style.setProperty('--fy', '900px'))
    // When docked against the edge an unbounded wave can accidentally
    // place a neighbor under the pointer even though its label did not move.
    const edge = (await measure())[3]
    const point = { x: edge.left + 6, y: edge.y }
    await hover(point)
    const hit = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-app]')?.dataset.app,
      point,
    )
    assert.equal(hit, await keyAt(3))
    assert.equal(hit, await current())
    assert.ok(!(await page.evaluate(() => nativeMethods.includes('apps.launch'))))
    assert.deepEqual(errors, [])
    console.log(
      'Dock passed: variable magnification, hit testing, keyboard order, persisted settings, old layouts, reduced motion, 13 slots and free placement.',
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
