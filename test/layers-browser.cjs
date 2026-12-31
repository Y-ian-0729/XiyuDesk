const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { once } = require('node:events')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const p = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(5500)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
  })
  const $ = (s) => p.locator(s).first(),
    click = (s) => $(s).click(),
    key = (k) => p.keyboard.press(k),
    frame = (id) => '[data-frame=' + id + ']',
    act = (id) => click('[data-layer-action=' + id + ']'),
    cmd = (id) => click('[data-cmd=' + id + ']'),
    pick = (id, add = false) => $(frame(id)).click({ modifiers: add ? ['Control'] : [] })
  const chosen = () =>
    p
      .locator('.frame[aria-pressed=true]')
      .evaluateAll((rows) => rows.map((el) => el.dataset.frame).sort())
  const read = (id) =>
    p.evaluate((id) => {
      const el = document.querySelector('[data-frame="' + id + '"]')
      return ['left', 'top', 'width', 'height'].map((k) => parseFloat(el.style[k]))
    }, id)
  const three = ['calendar', 'tasks', 'notes']
  const boxes = () => Promise.all(three.map(read))
  const assertNear = (a, b) => assert.ok(Math.abs(a - b) < 0.4, a + ' vs ' + b)
  const all = async () => assert.deepEqual(await chosen(), [...three].sort())
  const forms = () =>
    p.evaluate(() => JSON.parse(localStorage.getItem('xiyu.workspace.v2')).profiles[0].forms.home)
  async function drag(sel, dx, dy) {
    const r = await $(sel).boundingBox()
    const u = (await $('#desktop').boundingBox()).height / 1000
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + dx * u, y + dy * u, { steps: 6 })
    await p.mouse.up()
  }
  try {
    await p.goto(url)
    await $('#plot').waitFor()
    await p.evaluate(() => {
      const rect = (x, y, w, h) =>
        [(x * 10000) / 1600, y * 10, (w * 10000) / 1600, h * 10].map(Math.round)
      localStorage.setItem(
        'xiyu.workspace.v1',
        JSON.stringify({
          version: 1,
          profiles: [
            {
              frames: {
                home: {
                  cards: 0,
                  usage: rect(334, 110, 770, 390),
                  dial: rect(1150, 110, 390, 390),
                  calendar: rect(334, 536, 320, 320),
                  tasks: rect(676, 554, 342, 294),
                  notes: rect(1130, 578, 400, 262),
                },
              },
            },
          ],
        }),
      )
    })
    await p.reload()
    await $('#widget-notes textarea').fill('多选保留正文')
    await click('#layout-open')
    await key('l')
    await $('#board-layers').waitFor()
    const originals = await boxes()
    await pick('notes')
    await pick('tasks', true)
    await pick('calendar', true)
    await all()
    await act('size')
    await all()
    for (const r of await boxes()) {
      assertNear(r[2], 320)
      assertNear(r[3], 320)
    }
    await act('top')
    await act('distributeX')
    let aligned = await boxes()
    const [a, b, c] = aligned
    assertNear(a[1], b[1])
    assertNear(b[1], c[1])
    assertNear(b[0] - a[0] - a[2], c[0] - b[0] - b[2])
    await key('Control+z')
    assertNear((await read('tasks'))[0], originals[1][0])
    await key('Control+y')
    await key('Control+g')
    await all()
    assert.ok(await $('[data-layer-action=size]').isDisabled())
    await cmd('snap')
    await drag(frame('tasks'), 20, 8)
    for (const [i, r] of (await boxes()).entries()) {
      assertNear(r[0] - aligned[i][0], 20)
      assertNear(r[1] - aligned[i][1], 8)
    }
    await drag('.cluster [data-edge=se]', -105, -25)
    const smaller = await boxes()
    for (const [i, r] of smaller.entries()) {
      assert.ok(r[2] < aligned[i][2] - 20)
      assertNear(r[2] / r[3], 1)
    }
    await key('Control+z')
    await act('front')
    await act('lock')
    const pinned = await boxes()
    await drag(frame('calendar'), -40, -110)
    await key('Delete')
    await key('Alt+ArrowRight')
    assert.deepEqual(await boxes(), pinned)
    await cmd('arrange')
    assert.deepEqual(await boxes(), pinned)
    await cmd('undo')
    await cmd('inspect')
    const lead = await $('#board-select').inputValue()
    await click('#frame-inspector [data-target=single]')
    await click('#frame-inspector [data-material=mist]')
    await $('#frame-inspector [data-track=opacity]').press('ArrowLeft')
    for (const id of three) {
      const face = $('[data-widget=' + id + ']')
      assert.equal(await face.getAttribute('data-material'), id === lead ? 'mist' : 'auto')
      assert.equal(
        await face.evaluate((el) => getComputedStyle(el).opacity),
        id === lead ? '0.99' : '1',
      )
    }
    await click('#frame-inspector [data-target=all]')
    assert.equal(
      await $('#frame-inspector [data-track=opacity]').getAttribute('aria-valuetext'),
      '混合',
    )
    await $('#frame-inspector [data-track=opacity]').press('End')
    await click('#frame-inspector [data-material=glass]')
    await $('#frame-inspector [data-track=opacity]').press('ArrowLeft')
    assert.ok(await $('#frame-inspector [data-field=x]').isDisabled())
    for (const id of three) {
      const face = $('[data-surface=' + id + ']')
      assert.equal(await face.getAttribute('data-material'), 'glass')
      assert.equal(await face.evaluate((el) => getComputedStyle(el).opacity), '0.99')
      const order = await p.evaluate((id) => {
        const z = (s) => Number(getComputedStyle(document.querySelector(s)).zIndex)
        return [
          z('[data-surface="' + id + '"]'),
          z('[data-widget="' + id + '"]'),
          z('[data-widget=usage]'),
        ]
      }, id)
      assert.equal(order[0] + 1, order[1])
      assert.ok(order[0] > order[2])
    }
    await cmd('save')
    await $('#board-tools').waitFor({ state: 'detached' })
    const saved = await forms()
    for (const id of three) {
      assert.equal(saved[id].locked, true)
      assert.equal(saved[id].group, saved.calendar.group)
      assert.equal(saved[id].material, 'glass')
      assert.equal(saved[id].opacity, 99)
    }
    await p.reload()
    assert.equal(await $('#widget-notes textarea').inputValue(), '多选保留正文')
    await click('#layout-open')
    await pick('calendar')
    await all()
    await key('k')
    await key('Control+Shift+g')
    await pick('notes')
    assert.deepEqual(await chosen(), ['notes'])
    await key('l')
    await act('back')
    assert.equal(await $('[data-row]:last-child').getAttribute('data-row'), 'notes')
    await act('up')
    assert.equal(await $('[data-row]:nth-last-child(2)').getAttribute('data-row'), 'notes')
    await act('front')
    assert.equal(await $('.ly-list [data-row]').getAttribute('data-row'), 'notes')
    const rows = p.locator('.ly-list [data-row]')
    await rows.nth(0).dragTo(rows.nth(2), { targetPosition: { x: 10, y: 30 } })
    assert.equal(await rows.nth(2).getAttribute('data-row'), 'notes')
    await act('front')
    await act('multi')
    await click('[data-row=tasks] [data-pick]')
    assert.deepEqual(await chosen(), ['notes', 'tasks'])
    await act('multi')
    await cmd('preview')
    assert.ok(await $('#board-layers').isHidden())
    await key('Escape')
    await $('#board-layers').waitFor()
    await act('close')
    const desktop = await $('#desktop').boundingBox()
    const point = (x, y, opts) =>
      p.mouse.move(
        desktop.x + (desktop.height * x) / 1000,
        desktop.y + (desktop.height * y) / 1000,
        opts,
      )
    await point(325, 522)
    await p.mouse.down()
    await point(1490, 849, { steps: 10 })
    await p.mouse.up()
    await all()
    await key('Control+a')
    assert.equal((await chosen()).length, await p.locator('.frame').count())
    await cmd('cancel')
    assert.deepEqual(await forms(), saved)
    await key('Alt+q')
    await click('[data-peek=notes]')
    assert.equal(await $('#widget-notes').evaluate((el) => getComputedStyle(el).opacity), '1')
    await key('Escape')
    assert.deepEqual(errors, [])
    console.log(
      'Layers passed: multi-select, marquee, groups, matching, alignment, distribution, block drag and resize, lock, stack order, shared material, preview, undo, reload, content and Peek.',
    )
  } catch (e) {
    console.error(
      errors,
      await chosen(),
      (await $('.ly-hint').count()) ? await $('.ly-hint').innerText() : '',
    )
    if (process.env.XIYU_CAPTURE) await p.screenshot({ path: 'artifacts/ui19/layers-error.png' })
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
