// Exercise timer changes and drag-and-drop with fake time and a local silent sample.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')
const { silence } = require('./music-browser.cjs')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const page = await browser.newPage({
    viewport: { width: 1540, height: 1000 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (r.resourceType() === 'media' && r.url().startsWith('blob:' + url)) return
    if (r.method() !== 'GET' || !r.url().startsWith(url)) errors.push(r.url())
  })
  const $ = (s) => page.locator(s).first()
  const click = (s) => $(s).click()
  const input = '.focus-editor input'
  const clock = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('xiyu.workspace.v1')).clock)
  const advance = (ms) =>
    page.evaluate((ms) => {
      window.fakeNow += ms
      document.dispatchEvent(new Event('visibilitychange'))
    }, ms)
  const shot = async (name) => {
    if (!process.env.XIYU_CAPTURE) return
    await page.mouse.move(0, 0)
    await page.screenshot({ path: 'artifacts/ui16/' + name + '.png' })
  }
  try {
    await page.addInitScript(() => {
      window.fakeNow = new Date(2027, 0, 4, 9, 0).getTime()
      Date.now = () => window.fakeNow
      const Audio = window.Audio
      window.Audio = function () {
        return (window.player = new Audio())
      }
    })
    await page.goto(url)
    await click('.focus-clock')
    await $(input).fill('121')
    assert.ok(await $('.focus-apply').isDisabled())
    await click('[data-duration="45"]')
    await shot('round')
    const estimate = await $('.focus-preview').textContent()
    await advance(60000)
    assert.notEqual(await $('.focus-preview').textContent(), estimate)
    await click('.focus-apply')
    await advance(17 * 60000)
    assert.equal(await $('.focus-time').textContent(), '28:00')
    await click('.focus-clock')
    assert.ok(await $('[data-duration="15"]').isDisabled())
    await click('[data-delta="5"]')
    await click('.focus-apply')
    assert.equal(await $('.focus-time').textContent(), '33:00')
    await click('[data-focus=toggle]')
    await click('.focus-clock')
    await $(input).fill('30')
    await $(input).press('Enter')
    assert.equal((await clock()).remaining, 13 * 60000)
    assert.equal((await clock()).until, 0)
    await page.reload()
    await $('.focus-time').waitFor()
    assert.equal(await $('.focus-time').textContent(), '13:00')
    await click('[data-focus=toggle]')
    await click('.focus-clock')
    await $(input).fill('45')
    await advance(14 * 60000)
    assert.equal(await $('.focus-editor').isVisible(), false)
    assert.equal((await clock()).count, 1)
    await click('.focus-clock')
    await $(input).fill('31')
    assert.ok(await $('.focus-apply').isDisabled())
    await page.keyboard.press('Escape')
    await click('[data-phase=focus]')
    assert.equal(await $('.focus-time').textContent(), '25:00')
    await page.keyboard.press('Control+Alt+2')
    await click('.focus-clock')
    await $(input).fill('120')
    await click('.focus-apply')
    assert.equal(await $('.focus-time').textContent(), '120:00')
    await click('.focus-clock')
    await click('.focus-editor [data-stop]')
    await page.keyboard.press('Control+Alt+1')
    await click('.nowTitle')
    await $('.music-hint[data-saved=true]').waitFor()
    await page.keyboard.press('Escape')
    const drop = (selector, names) =>
      page.evaluate(
        ({ selector, names, raw }) => {
          const transfer = new DataTransfer()
          const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))
          for (const name of names)
            transfer.items.add(new File([bytes], name, { type: 'audio/wav' }))
          const target = document.querySelector(selector)
          for (const type of ['dragover', 'drop'])
            target.dispatchEvent(
              new DragEvent(type, { dataTransfer: transfer, cancelable: true, bubbles: true }),
            )
          return !target.classList.contains('music-dropping')
        },
        { selector, names, raw: silence().toString('base64') },
      )
    const names = ['暮色里的海浪与傍晚的帆船.wav', '晨光 · 海上日出.wav', '潮间带的风.wav']
    assert.ok(await drop('#miniMusic', names))
    await $('.nowPrev').waitFor()
    assert.equal(await $('.nowTitle').getAttribute('title'), names[0])
    assert.ok(await page.evaluate(() => player.paused))
    await click('.nowPrev')
    assert.equal(await $('.nowTitle').getAttribute('title'), names[2])
    await page.waitForFunction(() => !player.paused && player.readyState >= 2)
    await click('.nowToggle')
    await page.evaluate(() => {
      player.currentTime = 15
    })
    await page.waitForFunction(
      () => document.querySelector('.nowTitle').style.getPropertyValue('--played') === '50%',
    )
    await shot('mini-player')
    await click('.nowTitle')
    assert.ok(await drop('.music-list', ['星夜和潮汐.wav']))
    await $('.music-hint[data-saved=true]').waitFor()
    const volume = $('.music-volume')
    await volume.fill('37')
    await click('.music-mute')
    assert.equal(await volume.inputValue(), '0')
    await click('.music-mute')
    assert.equal(await volume.inputValue(), '37')
    const search = $('.music-search')
    await search.fill('晨光')
    await search.press('Enter')
    assert.equal(await $('.music-title').textContent(), names[1])
    await search.press('Escape')
    await search.press('ArrowDown')
    await page.keyboard.press('Alt+ArrowDown')
    assert.equal(await $('.music-pick b').textContent(), names[1])
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await $('.music-title').textContent(), names[2])
    await click('.music-clear')
    assert.ok(await $('.music-warning').isVisible())
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.music-pick').count(), 4)
    assert.equal(await $('.music-warning').isVisible(), false)
    if (process.env.XIYU_CAPTURE) {
      await $('.music-search').focus()
      await $('.music-search').blur()
      await page.waitForSelector('#notice', { state: 'hidden' })
    }
    await shot('music')
    await page.keyboard.press('Escape')
    for (const [width, height] of [
      [1280, 720],
      [1600, 1000],
    ]) {
      await page.setViewportSize({ width, height })
      assert.deepEqual(
        await page.evaluate(() =>
          ['#miniMusic', '.focus-panel', '.focus-clock'].filter((sel) => {
            const node = document.querySelector(sel)
            return (
              node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1
            )
          }),
        ),
        [],
      )
    }
    assert.deepEqual(errors, [])
    console.log(
      'Media UX passed: adjust running and paused timers, deadline edge, compact rail, silent drop, mute, keyboard queue, safe clear and sizing.',
    )
  } catch (error) {
    console.error(errors)
    await shot('media-ux-error')
    throw error
  } finally {
    await browser.close()
    await host.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
