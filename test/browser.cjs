const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { archive, fixture } = await import('./fixtures.js')
  const browser = await chromium.launch()
  const server = createWorkbench().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  try {
    const errors = []
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(4000)
    page.on('pageerror', (e) => {
      errors.push(e.stack)
      console.error(e)
    })
    page.on('request', (r) => {
      if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
    })
    const $ = (s) => page.locator(s)
    const action = (k) =>
      page
        .locator('[data-act="' + k + '"]')
        .first()
        .click()
    const project = (i) => $('#side [data-proj="' + i + '"]').click()
    const view = (name) => $('.views8 [data-view="' + name + '"]').click()
    const save = async (name) => {
      if (process.env.XIYU_CAPTURE) {
        await page.mouse.move(1, 1)
        await page.screenshot({ path: 'docs/' + name + '.png' })
      }
    }
    await page.goto(url)
    await $('#plot').waitFor()
    await save('overview')
    assert.equal(await $('.proj').count(), 4)
    assert.equal(await $('.usage .big').innerText(), '128,000')
    assert.match(await $('.completion').innerText(), /13 \/ 20/)
    await $('#sortUsage').click()
    assert.match(await $('.barrow').nth(1).innerText(), /插件开发/)
    await $('#sortUsage').click()
    const plotWidth = (await $('#plot').boundingBox()).width
    await $('#rail-toggle').click()
    assert.equal(await $('#rail-toggle').getAttribute('aria-expanded'), 'false')
    assert.ok((await $('#plot').boundingBox()).width > plotWidth)
    await page.keyboard.press('Control+k')
    assert.equal(await $('#rail-toggle').getAttribute('aria-expanded'), 'true')
    await page.keyboard.press('Escape')
    await $('#plot').focus()
    await page.keyboard.press('Home')
    assert.match(await $('#plot').getAttribute('aria-valuetext'), /00:00 – 01:00/)
    await page.keyboard.press('ArrowRight')
    assert.match(await $('.tip').innerText(), /01:00 – 02:00/)
    await $('[data-chart="bars"]').click()
    assert.equal(await $('#plot rect').count(), 36)
    await $('[data-time="1"]').click()
    assert.equal(await $('#plot rect').count(), 14)
    assert.equal(await $('.usage .big').innerText(), '756,000')
    await $('.seg[data-filter="1"]').click()
    assert.equal(await $('.barrow').count(), 1)
    assert.equal(await $('.proj').count(), 1)
    assert.match(await $('.barrow').innerText(), /插件开发/)
    await $('.distribution [data-filter="-1"]').click()
    assert.equal(await $('.barrow').count(), 4)
    assert.equal(await $('.proj').count(), 4)
    await $('[data-chart="line"]').click()
    await $('[data-time="0"]').click()
    await page.keyboard.press('Control+k')
    await $('#find').fill('素材')
    assert.equal(await $('.proj').count(), 1)
    await page.keyboard.press('Escape')
    assert.equal(await $('.proj').count(), 4)
    await $('.showArt').click()
    await $('#mo-back').click()
    assert.ok(await $('#plot').isVisible())
    await project(0)
    await save('flow')
    await $('#draft').fill('单独草稿')
    await view('detail')
    assert.equal(await $('#draft').inputValue(), '单独草稿')
    await save('conversation')
    await view('flow')
    const record = $('.activityPreview [data-jumpmark]').first()
    const recordId = await record.getAttribute('data-jumpmark')
    await record.click()
    assert.equal(await $('#log8 .marked').getAttribute('data-row'), recordId)
    const firstStep = $('.stepDirectory [data-jumpmark]').first()
    const target = await firstStep.getAttribute('data-jumpmark')
    await firstStep.click()
    assert.equal(await $('#log8 .marked').getAttribute('data-row'), target)
    assert.equal(await $('#draft').inputValue(), '单独草稿')
    await project(1)
    assert.equal(await $('#draft').inputValue(), '')
    await project(0)
    await $('#draft').fill('')
    await action('sample')
    await action('send')
    await view('flow')
    assert.match(await $('.graph').innerText(), /5 \/ 5/)
    await action('import')
    const chosen = page.waitForEvent('filechooser')
    await action('choose')
    await (
      await chosen
    ).setFiles([{ name: 'example.zip', mimeType: 'application/zip', buffer: archive(fixture()) }])
    await $('.archive-row').waitFor()
    assert.equal(await $('.proj').count(), 1)
    assert.match(await $('.archive-row').innerText(), /1,725/)
    await project(0)
    assert.match(await $('#log8').innerText(), /会议邀请/)
    assert.doesNotMatch(await $('#log8').innerText(), /invisible/)
    await action('expandAll8')
    assert.match(await $('#log8').innerText(), /Monday/)
    await view('flow')
    assert.equal(await $('.node').count(), 1)
    await $('#draft').fill('本地备注内容')
    await action('send')
    assert.match(await $('#log8').innerText(), /本地备注内容/)
    await action('switch')
    assert.equal(await $('.proj').count(), 4)
    await action('switch')
    await action('forget')
    await action('confirmForget')
    assert.equal(await $('.proj').count(), 4)
    await $('#import-log').setInputFiles([
      {
        name: 'unsafe.jsonl',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(fixture('<img src=x onerror=alert(1)>')),
      },
    ])
    await $('.archive-row').waitFor()
    await project(0)
    assert.equal(await $('img').count(), 0)
    assert.match(await $('h1').innerText(), /<img/)
    await page.reload()
    assert.equal(await $('.proj').count(), 4)
    await $('#miniMusic .nowToggle').click()
    await $('#music-player').waitFor()
    assert.equal(await $('#miniMusic .nowNext').isDisabled(), true)
    await page.keyboard.press('Escape')
    await $('#dock [data-app="8"]').click()
    await $('#music-player').waitFor()
    assert.deepEqual(errors, [])
    console.log(
      'Browser passed: sample projects, view sync, imports, offline notes, isolation, escaped titles and music dialog.',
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
