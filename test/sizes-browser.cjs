const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { widgetSizes, fitWidgetSize } = await import('../web/widget-sizes.js')
  const extra = { id: 'extension', mw: 320, mh: 220, minW: 200, minH: 152, extra: true, base: 0 }
  const choices = widgetSizes(extra, 1540)
  assert.equal(new Set(choices.map((s) => s.w + 'x' + s.h)).size, 4)
  const busy = { extension: [1250, 780, 280, 210], left: [0, 0, 1130, 1000], hidden: 0 }
  const moved = fitWidgetSize('extension', choices[3], busy, 1540)
  assert.ok(moved[0] >= 1130 && moved[0] + moved[2] <= 1540 && moved[1] + moved[3] <= 1000)
  assert.deepEqual(busy.extension, [1250, 780, 280, 210])
  const crowded = { extension: [0, 0, 280, 210], right: [280, 0, 1260, 1000] }
  const shifted = fitWidgetSize('extension', choices[3], crowded, 1540)
  assert.deepEqual(shifted, [0, 0, choices[3].w, choices[3].h])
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
    p.setDefaultTimeout(4500)
    const $ = (s) => p.locator(s).first()
    const click = (s) => $(s).click(),
      key = (k) => p.keyboard.press(k)
    const pick = (size) => click('[data-size="' + size + '"]'),
      cmd = (id) => click('[data-cmd="' + id + '"]')
    const selected = () => $('.board-presets [aria-pressed=true]').getAttribute('data-size')
    const choose = (id) => $('#board-select').selectOption(id)
    const frame = async (id) =>
      p.evaluate((id) => {
        const area = document.querySelector('#desktop').getBoundingClientRect()
        const box = document.querySelector('[data-widget="' + id + '"]').getBoundingClientRect()
        const unit = 1000 / area.height
        return [
          (box.x - area.x) * unit,
          (box.y - area.y) * unit,
          box.width * unit,
          box.height * unit,
        ].map(Math.round)
      }, id)
    await p.goto(base)
    await $('#plot').waitFor()
    await click('#layout-open')
    await choose('dial')
    await pick('compact')
    const dial = await frame('dial')
    assert.equal(dial[2], dial[3])
    await pick('wide')
    const larger = await frame('dial')
    assert.equal(larger[2], larger[3])
    assert.ok(larger[2] > dial[2])
    await key('Control+z')
    assert.deepEqual(await frame('dial'), dial)
    assert.equal(await selected(), 'compact')
    await cmd('redo')
    assert.deepEqual(await frame('dial'), larger)
    await cmd('preview')
    assert.equal(await $('[data-size]').isVisible(), false)
    await key('4')
    await key('Escape')
    assert.deepEqual(await frame('dial'), larger)
    await cmd('reset')
    await cmd('library')
    await click('[data-toggle=notes]')
    await choose('notes')
    await $('#widget-notes textarea').waitFor()
    const cards = await frame('cards')
    await key('1')
    assert.equal(await selected(), 'compact')
    await key('2')
    const standard = await frame('notes')
    await key('3')
    const wide = await frame('notes')
    assert.equal(wide[3], standard[3])
    assert.ok(wide[2] > standard[2])
    await key('4')
    assert.equal(await selected(), 'large')
    assert.ok((await frame('notes'))[3] > standard[3])
    assert.deepEqual(await frame('cards'), cards)
    await pick('compact')
    const small = await frame('notes')
    assert.ok(small[2] < standard[2] && small[3] < standard[3])
    assert.equal(await $('.board-warn').innerText(), '')
    await cmd('save')
    await p.reload()
    await $('#widget-notes textarea').waitFor()
    assert.deepEqual(await frame('notes'), small)
    for (const [width, height] of [
      [1280, 720],
      [1920, 1080],
      [1024, 768],
    ]) {
      await p.setViewportSize({ width, height })
      await click('#widgets-open')
      await choose('notes')
      await pick('standard')
      const box = await $('.board-presets').boundingBox()
      const desk = await $('#desktop').boundingBox()
      const panel = await $('#widget-library').boundingBox()
      assert.ok(
        box.x >= 0 &&
          box.x + box.width <= panel.x + 1 &&
          box.y >= desk.y + desk.height - 1 &&
          box.y + box.height <= height + 1,
      )
      await cmd('cancel')
    }
    await click('.proj')
    await $('#draft').fill('保留模拟草稿')
    await click('#layout-open')
    await choose('composer')
    await pick('compact')
    await cmd('save')
    assert.equal(await $('#draft').inputValue(), '保留模拟草稿')
    assert.deepEqual(errors, [])
    console.log(
      'Size presets passed: selection, keyboard, undo, redo, preview, saved frames, edge fitting, aspect ratio, draft retention and narrow screens.',
    )
  } finally {
    await browser.close()
    await app.shutdown()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
