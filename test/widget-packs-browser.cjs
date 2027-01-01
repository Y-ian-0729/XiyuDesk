// Exercise package boundaries through the actual library and quick view. Each
// profile has its own browser storage. Never read a desktop profile or DSH.
const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')

const groups = {
  calendar: ['calendar'],
  tasks: ['tasks'],
  notes: ['notes'],
  countdown: ['countdown'],
  moyi: ['moyiWrite', 'moyiReview', 'moyiMood'],
  kmp: ['kmpCards', 'kmpReview'],
  explain: ['kmpAsk'],
  weather: ['weather'],
  resources: ['resources'],
  extensions: ['ext0'],
}
const views = {
  calendar: ['calendar', '.plan-cal'],
  tasks: ['tasks', '.plan-tasks'],
  notes: ['notes', '.memo-pad'],
  countdown: ['countdown', '.goal-pad'],
  explain: ['kmpAsk', '.km-quote'],
  moyi: ['moyiWrite', '.my-panel'],
  kmp: ['kmpCards', '.km-list'],
  weather: ['weather', '.wx'],
  resources: ['resources', '.rs-browser'],
  extensions: ['ext0', '.xw-root'],
}

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { examples } = await import('../web/extensions.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const base = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  try {
    for (const packs of [
      [],
      ...Object.keys(groups).map((id) => [id]),
      ['moyi', 'kmp'],
      ['moyi', 'tasks'],
      ['calendar', 'tasks'],
      ['notes', 'moyi'],
      ['explain', 'kmp'],
      Object.keys(groups),
    ]) {
      const p = await browser.newPage({
        viewport: { width: 1180, height: 710 },
        locale: 'zh-CN',
        reducedMotion: 'reduce',
      })
      const expected = packs.flatMap((id) => groups[id]).sort()
      const requested = new Set(),
        errors = []
      const has = (key) => packs.includes(key)
      const click = (s) => p.locator(s).first().click()
      const visible = (s) => p.locator(s).first().waitFor()
      const count = async (sel, n) =>
        assert.equal(await p.locator(sel).count(), n, packs + ' ' + sel)
      p.setDefaultTimeout(5400)
      p.on('request', (r) => {
        if (!r.url().startsWith(base) || r.method() !== 'GET')
          errors.push(r.method() + ' ' + r.url())
        requested.add(r.url().slice(base.length))
      })
      p.on('pageerror', (e) => errors.push(e.message))
      // Keep an existing extension and notes in every profile, including when
      // those packs are absent. Uninstallation must not change either file.
      const data = {
        'xiyu.packs.v1': JSON.stringify({ version: 2, installed: packs }),
        'xiyu.market.v1': JSON.stringify({
          version: 1,
          themes: [],
          extensions: { ext0: examples[0] },
        }),
        'xiyu.widgets.v1': JSON.stringify({
          version: 1,
          notes: { index: 0, pages: ['原有便签', '', ''] },
        }),
      }
      await p.addInitScript((data) => {
        for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v)
      }, data)
      await p.goto(base)
      await click('#widgets-open')
      await visible('#manage-packs')
      await count('#manage-packs', 1)
      await count('#components-open', 1)
      await count(
        '.clip-tools [data-pick]',
        Number(has('moyi')) + Number(has('kmp')) + Number(has('explain')),
      )
      await count('#widget-library [data-kit],#widget-library [data-set]', 0)
      const listed = await p
        .locator('.shelf-entry')
        .evaluateAll((rows) => rows.map((el) => el.dataset.toggle).sort())
      assert.deepEqual(listed, expected)
      assert(await p.locator('.shelf-foot').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      for (const name of [
        'planner',
        'calendar',
        'countdown',
        'explain',
        'desk-tools',
        'widget-store',
        'personal-store',
        'personal',
        'links',
        'extension-view',
        'weather',
        'resources',
      ])
        assert(!requested.has(name + '.js'), 'Library eagerly loaded ' + name + ' for ' + packs)
      if (!packs.length) {
        await click('#manage-packs')
        await visible('#pack-center')
        await click('#pack-center [data-close]')
      } else {
        await click('[data-cmd=cancel]')
        await click('#peek-open')
        await visible('#utility-peek[open]')
        await count('[data-peek]', expected.length)
        for (const kind of packs) {
          const [id, selector] = views[kind]
          await click('[data-peek=' + id + ']')
          await visible('#widget-' + id + ' ' + selector)
        }
        await count('[data-memo=diary]', Number(has('notes') && has('moyi')))
        await count('[data-memo=task]', Number(has('notes') && has('tasks')))
        await count('[data-memo=card]', Number(has('notes') && has('kmp')))
        await count('.plan-import', Number(has('tasks') && has('moyi')))
        await count('#widget-kmpAsk [data-card]', Number(has('explain') && has('kmp')))
        await count('.plan-new', Number(has('calendar') && has('tasks')))
        if (has('notes'))
          assert.equal(await p.locator('#widget-notes textarea').inputValue(), '原有便签')
        if (has('calendar') && packs.length === 1) {
          await click('[data-plan-month="1"]')
          await click('[data-plan-day]:not([data-outside])')
          await visible('.plan-dates [aria-pressed=true]')
        }
        if (has('explain') && !has('kmp')) {
          await p.fill('.km-quote', '模型独立讲解')
          await click('#widget-kmpAsk [data-preview]')
          await visible('.km-dialog[open] [readonly]')
          await count('.km-dialog [data-lookup]', 0)
          await click('.km-dialog .km-close')
        }
        await click('[data-peek-close]')
      }
      const links = has('moyi') || has('kmp')
      if (links) {
        await click('#links-open')
        await visible('.library-links[open]')
        await count('[data-link=moyi]', Number(has('moyi')))
        await count('[data-link=kmp]', Number(has('kmp')))
        if (has('moyi') && !has('tasks'))
          assert.match(await p.locator('.library-links').innerText(), /仅同步墨忆日记/)
      }
      const flags = {
        'planner.js': has('tasks'),
        'calendar.js': has('calendar'),
        'desk-tools.js': has('notes'),
        'countdown.js': has('countdown'),
        'explain.js': has('explain'),
        'ask-prompt.js': has('explain'),
        'kmp-data.js': has('kmp'),
        'planner.css': has('tasks') || has('notes') || has('calendar'),
        'widget-store.js': has('tasks') || has('notes') || has('countdown') || has('weather'),
        'task-import.js': false,
        'moyi.js': has('moyi'),
        'kmp.js': has('kmp'),
        'personal-store.js': has('moyi') || has('kmp'),
        'personal.js': has('moyi') || has('kmp'),
        'links.js': links,
        'links.css': links,
        'market-store.js': has('extensions'),
        'extension-view.js': has('extensions'),
        'extensions.css': has('extensions'),
        'weather.js': has('weather'),
        'resources.js': has('resources'),
      }
      for (const [file, flag] of Object.entries(flags))
        assert.equal(requested.has(file), flag, packs + ' ' + file)
      for (const k of ['xiyu.widgets.v1', 'xiyu.market.v1'])
        assert.equal(await p.evaluate((k) => localStorage.getItem(k), k), data[k])
      assert.deepEqual(errors, [])
      await p.close()
    }
    console.log(
      'Independent widgets passed: 17 profiles, library and quick view, lazy assets, local data preservation and sync eligibility.',
    )
  } finally {
    await browser.close()
    host.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
