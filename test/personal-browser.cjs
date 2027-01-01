// Exercise private data boundaries without DSH or the owner's desktop profile.
const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const { readFile } = require('node:fs/promises')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { decodePackage } = await import('../web/themes.js')
  const ticket = '6'.repeat(64),
    errors = [],
    exports = [],
    libraries = {}
  const browser = await chromium.launch()
  async function test(options, work) {
    const host = createWorkbench(options).listen(0, '127.0.0.1')
    await once(host, 'listening')
    const page = await browser.newPage({
      viewport: { width: 1540, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    const url = 'http://127.0.0.1:' + host.address().port + '/'
    page.setDefaultTimeout(4900)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.method())
    })
    const $ = (s) => page.locator(s).first()
    try {
      if (options.personal) await mock(page)
      await page.goto(url)
      await $('#plot').waitFor()
      await work({ page, $, click: (s) => $(s).click() })
    } finally {
      await page.close()
      await host.shutdown()
    }
  }
  async function mock(page) {
    await page.exposeFunction('hostAction', ({ method, params, ticket: incoming }) => {
      assert.equal(incoming, ticket)
      if (method === 'apps.list') return []
      if (method === 'background.load') return 'auto'
      if (method === 'personal.load') return libraries[params.kind] ?? null
      if (method === 'personal.save') {
        assert.ok(['moyi', 'kmp'].includes(params.kind))
        assert.equal(JSON.parse(params.value).version, 1)
        libraries[params.kind] = params.value
        return true
      }
      if (method === 'personal.export') {
        assert.deepEqual(Object.keys(params).sort(), ['kind', 'value'])
        exports.push(params)
        return true
      }
      if (method.endsWith('.save')) return true
      return null
    })
    await page.addInitScript(() => {
      window.chrome ??= {}
      const target = new EventTarget()
      window.chrome.webview = {
        addEventListener: (type, fn) => target.addEventListener(type, fn),
        async postMessage(request) {
          const result = await window.hostAction(request)
          target.dispatchEvent(new MessageEvent('message', { data: { id: request.id, result } }))
        },
      }
    })
  }
  try {
    await test({}, async ({ page, $, click }) => {
      await click('#widgets-open')
      await $('.shelf-find input').fill('哪里不会')
      assert.equal(await page.locator('.shelf-entry').count(), 3)
      await page.keyboard.press('1')
      assert.equal(await $('.shelf-find input').inputValue(), '哪里不会1')
      await $('.shelf-find input').fill('墨忆')
      assert.equal(await page.locator('.shelf-entry').count(), 3)
      await $('.shelf-find input').fill('')
      for (const s of [
        '[data-toggle=moyiWrite]',
        '[data-toggle=moyiMood]',
        '[data-toggle=moyiReview]',
        '[data-toggle=kmpCards]',
        '[data-toggle=kmpReview]',
        '[data-toggle=kmpAsk]',
        '[data-toggle=calendar]',
        '[data-toggle=tasks]',
        '[data-toggle=notes]',
        '[data-cmd=arrange]',
      ])
        await click(s)
      assert.equal(await page.locator('.frame.hit').count(), 0)
      await click('[data-cmd=save]')
      const entry = '#widget-notes textarea'
      await $(entry).fill('这是一段私有摘记')
      await $(entry).evaluate((el) => el.setSelectionRange(4, 8))
      await click('[data-memo=card]')
      assert.equal(await $('.km-dialog [name=answer]').inputValue(), '私有摘记')
      await $('.km-dialog [name=question]').fill('测试私有问题')
      await click('.km-dialog [type=submit]')
      await click('[data-memo=diary]')
      await $('.my-modal .my-title').fill('私人日记测试')
      await click('.my-modal [type=submit]')
      await click('[data-plan-day]:not([data-outside])')
      const selected = await $('[data-plan-day][aria-pressed=true]').getAttribute('data-plan-day')
      await click('.plan-diary')
      assert.equal(await $('.my-modal [type=date]').inputValue(), selected)
      await page.keyboard.press('Escape')
      const tasks = [
        {
          id: '1',
          userId: 'a',
          date: selected,
          title: '私有计划',
          completed: true,
          priority: 'high',
        },
        { id: '2', userId: 'a', date: selected, title: '私有计划', completed: false },
        { id: '3', userId: 'b', date: selected, title: '不会进入计划', completed: true },
      ]
      const pick = async () => {
        await click('.plan-import')
        await $('.task-import input[type=file]').setInputFiles({
          name: 'test.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify({ version: 2, data: { tasks, diaries: [] } })),
        })
        await $('.task-import select').selectOption('a')
      }
      await pick()
      assert.equal(await page.locator('.task-picks input').count(), 1)
      await click('.task-picks input')
      await click('.task-import [data-add]')
      assert.match(await $('.plan-items').innerText(), /私有计划/)
      await pick()
      assert.equal(await page.locator('.task-picks input').count(), 0)
      await page.keyboard.press('Escape')
      await click('.plan-recap')
      assert.match(await $('.my-modal textarea').inputValue(), /已完成 1 \/ 1 项\n✓ 私有计划/)
      assert.equal(await $('.my-modal [type=date]').inputValue(), selected)
      await click('.my-modal [type=submit]')
      await click('.plan-undo')
      assert.equal(await page.locator('.plan-row').count(), 0)
      await page.reload()
      await $('.my-ring').waitFor()
      assert.equal(await $('.km-list button span').innerText(), '测试私有问题')
      assert.equal(await $(entry).inputValue(), '这是一段私有摘记')
      await click('#market-open')
      await click('[data-market=create]')
      const [saved] = await Promise.all([
        page.waitForEvent('download'),
        click('[data-market=export]'),
      ])
      const text = await readFile(await saved.path(), 'utf8')
      assert.doesNotMatch(text, /私有|日记测试|不会进入计划|xiyu\.moyi|xiyu\.kmp/)
      const pack = decodePackage(text)
      for (const id of ['moyiWrite', 'moyiMood', 'moyiReview', 'kmpAsk', 'kmpCards', 'kmpReview'])
        assert.ok(pack.profile.frames.home[id])
    })
    for (let i = 0; i < 2; i++)
      await test({ personal: true, desktopToken: ticket }, async ({ page, $, click }) => {
        assert.equal(Object.keys(libraries).length, i * 2)
        for (const s of [
          '#widgets-open',
          '[data-toggle=moyiWrite]',
          '[data-toggle=moyiMood]',
          '[data-toggle=moyiReview]',
          '[data-toggle=kmpCards]',
          '[data-toggle=kmpReview]',
          '[data-toggle=kmpAsk]',
          '[data-cmd=save]',
        ])
          await click(s)
        if (!i) {
          await click('#widget-moyiWrite [data-my=new]')
          await $('.my-modal textarea').fill('模拟日记')
          await click('.my-modal [type=submit]')
          await click('#widget-kmpCards [data-new]')
          await $('.km-dialog [name=question]').fill('模拟问题')
          await $('.km-dialog [name=answer]').fill('模拟答案')
          await click('.km-dialog [type=submit]')
          await $('.km-list button span').waitFor()
        } else {
          await $('.km-list button span').waitFor()
          assert.equal(await $('.km-list button span').innerText(), '模拟问题')
          assert.equal(await $('.my-ring b').innerText(), '1')
          await click('.km-list button')
          await click('.km-dialog [data-export]')
          await page.keyboard.press('Escape')
          await click('#widget-moyiWrite [data-my=browse]')
          await click('.my-modal [data-my=export]')
          await $('.my-modal [aria-label="墨忆账号 ID"]').fill('account-a')
          await click('.my-modal [data-my=select]')
          await click('.my-modal [data-my=commit]')
          await $('.my-modal').waitFor({ state: 'hidden' })
          assert.equal(exports[0].kind, 'markdown')
          assert.match(exports[0].value, /模拟答案/)
          assert.equal(exports[1].kind, 'moyi')
          assert.equal(JSON.parse(exports[1].value).version, 2)
          assert.match(exports[1].value, /模拟日记/)
          assert.equal(
            await page.evaluate(() =>
              Object.keys(localStorage).some((k) => /^xiyu\.(moyi|kmp)\./.test(k)),
            ),
            false,
          )
        }
      })
    assert.deepEqual(errors, [])
    console.log(
      'Personal workflows passed. Calendar, notes, selective tasks, recap, private themes, relaunch and native export.',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
