// Exercise both detached and pinned utilities without real user content or native traffic.
const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const errors = []
  try {
    const p = await browser.newPage({
      viewport: { width: 1540, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(4500)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.method() + ' ' + r.url())
    })
    const $ = (s) => p.locator(s).first(),
      click = (s) => $(s).click(),
      key = (k) => p.keyboard.press(k)
    const peek = '#utility-peek',
      memo = '#widget-notes textarea',
      controls = '.goal-pad'
    const view = (id) => click('[data-peek="' + id + '"]')
    const layout = () => p.evaluate(() => localStorage.getItem('xiyu.workspace.v1'))
    const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('xiyu.widgets.v1')))
    const shot = async (name) => {
      if (process.env.XIYU_CAPTURE) await p.screenshot({ path: 'artifacts/ui16/' + name + '.png' })
    }
    await p.goto(url)
    await $('#plot').waitFor()
    const original = await layout()
    await key('Control+j')
    await $('#cmd-query').fill('打开便签')
    await key('Enter')
    await $(memo).waitFor()
    await key('Escape')
    await click('#peek-open')
    await $(memo).waitFor()
    assert.equal(await p.locator('[data-peek]').count(), 12)
    const search = $(peek + ' aside input')
    await search.fill('cpu')
    await key('Enter')
    await $('.peek-scene .rs-browser').waitFor()
    await key('Escape')
    assert.equal(await search.inputValue(), '')
    await view('notes')
    const first = '周六 · 去西湖边拍清晨的水面\n\n整理拍摄清单和路线图\n把三张照片印成明信片'
    await $(memo).fill(first)
    await click('.memo-tabs button:nth-child(2)')
    await $(memo).fill('晚间阅读清单 [1] · 第七章')
    await key('Control+f')
    await $('.memo-find input').fill('清单')
    await key('Enter')
    const match = () => $(memo).evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd))
    assert.equal(await match(), '清单')
    assert.equal(await $(memo).inputValue(), first)
    await key('F3')
    assert.match(await $(memo).inputValue(), /阅读/)
    await key('Shift+F3')
    await key('Escape')
    assert.equal(await $(peek).isVisible(), true)
    assert.equal(await $('.memo-find').isVisible(), false)
    await $(memo).evaluate((el) =>
      el.setSelectionRange(el.value.indexOf('整理'), el.value.indexOf('路线图') + 3),
    )
    await click('[data-memo=task]')
    assert.equal(await $('.memo-task input').inputValue(), '整理拍摄清单和路线图')
    await $('.memo-task select').selectOption('high')
    await click('.memo-task button[type=submit]')
    await $('.memo-task').waitFor({ state: 'hidden' })
    assert.equal((await saved()).tasks.items[0].priority, 'high')
    assert.equal(await $(memo).inputValue(), first)
    await click('[data-memo=task]')
    await click('.memo-task button[type=submit]')
    assert.ok(await $('.memo-task').isVisible())
    await click('.memo-task button[type=button]')
    await click('.peek-body [data-related]')
    assert.match(await $('.plan-items').innerText(), /整理拍摄清单/)
    assert.equal((await saved()).tasks.items.length, 1)
    for (const name of ['校对本期周刊文字', '确认相册纸张和印刷数量']) {
      await $('.plan-input').fill(name)
      await $('.plan-input').press('Enter')
    }
    await shot('quick-tasks')
    await view('calendar')
    await shot('quick-calendar')
    await view('countdown')
    await $(controls + ' input[type=text]').fill('摄影展布置')
    await click('[data-offset="7"]')
    await click(controls + ' [type=submit]')
    await click('.goal-add')
    await $(controls + ' input[type=text]').fill('下一次旅行')
    await click('[data-offset="30"]')
    await click(controls + ' [type=submit]')
    assert.equal(await $('.goal-info span').innerText(), '30')
    await click('.goal-index')
    await click('[data-goal="1"]')
    assert.equal(await $('.goal-info span').innerText(), '7')
    assert.equal((await saved()).countdown.others[0].title, '下一次旅行')
    await view('notes')
    await shot('quick-notes')
    await key('Escape')
    assert.equal(await $(peek).isVisible(), false)
    assert.equal(await $(memo).isVisible(), false)
    assert.equal(await layout(), original)
    await p.reload()
    await $('#plot').waitFor()
    await key('Alt+q')
    await $(memo).waitFor()
    assert.equal(await $(memo).inputValue(), first)
    await view('countdown')
    assert.equal(await $('.goal-info strong').textContent(), '摄影展布置')
    await click('.goal-edit')
    await click('.goal-clear')
    await click('.goal-clear')
    assert.equal(await $('.goal-info strong').textContent(), '下一次旅行')
    await view('notes')
    await click('[data-peek-pin]')
    await $('#board-edit').waitFor()
    assert.equal(await $('#board-select').inputValue(), 'notes')
    await click('[data-cmd=save]')
    await $(memo).waitFor()
    const pinned = await layout()
    assert.doesNotMatch(pinned, /清单|摄影展/)
    await $(memo).focus()
    await $(memo).evaluate((el) => {
      window.liveText = el
      el.setSelectionRange(0, 2)
    })
    await key('Alt+q')
    await $('.peek-scene textarea').waitFor()
    assert.equal(await match(), '周六')
    await p.setViewportSize({ width: 1280, height: 720 })
    await view('kmpAsk')
    await $('.km-quote').fill('光圈如何影响景深？')
    await view('notes')
    await view('kmpAsk')
    assert.match(await $('.km-quote').inputValue(), /景深/)
    await view('notes')
    await click('[data-memo=diary]')
    assert.equal(await $('.my-modal textarea').inputValue(), '周六')
    await key('Escape')
    assert.equal(await $(peek).isVisible(), true)
    await key('Alt+q')
    assert.equal(
      await $(memo).evaluate((el) => window.liveText === el && document.activeElement === el),
      true,
    )
    assert.equal(await layout(), pinned)
    await $('#widget-notes .utility-top b').dblclick()
    await $(peek).waitFor()
    for (const size of [
      { width: 1060, height: 650 },
      { width: 1520, height: 900 },
    ]) {
      await p.setViewportSize(size)
      for (const id of await p
        .locator('[data-peek]')
        .evaluateAll((rows) => rows.map((el) => el.dataset.peek))) {
        await view(id)
        const ok = await $('.peek-scene .utility-card').evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            el.scrollHeight <= el.clientHeight + 1 &&
            el.getBoundingClientRect().width >= 300,
        )
        assert.ok(ok, 'panel does not fit: ' + id)
      }
    }
    await key('Escape')
    await click('.proj')
    await $('#draft').fill('留给原项目的草稿')
    await key('Alt+q')
    await view('notes')
    await $(memo).fill('测试换行与长文本\n'.repeat(85) + '最后的标记')
    await $(memo).evaluate((el) => {
      el.setSelectionRange(0, 0)
      el.scrollTop = 0
    })
    await key('Control+f')
    await $('.memo-find input').fill('最后的标记')
    await key('Enter')
    assert.equal(await match(), '最后的标记')
    assert.ok(await $(memo).evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2))
    await key('Escape')
    await $(memo).fill('仅修改便签')
    await key('Escape')
    assert.equal(await $('#draft').inputValue(), '留给原项目的草稿')
    assert.deepEqual(errors, [])
    console.log(
      'Quick view passed: 12 widgets, keyboard, search, linked note, schedule, countdown rotation, reload, pinning, responsive layout, draft isolation and no network.',
    )
  } finally {
    await browser.close()
    await host.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
