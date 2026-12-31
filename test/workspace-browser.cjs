const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const server = createWorkbench().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(4500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (r.method() !== 'GET' || !r.url().startsWith(url)) errors.push(r.url().slice(0, 70))
    })
    const $ = (s) => page.locator(s).first(),
      click = (s) => $(s).click(),
      key = (k) => page.keyboard.press(k)
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('xiyu.workspace.v1')))
    const capture = async (name) => {
      if (!process.env.XIYU_CAPTURE) return
      await page.mouse.move(1, 1)
      await page.screenshot({ path: 'docs/' + name + '.png' })
    }
    await page.goto(url)
    await $('#plot').waitFor()
    await click('[data-star="2"]')
    assert.equal(await $('.proj').getAttribute('data-proj'), '2')
    await click('#star-filter')
    assert.equal(await page.locator('.proj').count(), 1)
    await click('#star-filter')
    await click('#settings-open')
    await capture('personalize')
    await click('[data-choice="blue"]')
    await click('[data-choice="grid"]')
    await click('[data-choice="reverse"]')
    const photo = {
      name: 'test-local-background.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    }
    await $('#localPhoto').setInputFiles(photo)
    await $('#local-scene').waitFor()
    await click('[data-studio-tab="tools"]')
    await click('[data-switch="largeText"]')
    await click('[data-switch="player"]')
    await click('[data-choice="detail"]')
    await $('[data-duration="minutes"]').fill('38')
    await key('Tab')
    assert.equal(await $('.focus-time').innerText(), '38:00')
    await click('[data-studio-tab="code"]')
    const code = await $('#shareOut').inputValue()
    assert.doesNotMatch(code, /bookmarks|sample-2|test-local|image|snippets|session|clock/)
    await click('[data-slot="1"]')
    await $('#shareIn').fill('XIYU-1 {"dangerous":1}')
    await click('#loadStyle')
    assert.match(await $('#shareStatus').innerText(), /无法识别/)
    await $('#shareIn').fill(code)
    await click('#loadStyle')
    assert.equal(await $('#shareOut').inputValue(), code)
    await click('[data-studio-tab="look"]')
    await click('[data-studio-tab="code"]')
    assert.equal(await $('#undoStyle').isEnabled(), true)
    await click('[data-slot="0"]')
    assert.equal(await $('#undoStyle').isEnabled(), false)
    await click('[data-slot="1"]')
    await click('#undoStyle')
    assert.equal(await $('#undoStyle').isEnabled(), false)
    assert.notEqual(await $('#shareOut').inputValue(), code)
    await key('Escape')
    await key('Control+Alt+1')
    await $('#local-scene').waitFor()
    await click('[data-chart="bars"]')
    await click('[data-time="1"]')
    await click('#sortUsage')
    await click('[data-focus="toggle"]')
    await page.reload()
    await $('#plot rect').waitFor()
    assert.equal(await page.locator('#plot rect').count(), 14)
    assert.equal(await $('#sortUsage').getAttribute('aria-pressed'), 'true')
    await $('#local-scene').waitFor()
    assert.equal(await $('#local-scene').count(), 1)
    assert.equal(await $('#miniMusic').isVisible(), false)
    assert.equal((await state()).profiles[0].palette, 'blue')
    assert.equal(await $('body').getAttribute('data-scene'), 'grid')
    assert.equal(await $('[data-focus="toggle"]').getAttribute('aria-label'), '暂停专注')
    await click('[data-focus="toggle"]')
    await click('[data-focus="reset"]')
    await click('.proj')
    await $('#log8').waitFor()
    await $('#draft').fill('UNSENT_local_draft')
    await key('Control+Alt+3')
    assert.equal(await $('#draft').inputValue(), 'UNSENT_local_draft')
    await key('Control+,')
    await click('[data-studio-tab="tools"]')
    await click('#cleanStars')
    await click('#cleanStars')
    assert.deepEqual((await state()).bookmarks, [])
    assert.doesNotMatch(JSON.stringify(await state()), /UNSENT|test-local|插件开发|data:image/)
    await key('Escape')
    await click('[data-act="home"]')
    await page.waitForSelector('#notice', { state: 'hidden' })
    await capture('project-first')
    for (const [width, height] of [
      [1280, 720],
      [1540, 1000],
      [2560, 1080],
    ]) {
      await page.setViewportSize({ width, height })
      for (const slot of [1, 2, 3]) {
        await key('Control+Alt+' + slot)
        assert.equal(
          await page.evaluate(() => {
            const box = (s) => document.querySelector(s).getBoundingClientRect()
            return (
              box('#quick-open').right < box('#lookup').left &&
              box('#lookup').right < box('#desk-date').left &&
              box('#plot').height > 0 &&
              box('#plot').width > 0 &&
              box('#work').bottom < box('#dock').top &&
              box('#focus-widget').bottom <= box('#work').bottom + 1 &&
              box('#sideFooter').bottom <= box('#work').bottom + 1 &&
              [...document.querySelectorAll('.barrow,.usage,.group,.railRow')].every(
                (el) =>
                  el.scrollWidth <= el.clientWidth + 2 && el.scrollHeight <= el.clientHeight + 2,
              )
            )
          }),
          true,
          'layout ' + slot + ' at ' + width,
        )
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      'Personalization passed: live appearance, bookmarks, local-only photo, template sharing, timer, draft protection and layouts.',
    )
  } finally {
    await browser.close()
    server.close()
  }
}
run().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
