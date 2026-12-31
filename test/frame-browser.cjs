const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  const errors = []
  page.setDefaultTimeout(4500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
  })
  const $ = (s) => page.locator(s).first(),
    click = (s) => $(s).click(),
    cmd = (k) => click('[data-cmd=' + k + ']')
  const fr = (k) => click('#frame-inspector [data-fr=' + k + ']')
  const key = (k) => page.keyboard.press(k)
  const field = async (k, v) => {
    const el = $('#frame-inspector [data-field=' + k + ']')
    await el.fill(String(v))
    await el.press('Enter')
  }
  const box = async (id) =>
    page.evaluate((id) => {
      const parent = document.querySelector('#desktop').getBoundingClientRect(),
        u = 1000 / parent.height
      const target =
        document.querySelector('[data-frame="' + id + '"]') ||
        document.querySelector('[data-surface="' + id + '"]') ||
        document.querySelector('[data-widget="' + id + '"]')
      const rect = target.getBoundingClientRect()
      return [(rect.x - parent.x) * u, (rect.y - parent.y) * u, rect.width * u, rect.height * u]
    }, id)
  const choose = (id) => $('#board-select').selectOption(id)
  const near = (a, b, d = 0.4) => assert.ok(Math.abs(a - b) < d, a + ' should be near ' + b)
  const saved = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('xiyu.workspace.v2'))?.profiles[0])
  const drag = async (id, edge, dx, dy) => {
    const grip = await $('[data-frame=' + id + '] [data-edge=' + edge + ']').boundingBox()
    const x = grip.x + grip.width / 2,
      y = grip.y + grip.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 6 })
    await page.mouse.up()
  }
  const save = async () => {
    await cmd('save')
    if (await $('[data-cmd=save]').isVisible()) {
      assert.equal(await $('[data-cmd=save]').innerText(), '仍然保存')
      await cmd('save')
    }
    await $('#board-tools').waitFor({ state: 'detached' })
  }
  try {
    await page.goto(url)
    await $('#plot').waitFor()
    await click('#layout-open')
    await save()
    const legacy = () => page.evaluate(() => localStorage.getItem('xiyu.workspace.v1'))
    const original = await legacy()
    assert.ok(original)
    await click('#widgets-open')
    await click('[data-toggle=notes]')
    await choose('notes')
    await cmd('inspect')
    assert.ok(!(await $('#widget-library').isVisible()))
    await field('x', 390)
    await field('y', 302)
    await field('w', 360)
    await field('h', 240)
    let rect = await box('notes')
    assert.deepEqual(rect.map(Math.round), [390, 302, 360, 240])
    await field('scale', 120)
    rect = await box('notes')
    assert.deepEqual(rect.map(Math.round), [354, 278, 432, 288])
    await fr('lock')
    await field('w', 480)
    near((await box('notes'))[3], 320)
    await drag('notes', 'nw', -39, -20)
    rect = await box('notes')
    near(rect[2] / rect[3], 1.5, 0.001)
    near(rect[0] + rect[2], 834)
    await key('Control+z')
    near((await box('notes'))[2], 480)
    await fr('lock')
    await page.keyboard.down('Shift')
    await drag('notes', 's', 0, 34)
    await page.keyboard.up('Shift')
    rect = await box('notes')
    near(rect[2] / rect[3], 1.5, 0.001)
    assert.ok(rect[3] > 340)
    await click('#frame-inspector [data-shape=circle]')
    await click('#frame-inspector [data-align="8"]')
    rect = await box('notes')
    near(rect[2], rect[3])
    near(rect[0] + rect[2], 1600)
    near(rect[1] + rect[3], 1000)
    await page.setViewportSize({ width: 1024, height: 768 })
    await page.waitForFunction(() => document.querySelector('#desktop').offsetWidth === 1540)
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.waitForFunction(() => document.querySelector('#desktop').offsetWidth === 1600)
    near((await box('notes'))[2], rect[2])
    await fr('copy')
    await choose('usage')
    await fr('paste')
    rect = await box('usage')
    near(rect[2], rect[3])
    await fr('reset')
    assert.equal(await $('[data-surface=usage]').count(), 0)
    await choose('notes')
    await cmd('preview')
    assert.equal(await $('#frame-inspector').isVisible(), false)
    await key('Escape')
    assert.ok(await $('#frame-inspector').isVisible())
    await page.setViewportSize({ width: 1024, height: 768 })
    await page.waitForFunction(() => document.querySelector('#desktop').offsetWidth === 1540)
    rect = await box('notes')
    near(rect[0] + rect[2], 1540)
    near(rect[1] + rect[3], 1000)
    await cmd('undo')
    assert.equal(await $('[data-surface=usage]').count(), 1)
    await cmd('redo')
    assert.equal(await $('[data-surface=usage]').count(), 0)
    await click('#frame-inspector [data-shape=round]')
    await click('#frame-inspector [data-aspect="17778"]')
    await click('#frame-inspector [data-fit=contain]')
    const range = $('#frame-inspector [data-track=radius]')
    await range.press('Home')
    await range.press('ArrowRight')
    await $('#frame-inspector [data-track=zoom]').press('ArrowLeft')
    await click('#frame-inspector [data-align="4"]')
    await save()
    const state = await saved()
    assert.deepEqual(state.forms.home.notes, {
      fit: 'contain',
      shape: 'custom',
      ratio: 17778,
      radius: 1,
      zoom: 99,
    })
    assert.equal(await legacy(), original)
    await page.reload()
    await $('[data-surface=notes]').waitFor()
    rect = await box('notes')
    near(rect[2] / rect[3], 1.7778, 0.001)
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.waitForTimeout(180)
    rect = await box('notes')
    near(rect[2] / rect[3], 1.7778, 0.001)
    await key('Alt+q')
    await click('[data-peek=notes]')
    await $('#utility-peek textarea').fill('保留组件正文')
    await key('Escape')
    await click('#layout-open')
    // Centering deliberately overlaps the usage chart. Select the underlying
    // frame from the list to bring its handles to the front before opening it.
    await choose('notes')
    await $('[data-frame=notes]').dblclick()
    await $('#frame-inspector').waitFor()
    await click('#frame-inspector [data-aspect="0"]')
    await field('w', 162)
    await field('h', 144)
    await field('x', 380)
    await field('y', 130)
    const undisturbed = await box('usage')
    await fr('avoid')
    assert.ok(!(await $('[data-frame=notes]').evaluate((el) => el.classList.contains('hit'))))
    assert.deepEqual(await box('usage'), undisturbed)
    await cmd('reset')
    await cmd('cancel')
    assert.deepEqual(await saved(), state)
    assert.equal(await $('#widget-notes textarea').inputValue(), '保留组件正文')
    await click('#layout-open')
    await cmd('reset')
    await save()
    assert.equal((await saved()).forms.home, undefined)
    assert.equal(await $('.frame-surface').count(), 0)
    await click('.proj')
    await $('#draft').fill('未发出的内容')
    await click('#layout-open')
    await choose('composer')
    await key('p')
    await click('#frame-inspector [data-shape=pill]')
    await save()
    assert.equal(await $('#draft').inputValue(), '未发出的内容')
    assert.equal((await saved()).forms.flow.composer.shape, 'pill')
    await click('[data-act=home]')
    await click('#market-open')
    await click('[data-market=import]')
    await $('#market-file').setInputFiles(require.resolve('../docs/examples/tide-studio.xiyu.json'))
    await click('[data-market=apply]')
    await $('[data-surface=calendar]').waitFor()
    for (const [width, height] of [
      [1280, 720],
      [1024, 768],
      [1920, 1080],
      [2560, 1080],
    ]) {
      await page.setViewportSize({ width, height })
      await click('#layout-open')
      const cal = await box('calendar')
      near(cal[2], cal[3])
      assert.deepEqual(
        await page.locator('.frame.hit').evaluateAll((rows) => rows.map((el) => el.dataset.frame)),
        [],
      )
      await cmd('cancel')
    }
    await page.reload()
    await $('[data-surface=calendar]').waitFor()
    assert.equal((await saved()).forms.home.dial.shape, 'circle')
    const previous = await saved()
    await click('#market-open')
    await click('[data-market=import]')
    await $('#market-file').setInputFiles(require.resolve('../docs/examples/tidal-layers.xiyu.json'))
    await click('[data-market=apply]')
    await $('[data-widget=usage][data-material=ink]').waitFor()
    const applied = (await saved()).forms.home
    assert.equal(applied.usage.locked, true)
    assert.equal(applied.tasks.opacity, 95)
    for (const id of ['calendar', 'tasks', 'notes']) assert.equal(applied[id].group, 1)
    await click('#theme-undo')
    await $('#theme-undo').waitFor({ state: 'detached' })
    assert.deepEqual(await saved(), previous)
    assert.equal(await $('#widget-notes textarea').inputValue(), '保留组件正文')
    assert.deepEqual(errors, [])
    console.log(
      'Inspector passed: precise coordinates, scale, locking, Shift, anchor, appearance copy, undo across displays, reload, peek, reset and draft isolation.',
    )
  } catch (e) {
    console.error(errors)
    throw e
  } finally {
    await browser.close()
    await host.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
