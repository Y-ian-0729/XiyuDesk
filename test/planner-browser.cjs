// Browser-only date arithmetic, task editing and independent visibility. Use a
// disposable context and an in-memory store; no desktop, DSH or remote requests.
const { chromium } = require('playwright')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')

async function run() {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 730, height: 370 },
      offline: true,
      timezoneId: 'America/Los_Angeles',
      locale: 'zh-CN',
    })
    const errors = []
    page.setDefaultTimeout(3600)
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('request', (req) => {
      if (!req.url().startsWith('data:')) errors.push(req.url())
    })
    // Feb 29 local, but already March 1 in UTC.
    await page.clock.setFixedTime(new Date('2028-03-01T04:30:00Z'))
    const content = (file) => readFileSync(join(__dirname, '../web', file), 'utf8')
    await page.setContent(
      '<div id="desktop"><section id="cal" class="utility-card"></section><section id="todo" class="utility-card"></section></div>',
    )
    await page.addStyleTag({
      content:
        content('style.css') +
        '\n' +
        content('planner.css') +
        '\n' +
        '#desktop{width:730px;height:370px;left:0;top:0;display:flex;align-items:flex-start;gap:17px;padding:16px;background:#080e17}.utility-card{width:320px;height:320px;border-radius:18px;background:#0d1b2a;border:1px solid #fff2;overflow:hidden}#todo{height:296px}',
    })
    await page.evaluate(
      async (source) => {
        const { createPlanner } = await import(source)
        const icon = (id, size = 18) =>
          '<svg width="' +
          size +
          '" height="' +
          size +
          '" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="' +
          {
            calendar: 'M3 5h18v16H3zM3 10h18M7 3v4M17 3v4',
            next: 'M9 5l7 7-7 7',
            check: 'M5 12l5 5L20 6',
            list: 'M4 6h15M4 12h15M4 18h15',
            plus: 'M5 12h14M12 5v14',
            x: 'M6 6l12 12M6 18 18 6',
            reset: 'M4 11a8 8 0 1 1 2 6M4 5v6h6',
          }[id] +
          '"/></svg>'
        window.data = null
        window.report = []
        window.escaped = 0
        window.denied = false
        window.mount = () => {
          const calendar = document.querySelector('#cal'),
            tasks = document.querySelector('#todo')
          const store = {
            get: (key) => (key === 'tasks' ? window.data : null),
            set: (key, value) => {
              if (key !== 'tasks') throw Error('Wrong collection')
              if (window.denied) return false
              window.data = structuredClone(value)
            },
          }
          window.planner = createPlanner({
            calendar,
            tasks,
            icon,
            notify: (text) => window.report.push(text),
            store,
          })
          window.planner.setActive(true, true)
        }
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') window.escaped++
        })
        window.mount()
      },
      'data:text/javascript;base64,' + Buffer.from(content('planner.js')).toString('base64'),
    )
    const $ = (s) => page.locator(s).first(),
      day = (value) => '[data-plan-day="' + value + '"]',
      click = (s) => $(s).click()
    const input = $('.plan-input')
    const add = async (text) => {
      await input.fill(text)
      await input.press('Enter')
    }
    const items = () => page.evaluate(() => window.data.items)
    const fit = async () =>
      assert.deepEqual(
        await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              '.plan-cal,.plan-tasks,.plan-dates,.plan-tabs,.plan-row,.plan-head,.plan-bottom,.plan-form',
            ),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 2 || e.scrollHeight > e.clientHeight + 2)
            .map((e) => e.className),
        ),
        [],
      )
    assert.equal(await $(day('2028-02-29')).getAttribute('aria-current'), 'date')
    assert.equal(await page.locator('.plan-row').count(), 0)
    await click('[data-plan-month="1"]')
    assert.match(await $('.plan-head strong').innerText(), /3 月/)
    await click(day('2028-03-12'))
    await click('.plan-new')
    await add('准备项目材料')
    assert.equal((await items())[0].date, '2028-03-12')
    assert.ok(await $(day('2028-03-12') + '[data-pending]').count())
    await click('[data-plan-month="0"]')
    assert.equal(await page.locator('.plan-row').count(), 0)
    await click('[data-plan-tab=open]')
    await add('确认下一步')
    await add('整理工作台')
    await fit()
    await input.fill('还没填完的草稿')
    await page.evaluate(() => {
      window.planner.setActive(false, false)
      window.planner.setActive(false, true)
      window.planner.setActive(true, true)
    })
    assert.equal(await input.inputValue(), '还没填完的草稿')
    await click('.plan-edit')
    await input.fill('取消修改')
    await input.press('Escape')
    assert.equal(await input.inputValue(), '还没填完的草稿')
    assert.equal(await page.evaluate(() => window.escaped), 0)
    assert.equal((await items())[0].title, '整理工作台')
    await click('.plan-edit')
    await input.fill('任务 <img src=x onerror=alert(1)>')
    await $('[type=date]').fill('2028-04-20')
    await input.press('Enter')
    assert.equal((await items())[0].date, '2028-04-20')
    assert.equal(await input.inputValue(), '还没填完的草稿')
    assert.equal(await page.locator('img').count(), 0)
    await click('.plan-check')
    assert.equal((await items())[0].done, true)
    assert.equal(await $(day('2028-04-20') + '[data-pending]').count(), 0)
    await click('.plan-remove')
    assert.equal((await items()).length, 2)
    await click('.plan-undo')
    assert.equal((await items()).length, 3)
    assert.equal((await items())[0].done, true)
    await click('[data-plan-tab=all]')
    await fit()
    await page.evaluate(() => (window.denied = true))
    await add('尚未保存')
    assert.equal(await input.inputValue(), '尚未保存')
    assert.equal((await items()).length, 3)
    await page.evaluate(() => {
      window.denied = false
      window.data.items.push(
        { title: '错误日期', date: '2028-02-30', done: false },
        { title: null, date: '2028-01-01', done: false },
      )
      for (const el of document.querySelectorAll('section')) el.replaceWith(el.cloneNode(false))
      window.mount()
    })
    await click('[data-plan-tab=all]')
    assert.equal(await page.locator('.plan-row').count(), 3)
    await $(day('2028-02-29')).press('ArrowRight')
    assert.equal(await $(day('2028-03-01')).getAttribute('aria-pressed'), 'true')
    await page.evaluate(() => {
      window.data = {
        version: 1,
        items: Array.from({ length: 60 }, (_, i) => ({
          title: '计'.repeat(100),
          date: '2028-03-10',
          done: false,
        })),
      }
      for (const el of document.querySelectorAll('section')) el.replaceWith(el.cloneNode(false))
      window.mount()
    })
    await add('达到上限')
    assert.match(await page.evaluate(() => window.report.at(-1)), /60/)
    await fit()
    assert.deepEqual(errors, [])
    console.log(
      'Planner passed: local leap day, date linkage, edits, undo, escaping, drafts, invalid state, capacity and minimum card dimensions.',
    )
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
