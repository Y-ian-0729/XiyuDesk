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
      async ([source, calendarSource]) => {
        const { createCalendar } = await import(calendarSource)
        const { createPlanner } = await import(source)
        const icon = (id, size = 18) =>
          '<svg width="' +
          size +
          '" height="' +
          size +
          '" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="' +
          {
            search: 'M18 18l4 4M10 18a8 8 0 1 0 0-16 8 8 0 1 0 0 16',
            pen: 'M3 20l2-4L18 3l3 3-13 13-5 2z',
            importLog: 'M4 16v4h17v-4M12 3v13M7 11l5 5 5-5',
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
            calendar: createCalendar({ calendar, icon, hasTasks: true, writeDiary: () => {} }),
            tasks,
            icon,
            notify: (text) => window.report.push(text),
            importTasks: () => {},
            writeDiary: () => {},
            store,
          })
          window.planner.setActive(true, true)
        }
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') window.escaped++
        })
        window.mount()
      },
      ['planner.js', 'calendar.js'].map(
        (path) =>
          'data:text/javascript;base64,' +
          Buffer.from(
            content(path).replace(
              './modules.js',
              'data:text/javascript;base64,' +
                Buffer.from(content('modules.js')).toString('base64'),
            ),
          ).toString('base64'),
      ),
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
              '.plan-cal,.plan-tasks,.plan-dates,.plan-tabs,.plan-row,.plan-head,.plan-bottom,.plan-form,.plan-find,.plan-move',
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
      if (document.querySelector('.plan-items > *, .plan-dates > *'))
        throw Error('Hidden rows retained')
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
    const external = (task) => page.evaluate((task) => window.planner.addTask(task), task)
    const viaNote = { date: '2028-03-08', title: '从便签创建', priority: 'low' }
    assert.equal(await external(viaNote), false)
    await page.evaluate(() => {
      window.data.items = [
        { title: '新分支联调', priority: 'medium', date: '2028-02-29', done: false, id: 'legacy' },
        { title: '发布计划', priority: 'high', date: '2028-02-29', done: false, id: 'high' },
        { title: '上月回顾', date: '2028-02-29', done: true },
        { title: '完善 UI', date: '2028-03-06', done: false },
        { title: '修订清单', date: '2028-03-07', done: false },
        { title: '跟进联调', date: '2028-02-27', done: false },
        { title: '年度归档', date: '2099-12-31', done: false },
      ]
      for (const el of document.querySelectorAll('section')) el.replaceWith(el.cloneNode(false))
      window.mount()
    })
    const priority = $('.plan-priority select')
    const scope = $('.plan-find select')
    const search = $('.plan-find input')
    const list = async () => page.locator('.plan-edit span').allTextContents()
    await fit()
    assert.ok((await $(day('2028-02-29')).getAttribute('data-urgent')) !== null)
    assert.match(await $('.plan-bottom span').innerText(), /已完成 1 \/ 3/)
    assert.deepEqual((await list()).slice(0, 3), ['跟进联调', '发布计划', '新分支联调'])
    await input.fill('留住草稿')
    await priority.selectOption('high')
    await click('.plan-search')
    await search.fill('ＵＩ')
    assert.deepEqual(await list(), ['完善 UI'])
    await search.fill('2028-02-29')
    assert.deepEqual(await list(), ['发布计划', '新分支联调', '上月回顾'])
    await search.fill('')
    await scope.selectOption('week')
    assert.deepEqual(await list(), ['发布计划', '新分支联调', '完善 UI', '上月回顾'])
    await scope.selectOption('done')
    assert.deepEqual(await list(), ['上月回顾'])
    await scope.selectOption('late')
    assert.deepEqual(await list(), ['跟进联调'])
    await click('.plan-when')
    await fit()
    await click('.plan-move button')
    assert.deepEqual(await list(), [])
    assert.equal((await items()).find((t) => t.title === '跟进联调').date, '2028-02-29')
    await click('.plan-undo')
    assert.deepEqual(await list(), ['跟进联调'])
    await scope.selectOption('high')
    assert.deepEqual(await list(), ['发布计划'])
    await click('.plan-edit')
    assert.equal(await page.evaluate(() => window.planner.ready()), false)
    assert.equal(await external(viaNote), false)
    await priority.selectOption('low')
    await input.press('Enter')
    assert.equal(await input.inputValue(), '留住草稿')
    assert.equal(await priority.inputValue(), 'high')
    assert.equal((await items())[1].priority, 'low')
    assert.equal((await items())[1].id, 'high')
    assert.equal(await $(day('2028-02-29')).getAttribute('data-urgent'), null)
    await click('.plan-undo')
    await click('.plan-edit')
    await priority.selectOption('medium')
    await input.press('Escape')
    assert.equal(await priority.inputValue(), 'high')
    assert.equal((await items())[1].priority, 'high')
    assert.equal(await external(viaNote), true)
    assert.ok((await items())[0].id)
    assert.equal((await items())[0].priority, 'low')
    assert.equal(await input.inputValue(), '留住草稿')
    assert.equal(await $('[type=date]').inputValue(), '2028-02-29')
    assert.equal(await external({ ...viaNote, title: '  从便签创建 ' }), false)
    assert.equal(await external({ ...viaNote, title: 'x'.repeat(101) }), false)
    assert.equal(await external({ ...viaNote, date: '2027-02-29' }), false)
    await click('.plan-undo')
    assert.equal((await items()).length, 7)
    await page.evaluate(() => (window.denied = true))
    assert.equal(await external(viaNote), false)
    assert.equal((await items()).length, 7)
    await page.evaluate(() => (window.denied = false))
    await click('.plan-search')
    await search.fill('年度归档')
    await click('.plan-when')
    assert.equal(await $('.plan-move button:nth-child(3)').isDisabled(), true)
    await page.keyboard.press('Escape')
    assert.equal(await $('.plan-move').count(), 0)
    assert.equal(await search.inputValue(), '年度归档')
    await search.press('Escape')
    assert.equal(await page.evaluate(() => window.escaped), 0)
    assert.equal(await search.isVisible(), false)
    await click('[data-plan-tab=open]')
    await click('.plan-when')
    await click('.plan-move button:last-child')
    assert.equal(await $(day('2028-02-27')).getAttribute('aria-pressed'), 'true')
    assert.equal(await input.inputValue(), '留住草稿')
    assert.equal(await $('[type=date]').inputValue(), '2028-02-29')
    await click('.plan-when')
    await click('.plan-move button:nth-child(2)')
    assert.equal((await items()).find((t) => t.title === '跟进联调').date, '2028-03-01')
    await click('.plan-undo')
    assert.ok((await $(day('2028-02-27')).getAttribute('data-pending')) !== null)
    await click('[data-plan-tab=open]')
    await click('.plan-when')
    await fit()
    await page.evaluate(() =>
      window.planner.replace([
        { id: 'sync', title: '同步待办', date: '2028-02-27', done: true, priority: 'high' },
      ]),
    )
    assert.equal(await $('.plan-move').count(), 0)
    assert.ok(await $('.plan-undo').isDisabled())
    assert.ok((await $(day('2028-02-27')).getAttribute('data-complete')) !== null)
    assert.equal(await input.inputValue(), '留住草稿')
    await fit()
    assert.deepEqual(errors, [])
    console.log(
      'Planner passed: local dates, cross-day search, priority, rescheduling, notes, drafts, sync, undo, dimensions and capacity.',
    )
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
