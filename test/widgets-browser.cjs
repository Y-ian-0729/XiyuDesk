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
    p.setDefaultTimeout(4500)
    const $ = (s) => p.locator(s).first(),
      click = (s) => $(s).click(),
      key = (k) => p.keyboard.press(k)
    const toggle = (id) => click('[data-toggle="' + id + '"]'),
      cmd = (id) => click('[data-cmd="' + id + '"]')
    const visible = (s) => $(s).isVisible(),
      saved = () => p.evaluate(() => localStorage.getItem('xiyu.workspace.v1'))
    const check = async () => {
      const hits = await p
        .locator('.frame.hit')
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.frame))
      assert.deepEqual(hits, [], JSON.stringify(hits))
      assert.equal(await $('.board-warn').textContent(), '')
      const over = await p.evaluate(() =>
        [...document.querySelectorAll('[data-frame]')]
          .filter((n) => {
            const r = n.getBoundingClientRect(),
              root = document.querySelector('#desktop').getBoundingClientRect()
            const widget = document
              .querySelector('[data-widget="' + n.dataset.frame + '"]')
              .getBoundingClientRect()
            return (
              r.x < root.left - 1 ||
              r.y < root.top - 1 ||
              r.right > root.right + 1 ||
              r.bottom > root.bottom + 1 ||
              ['left', 'top', 'width', 'height'].some((k) => Math.abs(r[k] - widget[k]) > 1.3)
            )
          })
          .map((n) => n.dataset.frame),
      )
      assert.deepEqual(over, [])
    }
    const capture = async (name) => {
      if (!process.env.XIYU_CAPTURE) return
      await p.mouse.move(0, 0)
      await p.waitForTimeout(160)
      await p.screenshot({ path: 'docs/' + name + '.png' })
    }
    const open = async () => {
      await click('#widgets-open')
      await $('#widget-library').waitFor()
    }
    await p.goto(base)
    await $('#plot').waitFor()
    assert.equal(await visible('.utility-card'), false)
    await open()
    assert.equal(await p.locator('.shelf-entry').count(), 12)
    for (const selector of ['[data-toggle=calendar]', '[data-toggle=tasks]', '[data-toggle=notes]'])
      await click(selector)
    await $('#widget-notes textarea').waitFor()
    await check()
    await cmd('undo')
    assert.equal(await visible('#widget-notes'), false)
    await cmd('redo')
    await click('[data-tab=base]')
    await toggle('dial')
    assert.equal(await visible('.orbits'), false)
    await toggle('dial')
    await cmd('arrange')
    await check()
    await cmd('save')
    const note = '#widget-notes textarea'
    await $(note).fill('评审时确认标题和交互细节')
    await click('.memo-tabs button:nth-child(2)')
    const literal = '<b>仅本机</b>'
    await $(note).fill(literal)
    await key('Control+Enter')
    await $('.plan-input').fill('确认发布清单')
    await key('Enter')
    await $('.plan-row').waitFor()
    await p.reload()
    await $(note).waitFor()
    assert.equal(await $(note).inputValue(), literal)
    assert.match(await $('.plan-row').innerText(), /确认发布清单/)
    assert.doesNotMatch(await saved(), /确认发布清单|仅本机/)
    await click('.memo-tabs button')
    await open()
    await capture('widget-library')
    await toggle('notes')
    await click('[data-tab=active]')
    await toggle('controls')
    await cmd('save')
    await click('#widget-rescue')
    await toggle('notes')
    await click('[data-tab=base]')
    await toggle('controls')
    await cmd('arrange')
    await check()
    await cmd('save')
    assert.equal(await $(note).inputValue(), '评审时确认标题和交互细节')
    await open()
    for (const id of ['weather', 'resources', 'countdown']) await toggle(id)
    await cmd('arrange')
    await check()
    await cmd('save')
    await $('.goal-pad input[type=text]').fill('下一次发布')
    await $('.goal-pad input[type=date]').fill('2033-10-06')
    await click('.goal-pad button[type=submit]')
    await p.reload()
    await $('.goal-info').waitFor()
    assert.equal(await $('.goal-info strong').textContent(), '下一次发布')
    assert.ok(await visible('#widget-weather'))
    assert.ok(await visible('#widget-resources'))
    await capture('widget-desk')
    await click('[aria-label=编辑倒数日]')
    await click('.goal-clear')
    await click('.goal-pad [aria-label=取消编辑]')
    assert.equal(await $('.goal-info strong').textContent(), '下一次发布')
    await click('[aria-label=编辑倒数日]')
    await click('.goal-clear')
    await click('.goal-clear')
    assert.equal(await $('.goal-pad input[type=text]').inputValue(), '')
    assert.equal(
      await p.evaluate(() => JSON.parse(localStorage.getItem('xiyu.widgets.v1')).countdown),
      undefined,
    )
    await $(note).focus()
    await p.evaluate(() => window.dispatchEvent(new Event('resize')))
    assert.ok(await $(note).evaluate((el) => document.activeElement === el))
    for (const [width, height] of [
      [1280, 720],
      [1540, 1000],
      [2560, 1080],
    ]) {
      await p.setViewportSize({ width, height })
      await open()
      await cmd('arrange')
      await check()
      await key('Escape')
      assert.equal(await visible('#widget-library'), false)
      await cmd('cancel')
    }
    await click('.proj')
    await $('#draft').fill('未发送的输入')
    for (const page of ['flow', 'detail']) {
      if (page === 'detail') await click('[data-view=detail]')
      assert.equal(await visible('#widget-notes'), false)
      await open()
      for (const id of ['notes', 'calendar', 'tasks', 'weather', 'countdown', 'resources'])
        await toggle(id)
      await cmd('arrange')
      await check()
      await cmd('save')
      await $(note).focus()
      await key('Control+Enter')
      assert.equal(await $('#draft').inputValue(), '未发送的输入')
    }
    await click('[data-act=home]')
    await open()
    await click('[data-tab=active]')
    while (await p.locator('.shelf-entry').count()) await click('.shelf-entry')
    await key('ArrowRight')
    await cmd('save')
    await p.reload()
    await click('#widget-rescue')
    await toggle('notes')
    await key('Delete')
    assert.equal(await p.locator('[data-frame]').count(), 0)
    await cmd('reset')
    await cmd('save')
    assert.ok(await visible('#widgets-open'))
    assert.equal(await visible('#widget-notes'), false)
    assert.ok((await saved()).includes('detail'))
    assert.deepEqual(errors, [])
    console.log(
      'Widget library passed. Twelve utilities, independent views, layout recovery, persistence, safe drafts and offline mode.',
    )
  } finally {
    await browser.close()
    app.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
