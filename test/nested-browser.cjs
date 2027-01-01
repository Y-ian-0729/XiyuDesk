const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const origin = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const p = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  const errors = []
  p.setDefaultTimeout(5500)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (!r.url().startsWith(origin) || r.method() !== 'GET') errors.push(r.url())
  })
  const $ = (s) => p.locator(s).first(),
    click = (s) => $(s).click(),
    key = (k) => p.keyboard.press(k)
  const action = (name) => click('[data-layer-action=' + name + ']')
  const frame = (id) => $('[data-frame=' + id + ']')
  const pick = (id, add = false) => frame(id).click({ modifiers: add ? ['Control'] : [] })
  const row = (id) => $('[data-row=' + id + ']')
  const location = (id) => frame(id).evaluate((n) => parseFloat(n.style.left))
  const expected = async (...ids) =>
    assert.deepEqual(
      await p
        .locator('.frame[aria-pressed=true]')
        .evaluateAll((list) => list.map((x) => x.dataset.frame).sort()),
      ids.sort(),
    )
  const near = (x, y) => assert.ok(Math.abs(x - y) < 0.35, x + ' vs ' + y)
  const begin = async () => {
    await click('#layout-open')
    await key('l')
    await $('#board-layers').waitFor()
  }
  try {
    await p.goto(origin)
    await $('#plot').waitFor()
    await p.evaluate(() => {
      const rect = (x, y, w, h) => [x * 6.25, y * 10, w * 6.25, h * 10].map(Math.round)
      const home = {
        cards: 0,
        usage: rect(334, 110, 770, 390),
        dial: rect(1150, 110, 390, 390),
        calendar: rect(334, 536, 320, 320),
        tasks: rect(676, 554, 342, 294),
        notes: rect(1130, 578, 400, 262),
      }
      localStorage.setItem(
        'xiyu.workspace.v1',
        JSON.stringify({ version: 1, profiles: [{ frames: { home } }] }),
      )
    })
    await p.reload()
    await $('#widget-notes textarea').fill('嵌套测试')
    await begin()
    const r = await frame('tasks').boundingBox(),
      u = (await $('#desktop').boundingBox()).height / 1000
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + 47 * u, y, { steps: 4 })
    const guide = $('.guide.line-x')
    assert.equal(await guide.getAttribute('data-kind'), 'equal')
    assert.equal(
      await p.locator('.gap-lines:not([hidden]) i[data-axis=x]:not([hidden])').count(),
      2,
    )
    near(await location('tasks'), 721)
    assert.equal(await $('.gap-lines [data-axis=x]').getAttribute('data-gap'), '67')
    if (process.env.XIYU_CAPTURE) await p.screenshot({ path: 'artifacts/ui20/magnets.png' })
    await p.keyboard.down('Alt')
    await p.mouse.move(x + 48 * u, y)
    assert.ok(await guide.isHidden())
    assert.ok(await $('.gap-lines').isHidden())
    near(await location('tasks'), 724)
    await p.keyboard.up('Alt')
    await p.mouse.up()
    near(await location('tasks'), 721)
    assert.ok(await guide.isHidden())
    await pick('calendar')
    await pick('tasks', true)
    await key('Control+g')
    await pick('notes', true)
    await key('Control+g')
    await pick('dial', true)
    await key('Control+g')
    await action('front')
    await expected('calendar', 'tasks', 'notes', 'dial')
    assert.equal(await row('calendar').getAttribute('data-path'), '3/2/1')
    assert.equal(await row('notes').getAttribute('data-path'), '3/2')
    assert.equal(await row('dial').getAttribute('data-path'), '3')
    await row('calendar').locator('[data-pick]').click()
    await action('enter')
    await expected('calendar', 'tasks', 'notes')
    await action('enter')
    await expected('calendar', 'tasks')
    await action('enter')
    await expected('calendar')
    await key('ArrowRight')
    near(await location('calendar'), 335)
    near(await location('tasks'), 721)
    await key('Control+a')
    await expected('calendar', 'tasks')
    await action('leave')
    await expected('calendar', 'tasks')
    await key('Escape')
    await expected('calendar', 'tasks', 'notes')
    await action('leave')
    await expected('calendar', 'tasks', 'notes', 'dial')
    await action('ungroup')
    assert.equal(await row('calendar').getAttribute('data-path'), '2/1')
    await key('Control+z')
    assert.equal(await row('calendar').getAttribute('data-path'), '3/2/1')
    await click('[data-cmd=save]')
    await $('#board-tools').waitFor({ state: 'detached' })
    await p.reload()
    assert.equal(await $('#widget-notes textarea').inputValue(), '嵌套测试')
    await begin()
    await pick('calendar')
    await expected('calendar', 'tasks', 'notes', 'dial')
    await action('enter')
    await expected('calendar', 'tasks', 'notes')
    await p.setViewportSize({ width: 1024, height: 768 })
    assert.ok(await $('#board-layers').evaluate((el) => el.scrollWidth <= el.clientWidth))
    if (process.env.XIYU_CAPTURE) await p.screenshot({ path: 'artifacts/ui20/nested.png' })
    await key('Control+Shift+g')
    await pick('calendar')
    await expected('calendar', 'tasks')
    await action('leave')
    await expected('calendar', 'tasks', 'notes', 'dial')
    await click('[data-cmd=cancel]')
    assert.deepEqual(errors, [])
    console.log(
      'Nested groups passed: smart spacing, Alt bypass, three levels, branch navigation, independent edits, undo, reload and narrow view.',
    )
  } finally {
    await browser.close()
    await host.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
