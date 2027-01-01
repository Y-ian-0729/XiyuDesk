const { chromium } = require('playwright')
const { mkdtemp, rm, writeFile, unlink } = require('node:fs/promises')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const { silence } = require('./music-browser.cjs')

// Reopen a disposable browser profile in a new browser process. No personal
// files, actual clipboard, or listening history participate in these checks.
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const server = createWorkbench().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const profile = await mkdtemp(join(tmpdir(), 'xiyu-media-ui-'))
  const errors = []
  let context, page
  const $ = (s) => page.locator(s).first()
  const click = (s) => $(s).click()
  const close = () => page.keyboard.press('Escape')
  const photo = {
    name: 'private-photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  }
  const tracks = ['A.wav', 'B.wav', 'C.wav'].map((name) => ({
    name,
    mimeType: 'audio/wav',
    buffer: silence(),
  }))
  const saved = () => $('.music-hint[data-saved="true"]').waitFor()
  const waitPhoto = (state) =>
    $('.photoNote[data-state="' + state + '"]').waitFor({ state: 'attached' })
  const rows = () => page.locator('.music-pick b').allInnerTexts()
  const open = async () => {
    context = await chromium.launchPersistentContext(profile, {
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    })
    page = context.pages()[0]
    page.setDefaultTimeout(6500)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      if (req.resourceType() === 'media' && req.url().startsWith('blob:' + url)) return
      if (req.method() !== 'GET' || !req.url().startsWith(url)) errors.push(req.url())
    })
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.get
      window.wallReads = []
      IDBObjectStore.prototype.get = function (key) {
        if (/^wall\d\//.test(key)) window.wallReads.push(key.slice(0, 5))
        return original.apply(this, arguments)
      }
      const AudioElement = window.Audio
      window.Audio = function () {
        return (window.testAudio = new AudioElement())
      }
    })
    await page.goto(url)
    await $('#plot').waitFor()
  }
  try {
    await open()
    await click('#settings-open')
    const path = join(profile, photo.name)
    await writeFile(path, photo.buffer)
    await $('#localPhoto').setInputFiles(path)
    await waitPhoto('saved')
    await unlink(path)
    await click('[data-slot="1"]')
    await waitPhoto('empty')
    assert.equal(await $('#local-scene').count(), 0)
    await $('#localPhoto').setInputFiles(photo)
    await waitPhoto('saved')
    await click('[data-studio-tab="code"]')
    const code = await $('#shareOut').inputValue()
    assert.doesNotMatch(code, /private-photo|wallpaper|data:image|wall0|wall1/)
    await click('[data-slot="0"]')
    await $('#shareIn').fill(code)
    await click('#loadStyle')
    await $('#shareStatus').getByText('已应用到当前方案。').waitFor()
    assert.equal(await $('#local-scene').count(), 0)
    await click('#undoStyle')
    await click('[data-studio-tab="look"]')
    await waitPhoto('saved')
    await $('#local-scene').waitFor()
    await close()

    await click('#miniMusic .nowTitle')
    await saved()
    await $('#music-player input[type=file]').setInputFiles([
      ...tracks,
      { name: 'skip.txt', mimeType: 'text/plain', buffer: Buffer.from('test') },
    ])
    await saved()
    assert.deepEqual(await rows(), ['A.wav', 'B.wav', 'C.wav'])
    await click('[data-track="1"] .music-pick')
    await page.waitForFunction(() => !window.testAudio.paused && window.testAudio.readyState >= 2)
    await click('.music-play')
    await $('.music-seek').fill('9.4')
    await click('[data-track="2"] .music-up')
    await saved()
    assert.deepEqual(await rows(), ['A.wav', 'C.wav', 'B.wav'])
    assert.equal(await page.evaluate(() => window.testAudio.paused), true)
    assert.doesNotMatch(
      await page.evaluate(() => JSON.stringify(localStorage)),
      /private-photo|\.wav|data:image/,
    )
    await context.close()

    await open()
    await $('#local-scene').waitFor()
    await page.waitForFunction(() => document.querySelector('.nowTitle')?.title === 'B.wav')
    assert.deepEqual(await page.evaluate(() => wallReads), ['wall0'])
    // The restored wallpaper is also available in the full-screen view.
    await click('#mo-open')
    await $('body.view-photo #local-scene').waitFor()
    assert.equal(await $('#ambient').getAttribute('data-rate'), '0')
    assert.equal(await $('#mo-photo').getAttribute('aria-pressed'), 'true')
    await click('[data-motion="eco"]')
    assert.equal(await $('#local-scene').isVisible(), false)
    await click('#mo-photo')
    assert.equal(await $('#local-scene').isVisible(), true)
    await click('#mo-back')
    // No audio is read on startup until the user opens or starts the player.
    assert.equal(await page.evaluate(() => window.testAudio.src), '')
    await click('#miniMusic .nowTitle')
    await page.waitForFunction(
      () => window.testAudio.readyState >= 1 && Math.abs(window.testAudio.currentTime - 9.4) < 0.15,
    )
    assert.equal(await page.evaluate(() => window.testAudio.paused), true)
    assert.deepEqual(await rows(), ['A.wav', 'C.wav', 'B.wav'])
    assert.equal(await $('.music-title').innerText(), 'B.wav')

    // Simulate a failed save. The displayed queue must stay usable and the
    // previous committed queue must remain recoverable until retry succeeds.
    await page.evaluate(async () => {
      const { mediaStore } = await import('./media.js')
      const write = mediaStore.write
      mediaStore.write = async () => {
        mediaStore.write = write
        throw new Error('simulated quota')
      }
    })
    await click('[data-track="0"] .music-remove')
    await $('.music-retry').waitFor()
    assert.deepEqual(await rows(), ['C.wav', 'B.wav'])
    const savedCount = await page.evaluate(async () => {
      const { mediaStore } = await import('./media.js')
      return (await mediaStore.read('music')).files.length
    })
    assert.equal(savedCount, 3)
    await click('.music-retry')
    await saved()
    await close()
    await click('#settings-open')
    await click('#clearPhoto')
    await waitPhoto('empty')
    await click('[data-slot="1"]')
    await $('#local-scene').waitFor()
    await click('[data-choice="aurora"]')
    await waitPhoto('empty')
    await click('[data-slot="0"]')
    await close()
    await page.reload()
    await click('#miniMusic .nowTitle')
    await saved()
    assert.deepEqual(await rows(), ['C.wav', 'B.wav'])
    await click('.music-clear')
    assert.equal(await $('.music-clear').innerText(), '确认清空')
    await click('.music-clear')
    await saved()
    await page.reload()
    await click('#miniMusic .nowTitle')
    await saved()
    assert.deepEqual(await rows(), [])
    assert.equal(await $('#local-scene').count(), 0)
    assert.deepEqual(
      await page.evaluate(async () => {
        const { mediaStore } = await import('./media.js')
        return Promise.all(['music', 'wall0', 'wall1'].map((key) => mediaStore.read(key)))
      }),
      [null, null, null],
    )
    await close()
    await click('#settings-open')
    // Reject a JPEG claiming a 40.96 megapixel frame before a decoder can
    // allocate any full-size backing surface.
    await $('#localPhoto').setInputFiles({
      name: 'oversize.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('ffd8ffc00008081900190000', 'hex'),
    })
    await page.getByText('请使用 2000 万像素以内的图片。').waitFor()
    assert.equal(await $('#local-scene').count(), 0)
    const large = await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = 3840
      c.height = 2160
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#47d1b3'
      ctx.fillRect(0, 0, c.width, c.height)
      return c.toDataURL('image/jpeg').split(',')[1]
    })
    await $('#localPhoto').setInputFiles({
      name: 'large.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(large, 'base64'),
    })
    await waitPhoto('saved')
    assert.deepEqual(await $('#local-scene').evaluate((c) => [c.width, c.height]), [1440, 900])
    const pixel = await $('#local-scene').evaluate((c) => {
      const destination = document.createElement('canvas')
      destination.width = destination.height = 1
      const ctx = destination.getContext('2d')
      ctx.drawImage(c, 0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    })
    assert.ok(pixel.every((v, i) => Math.abs(v - [71, 209, 179, 255][i]) < 5))
    await page.evaluate(() => {
      window.retired = document.getElementById('local-scene')
    })
    await page.setViewportSize({ width: 1100, height: 790 })
    await page.waitForFunction(() => document.getElementById('local-scene')?.width === 1100)
    assert.deepEqual(await page.evaluate(() => [retired.width, retired.height]), [0, 0])
    // Export and undo must still operate on the original, uncropped file.
    assert.deepEqual(
      await page.evaluate(async () => {
        const { wallpaper } = await import('./personalize.js')
        const backup = await wallpaper.current(0)
        const decoded = await createImageBitmap(backup.file)
        const data = [decoded.width, decoded.height, !!backup.image]
        decoded.close()
        return data
      }),
      [3840, 2160, false],
    )
    await click('#clearPhoto')
    await waitPhoto('empty')
    assert.deepEqual(errors, [])
    console.log(
      'Media UI passed: browser restart, independent wallpapers, import undo, lazy paused queue and seek restore, retry and removal.',
    )
  } finally {
    await context?.close()
    await server.shutdown()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
