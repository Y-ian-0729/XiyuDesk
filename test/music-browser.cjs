const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')

// Local PCM silence. No external tracks or user files enter this test.
function silence() {
  const data = Buffer.alloc(44 + 8000 * 30, 128)
  data.fill(0, 0, 44)
  data.write('RIFF')
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(8000, 24)
  data.writeUInt32LE(8000, 28)
  data.writeUInt16LE(1, 32)
  data.writeUInt16LE(8, 34)
  data.write('data', 36)
  data.writeUInt32LE(data.length - 44, 40)
  return data
}

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const browser = await chromium.launch()
  const server = createWorkbench().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      reducedMotion: 'reduce',
    })
    const errors = []
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      if (req.resourceType() === 'media' && req.url().startsWith('blob:' + url)) return
      if (req.method() !== 'GET' || !req.url().startsWith(url)) errors.push(req.url())
    })
    await page.addInitScript(() => {
      const original = window.Audio
      window.Audio = function () {
        window.playerAudio = new original()
        return window.playerAudio
      }
    })
    await page.goto(url)
    const $ = (s) => page.locator(s)
    const click = (s) => $(s).click()
    const mode = (id) => click('[data-playback="' + id + '"]')
    const title = () => $('.music-title').innerText()
    const rows = () => $('.music-pick b').allInnerTexts()
    const source = () => page.evaluate(() => window.playerAudio.src)
    const playing = () =>
      page.waitForFunction(() => !window.playerAudio.paused && window.playerAudio.readyState >= 2)
    const end = () =>
      page.evaluate(() => {
        window.playerAudio.currentTime = window.playerAudio.duration - 0.08
      })
    await click('#dock [data-app="8"]')
    await $('#music-player').waitFor()
    await page.evaluate(async () => {
      const { configureMusic } = await import('./music.js')
      window.saved = []
      window.setSettings = (values) => configureMusic(values, (delta) => window.saved.push(delta))
      window.setSettings({ volume: 30, playback: 'one' })
    })
    assert.equal(await $('.music-volume').inputValue(), '30')
    assert.equal(await page.evaluate(() => window.playerAudio.loop), true)
    await $('.music-volume').press('ArrowRight')
    await mode('order')
    assert.deepEqual(await page.evaluate(() => window.saved), [
      { volume: 31 },
      { playback: 'order' },
    ])
    const buffer = silence()
    const names = ['10.wav', '2.wav', '3.wav', '4.wav', '5.wav', '6.wav', '7.wav', '8.wav', '9.wav']
    await $('#music-player input[type=file]').setInputFiles(
      names.map((name) => ({ name, mimeType: 'audio/wav', buffer })),
    )
    assert.equal(await title(), names[0])
    assert.ok(
      await $('#music-player').evaluate((el) => {
        const list = el.querySelector('.music-list')
        return (
          el.clientWidth === el.scrollWidth &&
          list.clientHeight > 0 &&
          list.scrollHeight > list.clientHeight
        )
      }),
    )
    await click('.music-play')
    await playing()
    const first = await source()
    await click('.music-sort')
    assert.equal((await rows()).at(-1), '10.wav')
    await click('[data-track="8"] .music-up')
    assert.equal((await rows())[7], '10.wav')
    await $('[data-track="7"]').dragTo($('[data-track="6"]'))
    assert.equal((await rows())[6], '10.wav')
    await click('[data-track="2"] .music-remove')
    assert.equal(await source(), first)
    assert.equal(await title(), '10.wav')
    await $('.music-search').fill('no match')
    assert.equal(await $('.music-pick').count(), 0)
    await $('.music-search').fill('2.W')
    assert.deepEqual(await rows(), ['2.wav'])
    assert.ok(await $('.music-clear').isDisabled())
    await $('.music-search').press('Escape')
    assert.equal((await rows()).length, 8)
    await page.evaluate(() => window.setSettings({ volume: 0, playback: 'order' }))
    assert.equal(await source(), first)
    assert.equal(await $('.music-volume-text').innerText(), '0%')
    assert.equal(await page.evaluate(() => window.saved.length), 2)
    await click('[data-track="7"] .music-pick')
    await playing()
    await end()
    await page.waitForFunction(() => window.playerAudio.ended)
    assert.equal(await title(), '9.wav')
    await mode('loop')
    await click('.music-play')
    await playing()
    await end()
    await page.waitForFunction(() => document.querySelector('.music-title').textContent === '2.wav')
    await playing()
    await mode('shuffle')
    await click('.music-next')
    assert.notEqual(await title(), '2.wav')
    await click('.music-prev')
    assert.equal(await title(), '2.wav')
    await mode('one')
    await playing()
    await end()
    await page.waitForFunction(
      () => window.playerAudio.currentTime < 2 && !window.playerAudio.paused,
    )
    assert.equal(await title(), '2.wav')
    await click('[data-track="0"] .music-remove')
    assert.equal(await title(), '3.wav')
    await playing()
    await page.keyboard.press('Escape')
    await click('#miniMusic .nowToggle')
    await click('#miniMusic .nowNext')
    await playing()
    await click('#miniMusic .nowTitle')
    assert.equal(await title(), '5.wav')
    await click('.music-play')
    await click('[data-track="1"] .music-remove')
    assert.ok(await page.evaluate(() => window.playerAudio.paused))
    await click('.music-clear')
    assert.equal(await $('.music-clear').innerText(), '确认清空')
    await click('.music-clear')
    assert.equal(await source(), '')
    assert.ok(await $('.music-play').isDisabled())
    assert.ok(await $('.nowNext').isDisabled())
    await $('.music-hint[data-saved="true"]').waitFor()
    // Workspace preferences exclude media details. The separate local media
    // store restores the queue, current selection, and a paused player.
    await page.reload()
    await click('#dock [data-app="8"]')
    await mode('shuffle')
    await $('.music-volume').fill('47')
    const chooser = page.waitForEvent('filechooser')
    await click('.music-empty')
    await (await chooser).setFiles({ name: 'private-name.wav', mimeType: 'audio/wav', buffer })
    assert.equal(await title(), 'private-name.wav')
    assert.equal(
      await page.evaluate(() => JSON.stringify(localStorage).includes('private-name.wav')),
      false,
    )
    await $('.music-hint[data-saved="true"]').waitFor()
    await page.reload()
    await click('#dock [data-app="8"]')
    assert.equal(await $('.music-volume').inputValue(), '47')
    assert.equal(await $('[data-playback="shuffle"]').getAttribute('aria-pressed'), 'true')
    await $('.music-pick').first().waitFor()
    assert.deepEqual(await rows(), ['private-name.wav'])
    assert.ok(await page.evaluate(() => window.playerAudio.paused))
    assert.deepEqual(errors, [])
    console.log(
      'Music browser passed: transport, modes, queue editing, search, silent audio and preference callbacks.',
    )
  } finally {
    await browser.close()
    server.close()
  }
}
module.exports = { silence }
if (require.main === module)
  run().catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
