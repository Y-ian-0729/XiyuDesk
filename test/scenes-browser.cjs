const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { once } = require('node:events')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const page = await browser.newPage({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
    viewport: { width: 1600, height: 1000 },
  })
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('request', (r) => {
    if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  const $ = (s) => page.locator(s).first(),
    click = (s) => $(s).click(),
    key = (k) => page.keyboard.press(k)
  const ctl = (c) => click('[data-cmd=' + c + ']')
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('xiyu.workspace.v2')))
  const shown = (slot) =>
    page.waitForFunction((s) => document.getElementById('settings-open').title.includes(s), slot)
  const clock = (t) => page.clock.setFixedTime(new Date('2027-02-05T' + t + ':00+08:00'))
  const scene = async () => {
    await key('Control+,')
    await click('[data-studio-tab=scenes]')
  }
  const close = () => click('#studio [data-act=close]')
  const wait = () => page.waitForTimeout(1500)
  try {
    await clock('13:00')
    await page.goto(url)
    await $('#plot').waitFor()
    await click('#layout-open')
    await page.selectOption('#board-select', 'usage')
    await ctl('inspect')
    await click('[data-jump=condition]')
    await page.selectOption('[data-visibility]', 'night')
    const usage = $('[data-widget=usage]')
    assert.ok(await usage.isVisible())
    await ctl('preview')
    await usage.waitFor({ state: 'hidden' })
    await key('Escape')
    await usage.waitFor()
    await ctl('save')
    await $('#board-tools').waitFor({ state: 'detached' })
    assert.equal((await read()).profiles[0].forms.home.usage.visibleWhen, 'night')
    assert.ok(await usage.isHidden())
    await page.reload()
    await $('#plot').waitFor({ state: 'attached' })
    await usage.waitFor({ state: 'hidden' })
    await clock('20:00')
    await usage.waitFor()
    await click('#layout-open')
    await page.selectOption('#board-select', 'usage')
    await ctl('inspect')
    await click('[data-jump=condition]')
    await page.selectOption('[data-visibility]', 'time')
    await page.locator('.condition-times input').first().fill('20:30')
    await page.locator('.condition-times input').last().fill('06:00')
    await ctl('save')
    await usage.waitFor({ state: 'hidden' })
    const condition = (await read()).profiles[0].forms.home.usage
    assert.equal(condition.fromMinute, 1230)
    assert.equal(condition.toMinute, 360)
    await clock('21:00')
    await usage.waitFor()
    await scene()
    await click('[data-scene-command=example]')
    await click('[data-scene-command=add]')
    const row = $('[data-scene-index="1"]')
    await row.locator('[data-scene-field=when]').selectOption('wide')
    await row.locator('[data-scene-field=slot]').selectOption('2')
    await row.locator('[data-scene-command=up]').click()
    assert.deepEqual(
      (await read()).switches.map((r) => r.when),
      ['wide', 'night'],
    )
    await close()
    await shown('专注')
    assert.equal((await read()).active, 0)
    await key('Control+Alt+3')
    await wait()
    await shown('项目')
    await scene()
    await click('[data-scene-command=resume]')
    await close()
    await shown('专注')
    await clock('13:23')
    await shown('项目')
    await key('Control+Alt+1')
    await key('Control+Shift+l')
    await $('#board-tools').waitFor()
    await clock('23:20')
    await wait()
    await shown('日常')
    await ctl('cancel')
    await shown('专注')
    await click('.proj')
    await page.fill('#draft', '条件切换不能打断输入')
    await clock('12:50')
    await wait()
    await shown('专注')
    assert.equal(await page.inputValue('#draft'), '条件切换不能打断输入')
    await page.locator('#draft').blur()
    await shown('日常')
    assert.equal(await page.inputValue('#draft'), '条件切换不能打断输入')
    await page.setViewportSize({ width: 2300, height: 1000 })
    await shown('项目')
    await scene()
    await click('[data-scene-command=remove]')
    await click('[data-scene-command=remove]')
    await close()
    await shown('日常')
    await page.reload()
    await $('#plot').waitFor({ state: 'attached' })
    await shown('日常')
    assert.equal((await read()).switches, undefined)
    assert.deepEqual(errors, [])
    console.log(
      'Scenes passed: conditional preview, overnight visibility, reload, scheduled presets, priority, temporary overrides, editor and draft guards, responsive switch and removal.',
    )
  } catch (e) {
    console.error(
      errors,
      await $('#notice')
        .innerText()
        .catch(() => ''),
      await $('#settings-open').getAttribute('title'),
      await page.evaluate(() => new Date().toString()),
    )
    if (process.env.XIYU_CAPTURE) await page.screenshot({ path: 'artifacts/ui20/scene-error.png' })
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
