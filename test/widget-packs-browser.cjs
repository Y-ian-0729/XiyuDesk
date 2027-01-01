// Exercise package boundaries through the actual library and quick view. Each
// profile has its own browser storage. Never read a desktop profile or DSH.
const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')

const groups = {
  agenda: ['calendar', 'tasks', 'notes', 'countdown'],
  moyi: ['moyiWrite', 'moyiReview', 'moyiMood'],
  kmp: ['kmpAsk', 'kmpCards', 'kmpReview'],
  weather: ['weather'],
  resources: ['resources'],
  market: ['ext0'],
}
const views = {
  agenda: ['notes', '.memo-pad'],
  moyi: ['moyiWrite', '.my-panel'],
  kmp: ['kmpCards', '.km-list'],
  weather: ['weather', '.wx'],
  resources: ['resources', '.rs-browser'],
  market: ['ext0', '.xw-root'],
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
      ['moyi', 'agenda'],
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
        'xiyu.packs.v1': JSON.stringify({ version: 1, installed: packs }),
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
      await count('.clip-tools [data-pick]', Number(has('moyi')) + 2 * Number(has('kmp')))
      await count('#widget-library [data-kit]', Number(has('agenda')))
      for (const kind of ['kmp', 'moyi'])
        await count('#widget-library [data-set=' + kind + ']', Number(has(kind)))
      const listed = await p
        .locator('.shelf-entry')
        .evaluateAll((rows) => rows.map((el) => el.dataset.toggle).sort())
      assert.deepEqual(listed, expected)
      assert(await p.locator('.shelf-kits').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      for (const name of [
        'planner',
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
        await count('[data-memo=diary]', Number(has('agenda') && has('moyi')))
        await count('[data-memo=card]', Number(has('agenda') && has('kmp')))
        await count('.plan-import', Number(has('agenda') && has('moyi')))
        if (has('agenda'))
          assert.equal(await p.locator('#widget-notes textarea').inputValue(), '原有便签')
        await click('[data-peek-close]')
      }
      const links = has('kmp') || (has('moyi') && has('agenda'))
      if (has('kmp') || has('moyi')) {
        await click('#links-open')
        if (links) {
          await visible('.library-links[open]')
          await count('[data-link=moyi]', Number(has('moyi') && has('agenda')))
          await count('[data-link=kmp]', Number(has('kmp')))
        } else await visible('#pack-center [data-pack=agenda]')
      }
      const flags = {
        'planner.js': has('agenda'),
        'desk-tools.js': has('agenda'),
        'planner.css': has('agenda'),
        'widget-store.js': has('agenda') || has('weather'),
        'task-import.js': false,
        'moyi.js': has('moyi'),
        'kmp.js': has('kmp'),
        'personal-store.js': has('moyi') || has('kmp'),
        'personal.js': has('moyi') || has('kmp'),
        'links.js': links,
        'links.css': links,
        'market-store.js': has('market'),
        'extension-view.js': has('market'),
        'extensions.css': has('market'),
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
      'Widget packs passed: 10 profiles, library and quick view, lazy assets, local data preservation and sync eligibility.',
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
