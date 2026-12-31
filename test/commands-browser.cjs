const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')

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
    const failures = []
    page.setDefaultTimeout(7000)
    page.on('pageerror', (e) => failures.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith(url) || r.method() !== 'GET') failures.push(r.url())
    })
    // Avoid reading or writing the system clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            if (window.denyCopy) throw new Error('Unavailable')
            window.copied = text
          },
        },
      })
    })
    const $ = (s) => page.locator(s)
    const press = (key) => page.keyboard.press(key)
    const query = $('#cmd-query')
    const title = $('#cmd-title')
    const body = $('#cmd-text')
    const own = '项目复盘'
    const text = '保留已有内容。\n列出待办 <img src=x> & "<安全>"'
    await page.goto(url)
    await $('#quick-open').click()
    await query.waitFor()
    assert.ok(await query.evaluate((el) => el === document.activeElement))
    await query.fill('空结果测试0000')
    await press('Enter')
    await $('.cmd-empty button').click()
    assert.equal(await query.inputValue(), '')
    await $('#commands [data-kind=snippet]').click()
    const presets = await $('.cmd-action').count()
    assert.ok(presets >= 3)
    await press('ArrowUp')
    assert.ok(
      await $('.cmd-row')
        .last()
        .evaluate((el) => el.classList.contains('chosen')),
    )
    await press('ArrowDown')
    await press('Enter')
    assert.equal(await body.evaluate((el) => el.readOnly), true)
    await $('#commands [data-copy]').click()
    assert.equal(await page.evaluate(() => window.copied), await body.inputValue())
    await $('#commands [data-back]').click()
    await $('[data-new-snippet]').click()
    assert.ok(await $('[data-save]').isDisabled())
    assert.equal(await title.getAttribute('maxlength'), '20')
    assert.equal(await body.getAttribute('maxlength'), '220')
    await title.fill(own)
    await body.fill(text)
    await $('[data-save]').click()
    assert.equal(await $('.cmd-action').count(), presets + 1)
    assert.equal(await $('#commands img').count(), 0)
    await query.fill('复盘 待办')
    assert.equal(await $('.cmd-action').count(), 1)
    await $('.cmd-action').click()
    assert.equal(await body.inputValue(), text)
    await page.evaluate(() => {
      window.denyCopy = true
    })
    await $('#commands [data-copy]').click()
    await page.waitForFunction(() => {
      const field = document.getElementById('cmd-text')
      return field === document.activeElement && field.selectionEnd === field.value.length
    })
    await $('#commands [data-custom]').click()
    const final = text + ' 已核对。'
    await body.fill(final)
    await press('Control+Enter')
    await query.waitFor()
    await page.reload()
    await $('#plot').waitFor()
    await press('Control+j')
    await query.fill(own)
    assert.ok((await $('.cmd-action').innerText()).includes('已核对'))
    await query.fill('')
    await $('#commands [data-kind=project]').click()
    assert.ok((await $('.cmd-action').count()) >= 1)
    await press('Enter')
    await $('#draft').fill('最初的草稿')
    await press('Control+j')
    await query.fill(own)
    await press('Enter')
    const draft = await $('#draft').inputValue()
    assert.ok(draft.includes('最初的草稿'))
    assert.ok(draft.includes(final))
    assert.equal(await $('#commands').count(), 0)
    const fullDraft = '文'.repeat(await $('#draft').evaluate((el) => el.maxLength))
    await $('#draft').fill(fullDraft)
    await press('Control+j')
    await query.fill(own)
    await press('Enter')
    assert.equal(await $('#draft').inputValue(), fullDraft)
    await $('#draft').fill(draft)
    await $('#quick-open').click()
    await query.fill(own)
    await $('#commands [data-inspect]').click()
    await $('#commands [data-remove]').click()
    await $('#commands [data-confirm-remove]').click()
    await query.fill(own)
    assert.equal(await $('.cmd-action').count(), 0)
    await press('Escape')
    assert.equal(await $('#draft').inputValue(), draft)
    await page.reload()
    await $('#quick-open').click()
    await query.fill(own)
    assert.equal(await $('.cmd-action').count(), 0)
    await query.fill('')
    await $('#commands [data-kind=snippet]').click()
    for (let i = 0; i < 8; i++) {
      await $('[data-new-snippet]').click()
      await title.fill('自定义指令 ' + i)
      await press('Enter')
      assert.ok(await body.evaluate((el) => el === document.activeElement))
      await body.fill('述'.repeat(220))
      await $('[data-save]').click()
    }
    assert.ok(await $('[data-new-snippet]').isDisabled())
    assert.equal(await $('.cmd-action').count(), presets + 8)
    await $('#commands [data-kind=tool]').click()
    await query.fill('本地音乐')
    await press('Enter')
    await $('#music-player').waitFor()
    assert.equal(await $('#commands').count(), 0)
    assert.deepEqual(failures, [])
    console.log(
      'Command palette passed: keyboard navigation, filtering, local templates, clipboard fallback, safe insertion, draft preservation and deletion.',
    )
  } finally {
    await browser.close()
    server.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
