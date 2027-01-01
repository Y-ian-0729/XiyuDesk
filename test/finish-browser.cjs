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
    locale: 'zh-CN',
    viewport: { width: 1600, height: 1000 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(5000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
  })
  const $ = (s) => p.locator(s).first()
  const click = (s) => $(s).click()
  const cmd = (k) => click('[data-cmd=' + k + ']')
  const inspect = (s) => $('#frame-inspector ' + s)
  const pick = (id) => $('#board-select').selectOption(id)
  const enter = async (s, v) => {
    const t = inspect(s)
    await t.fill(String(v))
    await t.press('Enter')
  }
  const turn = (n) => inspect('[data-turn="' + n + '"]').click()
  const track = (k) => inspect('[data-track=' + k + ']')
  const face = (id) => $('[data-surface=' + id + ']')
  const angle = (id) =>
    $('[data-widget=' + id + ']').evaluate(
      (el) => Number.parseFloat(el.style.getPropertyValue('--frame-angle')) || 0,
    )
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.2, a + ' / ' + b)
  async function bounds(deg) {
    const frame = await $('[data-frame=notes]').boundingBox()
    for (const node of [face('notes'), $('#widget-notes')]) {
      const r = await node.boundingBox()
      near(frame.x + frame.width / 2, r.x + r.width / 2)
      near(frame.y + frame.height / 2, r.y + r.height / 2)
      assert.ok(r.width <= frame.width + 0.5 && r.height <= frame.height + 0.5)
      const a = await node.evaluate((el) => {
        const m = new DOMMatrix(getComputedStyle(el).transform)
        return (Math.atan2(m.b, m.a) * 180) / Math.PI
      })
      near(a, deg)
    }
  }
  const save = async () => {
    await cmd('save')
    if (await $('[data-cmd=save]').isVisible()) await cmd('save')
    await $('#board-tools').waitFor({ state: 'detached' })
  }
  const shot = async (name) => {
    if (!process.env.XIYU_CAPTURE) return
    await p.mouse.move(0, 0)
    await p.screenshot({ path: 'artifacts/ui20/finish-' + name + '.png' })
  }
  try {
    await p.goto(url)
    await $('#plot').waitFor()
    await p.evaluate(() =>
      localStorage.setItem(
        'xiyu.workspace.v1',
        JSON.stringify({
          version: 1,
          profiles: [
            {
              frames: {
                home: {
                  cards: 0,
                  usage: [2062, 1080, 4520, 3920],
                  dial: [6800, 1080, 2700, 3920],
                  tasks: [2100, 5400, 3210, 3000],
                  notes: [5550, 5400, 3920, 3000],
                },
              },
            },
          ],
        }),
      ),
    )
    await p.reload()
    await $('#widget-notes textarea').fill('独立旋转，保留正文')
    await click('#layout-open')
    await pick('notes')
    await cmd('inspect')
    await inspect('[data-material=glass]').click()
    await turn(90)
    await bounds(90)
    await turn(90)
    assert.equal(await angle('notes'), 180)
    await turn(90)
    await bounds(-90)
    await turn(0)
    await enter('[data-field=rotate]', -18)
    await bounds(-18)
    await track('rotate').press('ArrowRight')
    await bounds(-17)
    await cmd('undo')
    await bounds(-18)
    await enter('[data-field=rotate]', -6)
    await enter('[data-hex=strokeColor]', 'ffac55')
    assert.equal(await track('stroke').inputValue(), '2')
    await track('stroke').press('ArrowRight')
    await inspect('[data-preset=glow]').click()
    await cmd('undo')
    assert.equal(await track('shadow').getAttribute('aria-valuetext'), '跟随')
    await cmd('redo')
    assert.equal(await track('shadow').inputValue(), '50')
    await track('offsetX').press('ArrowLeft')
    await track('offsetY').press('ArrowRight')
    await track('blur').press('ArrowRight')
    await enter('[data-hex=shadowColor]', '#3cc6db')
    const [border, color, shadow] = await face('notes').evaluate((el) => {
      const c = getComputedStyle(el)
      return [c.borderWidth, c.borderColor, c.boxShadow]
    })
    assert.equal(border, '3px')
    assert.equal(color, 'rgb(255, 172, 85)')
    assert.match(shadow, /60, 198, 219/)
    assert.match(shadow, /-1px 1px 35px/)
    await inspect('[data-jump=finish]').click()
    await shot('effect')
    await inspect('[data-jump=geometry]').click()
    await shot('rotate')
    await p.keyboard.press('k')
    assert.ok(await track('rotate').isDisabled())
    assert.ok(await track('shadow').isEnabled())
    await inspect('[data-preset=off]').click()
    assert.equal(await face('notes').evaluate((el) => getComputedStyle(el).boxShadow), 'none')
    await cmd('undo')
    await p.keyboard.press('k')
    await inspect('[data-fr=copy]').click()
    await pick('tasks')
    await inspect('[data-fr=paste]').click()
    assert.equal(await angle('tasks'), -6)
    assert.equal(await face('tasks').evaluate((el) => getComputedStyle(el).boxShadow), shadow)
    await inspect('[data-native=shadow]').click()
    assert.equal(await face('tasks').evaluate((el) => el.style.boxShadow), '')
    await cmd('undo')
    assert.equal(await face('tasks').evaluate((el) => getComputedStyle(el).boxShadow), shadow)
    await pick('notes')
    await $('[data-frame=tasks]').click({ modifiers: ['Control'] })
    await track('stroke').press('ArrowRight')
    for (const id of ['tasks', 'notes'])
      assert.equal(await face(id).evaluate((el) => el.style.borderWidth), '4px')
    await inspect('[data-target=single]').click()
    await track('stroke').press('ArrowLeft')
    assert.equal(await face('notes').evaluate((el) => el.style.borderWidth), '4px')
    assert.equal(await face('tasks').evaluate((el) => el.style.borderWidth), '3px')
    await p.setViewportSize({ width: 860, height: 600 })
    for (const target of ['geometry', 'finish', 'rim', 'shadow', 'condition']) {
      await inspect('[data-jump=' + target + ']').click()
      const ok = await inspect('.fr-' + target).evaluate((el) => {
        const scroll = el.closest('.fr-scroll')
        const a = el.getBoundingClientRect(),
          b = scroll.getBoundingClientRect()
        return a.top >= b.top - 1 && a.top < b.bottom && scroll.scrollWidth <= scroll.clientWidth
      })
      assert.ok(ok, target)
    }
    await shot('small')
    await p.setViewportSize({ width: 1600, height: 1000 })
    await save()
    await p.reload()
    await face('notes').waitFor()
    assert.equal(await angle('notes'), -6)
    assert.equal(await face('notes').evaluate((el) => getComputedStyle(el).boxShadow), shadow)
    await $('#widget-notes textarea').click()
    assert.equal(await $('#widget-notes textarea').inputValue(), '独立旋转，保留正文')
    await p.keyboard.press('Escape')
    await p.keyboard.press('Alt+q')
    await click('[data-peek=notes]')
    assert.equal(
      await $('#utility-peek #widget-notes').evaluate((el) => getComputedStyle(el).transform),
      'none',
    )
    await p.keyboard.press('Escape')
    assert.equal(await angle('notes'), -6)
    await click('#market-open')
    await click('[data-market=create]')
    const mini = await $('.market-scene .skin-notes').evaluate((el) => {
      const r = el.getBoundingClientRect(),
        b = el.closest('.skin-board').getBoundingClientRect()
      const style = getComputedStyle(el),
        m = new DOMMatrix(style.transform)
      return {
        angle: (Math.atan2(m.b, m.a) * 180) / Math.PI,
        cx: (r.x - b.x + r.width / 2) / b.width,
        cy: (r.y - b.y + r.height / 2) / b.height,
        width: r.width / b.width,
        height: r.height / b.height,
        color: style.borderColor,
        shadow: style.boxShadow,
      }
    })
    near(mini.angle, -6)
    assert.ok(
      Math.abs(mini.cx - 0.751) < 0.003 && Math.abs(mini.cy - 0.69) < 0.003,
      JSON.stringify(mini),
    )
    assert.ok(
      mini.width > 0.26 && mini.width <= 0.395 && mini.height > 0.2 && mini.height <= 0.305,
      JSON.stringify(mini),
    )
    assert.equal(mini.color, color)
    assert.match(mini.shadow, /60, 198, 219/)
    await shot('market')
    assert.deepEqual(errors, [])
    console.log(
      'Finishes passed: centred rotation, quarter turns, live input, custom stroke and shadow, batch and single scope, undo, copy, lock, compact navigation, Peek, reload and theme preview.',
    )
  } catch (e) {
    console.error(errors)
    await shot('failure')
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
