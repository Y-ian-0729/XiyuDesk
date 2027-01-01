const { chromium } = require('playwright')
const { once } = require('node:events')
const { readFile } = require('node:fs/promises')
const assert = require('node:assert/strict')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const app = createWorkbench().listen(0, '127.0.0.1')
  await once(app, 'listening')
  const base = 'http://127.0.0.1:' + app.address().port + '/'
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith(base) || r.method() !== 'GET') errors.push(r.method() + ' ' + r.url())
    })
    page.setDefaultTimeout(5000)
    const $ = (s) => page.locator(s).first()
    const click = (s) => $(s).click()
    const cards = () => page.evaluate(() => JSON.parse(localStorage.getItem('xiyu.kmp.v1')).cards)
    const add = async () => {
      await click('#widgets-open')
      for (const selector of [
        '[data-toggle=kmpCards]',
        '[data-toggle=kmpReview]',
        '[data-toggle=kmpAsk]',
      ])
        await click(selector)
      await click('[data-cmd=arrange]')
      assert.equal(await page.locator('.frame.hit').count(), 0)
      await click('[data-cmd=save]')
      await $('.km-list').waitFor()
    }
    const md = (name, content) => ({
      name,
      mimeType: 'text/markdown',
      buffer: Buffer.from(content),
    })
    const dsh =
      '# 这是什么？\n\n<img src="https://example.invalid/private.png">\n\n---\n\n来源 · 样例文档\n'
    const vault =
      '---\ntitle: "轨道"\nsource: 阅读器\nsession: never-store-me\n---\n\n# 轨道\n\n椭圆轨道'
    await page.goto(base)
    await $('#plot').waitFor()
    await add()
    await $('#widget-kmpCards input[type=file]').setInputFiles([
      md('one.md', dsh),
      md('two.md', vault),
      md('duplicate.md', dsh),
      md('invalid.md', 'broken'),
    ])
    await page.waitForFunction(() => document.querySelectorAll('.km-list button span').length === 2)
    assert.doesNotMatch(JSON.stringify(await cards()), /never-store-me/)
    const query = $('.km-search input')
    await query.fill('样例文档')
    assert.equal(await page.locator('.km-list button').count(), 1)
    await click('.km-list button')
    assert.equal(await page.locator('.km-paper img').count(), 0)
    assert.match(await $('.km-paper').textContent(), /private\.png/)
    const download = page.waitForEvent('download')
    await click('.km-dialog [data-export]')
    const file = await download
    assert.match(file.suggestedFilename(), /\.md$/)
    assert.equal(await readFile(await file.path(), 'utf8'), dsh)
    await click('.km-dialog [data-edit]')
    await $('.km-dialog [name=answer]').fill('编辑后的私人答案')
    await click('.km-dialog [type=submit]')
    await click('#widget-kmpReview .km-main')
    await $('.km-dialog textarea').fill('私人回想草稿')
    assert.equal(await $('.km-paper').isVisible(), false)
    await click('[data-reveal]')
    assert.equal(await $('.km-paper').textContent(), '椭圆轨道')
    await click('.km-dialog .km-actions button')
    assert.equal(await $('.km-dialog textarea').inputValue(), '')
    await page.keyboard.press('Escape')
    assert.equal((await cards())[0].interval, 1)
    assert.doesNotMatch(JSON.stringify(await cards()), /私人回想草稿/)
    await page.reload()
    await $('.km-list button').waitFor()
    assert.equal(await $('.km-ring b').textContent(), '1')
    await $('.km-search input').fill('私人答案')
    await click('.km-list button')
    await click('.km-dialog [data-journal]')
    assert.match(await $('.my-modal textarea').inputValue(), /编辑后的私人答案/)
    await page.keyboard.press('Escape')
    await click('#widget-kmpCards [data-new]')
    await $('.km-dialog [name=question]').fill('创建后删除')
    await $('.km-dialog [name=answer]').fill('一次性答案')
    await click('.km-dialog [type=submit]')
    await click('.km-list button')
    await click('.km-dialog [data-remove]')
    assert.equal((await cards()).length, 3)
    await click('.km-dialog [data-remove]')
    await $('.km-dialog').waitFor({ state: 'hidden' })
    assert.equal((await cards()).length, 2)
    await click('.proj')
    const selected = await $('.resultText').evaluate((node) => {
      const range = document.createRange()
      node.focus()
      range.selectNodeContents(node)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      node.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))
      return selection.toString().trim()
    })
    await click('[data-pick=ask]')
    assert.equal(await $('.km-dialog .km-quote').inputValue(), selected)
    await page.keyboard.press('Escape')
    assert.equal(await $('#draft').inputValue(), '')
    await $('#draft').fill('保留原有输入')
    await add()
    await $('#widget-kmpAsk .km-quote').fill('为什么是椭圆？')
    await click('#widget-kmpAsk .km-modes button:last-child')
    await click('#widget-kmpAsk [data-preview]')
    assert.match(await $('.km-dialog [readonly]').inputValue(), /自测题/)
    assert.equal(await $('#draft').inputValue(), '保留原有输入')
    const prompt = await $('.km-dialog [readonly]').inputValue()
    await $('.km-dialog .km-quote').fill('轨道')
    await click('.km-dialog [data-lookup]')
    await click('.km-matches summary')
    assert.equal(await $('.km-matches .km-paper').textContent(), '椭圆轨道')
    assert.doesNotMatch(await $('.km-dialog [readonly]').inputValue(), /椭圆/)
    await $('.km-dialog .km-quote').fill('为什么是椭圆？')
    assert.equal(await $('.km-dialog [readonly]').inputValue(), prompt)
    assert.equal(await $('.km-matches').isVisible(), false)
    await click('.km-dialog [data-draft]')
    assert.match(await $('#draft').inputValue(), /^保留原有输入\n.*自测题.*\n\n> 为什么是椭圆？$/)
    await click('#widget-kmpAsk [data-card]')
    assert.equal(await $('.km-dialog [name=answer]').inputValue(), '为什么是椭圆？')
    await page.keyboard.press('Escape')
    const workspace = await page.evaluate(() => localStorage.getItem('xiyu.workspace.v1'))
    assert.doesNotMatch(workspace, /私人答案|轨道|一次性答案|椭圆/)
    assert.deepEqual(errors, [])
    console.log(
      'KMP passed. Markdown import/export, inert text, review schedule, diary, draft-only prompts and isolation.',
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
