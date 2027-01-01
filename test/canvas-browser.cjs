const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const app = createWorkbench().listen(0, '127.0.0.1')
  await once(app, 'listening')
  const base = 'http://127.0.0.1:' + app.address().port + '/'
  const browser = await chromium.launch()
  try {
    const p = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(base) || r.method() !== 'GET') errors.push(r.method())
    })
    p.setDefaultTimeout(4000)
    const $ = (s) => p.locator(s).first(),
      click = (s) => $(s).click(),
      key = (s) => p.keyboard.press(s)
    const box = (id) => $('[data-widget="' + id + '"]').boundingBox()
    const cmd = (id) => click('[data-cmd="' + id + '"]')
    const get = () =>
      p.evaluate(() => JSON.parse(localStorage.getItem('xiyu.workspace.v1')).profiles[0].frames)
    const open = async () => {
      await click('#layout-open')
      await $('#board-tools').waitFor()
    }
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1.6, a + ' not near ' + b)
    async function capture(name) {
      if (!process.env.XIYU_CAPTURE) return
      await p.mouse.move(0, 0)
      await p.waitForTimeout(180)
      await p.screenshot({ path: 'docs/' + name + '.png' })
    }
    async function drag(id, dx, dy, edge = '') {
      const r = await $(
        '[data-frame="' + id + '"]' + (edge ? ' [data-edge="' + edge + '"]' : ''),
      ).boundingBox()
      const scale = (await $('#desktop').boundingBox()).height / 1000
      const x = r.x + r.width / 2,
        y = r.y + r.height / 2
      await p.mouse.move(x, y)
      await p.mouse.down()
      await p.mouse.move(x + dx * scale, y + dy * scale, { steps: 5 })
      await p.mouse.up()
    }
    async function check() {
      const wrong = await p.evaluate(() => {
        const area = document.querySelector('#desktop').getBoundingClientRect()
        return [...document.querySelectorAll('[data-frame]')].flatMap((el) => {
          const name = el.dataset.frame,
            r = el.getBoundingClientRect()
          const widget = document.querySelector('[data-widget="' + name + '"]')
          const z = widget.getBoundingClientRect()
          return r.x < area.x - 1 ||
            r.y < area.y - 1 ||
            r.right > area.right + 1 ||
            r.bottom > area.bottom + 1 ||
            ['x', 'y', 'width', 'height'].some((k) => Math.abs(r[k] - z[k]) > 1.15)
            ? [name]
            : []
        })
      })
      assert.deepEqual(wrong, [])
    }
    await p.goto(base)
    await $('#plot').waitFor()
    await open()
    assert.equal(await p.locator('[data-frame]').count(), 14)
    await check()
    await cmd('snap')
    const r = await box('usage')
    await drag('usage', -83, -42, 'se')
    const small = await box('usage')
    assert.ok(small.width < r.width - 60 && small.height < r.height - 24)
    await drag('usage', 35, 21)
    assert.ok((await box('usage')).x > small.x + 24)
    await key('Control+z')
    near((await box('usage')).x, r.x)
    await cmd('redo')
    await check()
    await capture('layout-editor')
    await cmd('preview')
    assert.ok(await p.evaluate(() => document.body.classList.contains('board-preview')))
    await key('Escape')
    await cmd('save')
    await $('#board-tools').waitFor({ state: 'detached' })
    const saved = await get()
    assert.ok(
      saved.home.usage &&
        saved.home.dock &&
        saved.home.focus &&
        saved.home.music &&
        saved.home.search,
    )
    const final = await box('usage')
    await p.reload()
    await $('[data-widget="usage"]').waitFor()
    near((await box('usage')).width, final.width)
    near((await box('usage')).x, final.x)
    await click('[data-time="1"]')
    await p.waitForFunction(() => {
      const chart = document.getElementById('plot')
      return chart.querySelector('svg')?.viewBox.baseVal.width === chart.clientWidth
    })
    await key('Control+Alt+3')
    assert.equal(await $('.freeboard').count(), 0)
    await key('Control+Alt+1')
    await key('Control+Shift+l')
    await cmd('reset')
    await key('Escape')
    assert.deepEqual(await get(), saved)
    // Change each remaining scene independently. A draft must not be dispatched.
    await click('.proj')
    await $('#draft').fill('未发送的模拟草稿')
    await open()
    await check()
    await drag('graph', -42, -30, 'se')
    await drag('summary', 0, 10)
    await cmd('save')
    await $('#board-tools').waitFor({ state: 'detached' })
    assert.equal(await $('#draft').inputValue(), '未发送的模拟草稿')
    await click('[data-view="detail"]')
    await open()
    await check()
    await drag('thread', 40, 45, 'nw')
    await key('Alt+ArrowLeft')
    await key('Control+Enter')
    await $('#board-tools').waitFor({ state: 'detached' })
    assert.equal(await $('#draft').inputValue(), '未发送的模拟草稿')
    assert.ok((await get()).detail.index)
    await click('[data-act="fullscreen8"]')
    assert.equal(await $('.freeboard').count(), 0)
    await key('Escape')
    await click('[data-act="search8"]')
    await $('#threadSearch').fill('视频')
    await key('Escape')
    await open()
    await drag('composer', -20, -20)
    await key('Escape')
    assert.equal(await $('#draft').inputValue(), '未发送的模拟草稿')
    assert.equal(await $('#log8').count(), 1)
    await click('[data-act="home"]')
    await open()
    // Overlap is allowed only after a warning and explicit confirmation.
    await drag('music', -250, -265)
    await cmd('save')
    assert.equal(await $('[data-cmd="save"]').innerText(), '仍然保存')
    await cmd('undo')
    await cmd('cancel')
    for (const [width, height] of [
      [1280, 720],
      [2560, 1080],
      [1540, 1000],
    ]) {
      await p.setViewportSize({ width, height })
      await open()
      await check()
      await drag('dial', -150, -90, 'se')
      await check()
      await cmd('cancel')
    }
    await open()
    await cmd('reset')
    await cmd('save')
    const layouts = await get()
    assert.ok(!layouts.home && layouts.flow && layouts.detail)
    assert.deepEqual(errors, [])
    console.log(
      'Canvas passed: 14 home widgets, resizing, guides, preview, undo/redo, page and profile isolation, reload, overlap, reset and draft retention.',
    )
  } finally {
    await browser.close()
    await app.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
