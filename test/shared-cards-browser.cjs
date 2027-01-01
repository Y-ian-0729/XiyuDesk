const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { once } = require('node:events')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const server = createWorkbench().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port + '/'
  const browser = await chromium.launch()
  const context = await browser.newContext({
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    viewport: { width: 1600, height: 1000 },
  })
  context.setDefaultTimeout(5000)
  const errors = []
  context.on('request', (r) => {
    if (!r.url().startsWith(origin) || r.method() !== 'GET') errors.push(r.url())
  })
  // Isolate the stores from the live desktop bridge and the automation engine.
  await context.route(origin, (r) =>
    r.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><meta charset="utf-8"><section id="notes"></section><section id="tasks"></section><section id="calendar"></section><section id="countdown"></section><section id="panel"></section>',
    }),
  )
  const create = async () => {
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(origin)
    await p.evaluate(async () => {
      const { openWidgetStore } = await import('./widget-store.js')
      const { createPlanner } = await import('./planner.js')
      const { createNotes } = await import('./desk-tools.js')
      const { createCountdown } = await import('./countdown.js')
      const { createCalendar } = await import('./calendar.js')
      const { mount } = await import('./shared-cards.js')
      const get = (id) => document.getElementById(id),
        icon = () => '',
        notices = [],
        notify = (msg) => notices.push(msg)
      const key = 'xiyu.widgets.v1'
      window.events = []
      const panel = get('panel')
      window.install = () => {
        window.uninstall = mount({ panel, notify })
      }
      window.install()
      const store = await openWidgetStore(
        {
          read: () => localStorage.getItem(key),
          write(value) {
            localStorage.setItem(key, value)
            return true
          },
        },
        notify,
      )
      const planner = createPlanner({
        calendar: createCalendar({
          calendar: get('calendar'),
          icon,
          hasTasks: true,
          publish: (k) => events.push(k),
        }),
        tasks: get('tasks'),
        icon,
        notify,
        store,
        publish: (k) => events.push(k),
      })
      planner.setActive(true, true)
      createNotes(get('notes'), icon, store, {}, planner, notify)
      createCountdown(get('countdown'), icon, store, notify).setActive(true)
      window.store = store
      await store.settled()
    })
    return p
  }
  const value = (p, v) =>
    p.waitForFunction((s) => document.querySelector('textarea').value === s, v)
  const blur = (p) => p.locator('textarea').blur()
  const disk = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('xiyu.widgets.v1')))
  try {
    const [a, b] = await Promise.all([create(), create()])
    await a.fill('textarea', '甲一')
    await value(b, '甲一')
    await blur(a)
    await b.fill('.plan-input', '留在本页的草稿')
    await a.fill('.plan-input', '跨屏待办')
    await a.press('.plan-input', 'Enter')
    await b.locator('.plan-row').waitFor()
    assert.equal(await b.inputValue('.plan-input'), '留在本页的草稿')
    assert.equal(await b.locator('[aria-current=date][data-pending]').count(), 1)
    assert.deepEqual(await b.evaluate(() => events), [])
    await b.fill('#countdown [type=text]', '复盘')
    await b.fill('#countdown [type=date]', '2027-04-04')
    await b.click('#countdown [type=submit]')
    await a.locator('#countdown strong').filter({ hasText: '复盘' }).waitFor()
    await a.locator('textarea').focus()
    await b.fill('textarea', '乙二')
    await a.waitForFunction(() =>
      document.querySelector('[data-share-state]').textContent.includes('正在编辑'),
    )
    assert.equal(await a.inputValue('textarea'), '甲一')
    await a.fill('textarea', '甲二')
    await a.locator('[data-share-conflict]').waitFor()
    assert.equal((await disk(a)).notes.pages[0], '乙二')
    assert.equal(await a.inputValue('textarea'), '甲二')
    await a.click('[data-keep=local]')
    assert.equal((await disk(a)).notes.pages[0], '乙二')
    await a.click('[data-keep=local]')
    await blur(b)
    await value(b, '甲二')
    assert.equal((await disk(b)).tasks.items[0].title, '跨屏待办')
    await b.click('.memo-tabs button:nth-child(2)')
    await Promise.all([a.fill('textarea', '甲屏'), b.fill('textarea', '乙屏')])
    await a.waitForFunction(() => {
      const n = JSON.parse(localStorage.getItem('xiyu.widgets.v1')).notes
      return n.pages[0] === '甲屏' && n.pages[1] === '乙屏'
    })
    await blur(a)
    await blur(b)
    await b.evaluate(() => uninstall())
    await a.fill('textarea', '停用后')
    await a.evaluate(() => store.settled())
    await b.waitForTimeout(120)
    assert.equal(await b.evaluate(() => store.get('notes').pages[0]), '甲屏')
    await b.evaluate(() => install())
    await b.waitForFunction(() => store.get('notes').pages[0] === '停用后')
    await context.close()
    await nativeUpdates(browser, createWorkbench, errors)
    assert.deepEqual(errors, [])
    console.log(
      'Shared cards passed. Shared switch and reload, local-only updates, calendar markers, task draft and automation isolation, countdown, conflict resolution, disjoint writes and unload.',
    )
  } finally {
    await browser.close()
    await server.shutdown()
  }
}
async function nativeUpdates(browser, createWorkbench, errors) {
  const token = 'd'.repeat(64),
    host = createWorkbench({ desktopToken: token, displays: true }).listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + host.address().port + '/'
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1600, height: 1000 },
    reducedMotion: 'reduce',
  })
  context.setDefaultTimeout(6000)
  let widgets = null
  const loaded = new Set()
  const create = async (i) => {
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
      if (r.url().endsWith('/shared-cards.js')) loaded.add(i)
    })
    const display = {
      id: String(i + 2).repeat(64),
      name: '显示器 ' + (i + 1),
      primary: !i,
      multi: true,
      leader: !i,
      width: 1920,
      height: 1080,
    }
    let layout = JSON.stringify({
      version: 1,
      profiles: [{ frames: { home: { notes: [5100, 5050, 3300, 2800] } }, forms: {} }, null, null],
    })
    await p.exposeFunction('host', async ({ ticket, method, params }) => {
      if (ticket !== token) errors.push('invalid ticket')
      if (method === 'display.current') return display
      if (method === 'display.load') return layout
      if (method === 'display.save') {
        layout = params.value
        return true
      }
      if (method === 'widgets.load') return widgets
      if (method === 'widgets.save') {
        errors.push('unexpected echo')
        return false
      }
      if (method === 'apps.list') return []
      if (method.endsWith('.load')) return null
      errors.push(method)
      return null
    })
    await p.addInitScript(() => {
      const bus = new EventTarget()
      window.chrome ??= {}
      window.updated = () =>
        bus.dispatchEvent(
          new MessageEvent('message', { data: { type: 'xiyu.updated', method: 'widgets.save' } }),
        )
      window.chrome.webview = {
        addEventListener: (...args) => bus.addEventListener(...args),
        removeEventListener: (...args) => bus.removeEventListener(...args),
        async postMessage(m) {
          const result = await window.host(m)
          bus.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result } }))
        },
      }
    })
    await p.goto(url)
    return p
  }
  try {
    const windows = await Promise.all([create(0), create(1)])
    const [p, peer] = windows
    const incoming = async (text) => {
      widgets = JSON.stringify({ version: 1, notes: { pages: [text, '', ''], index: 0 } })
      await Promise.all(windows.map((w) => w.evaluate(() => window.updated())))
    }
    const expected = (text) =>
      Promise.all(
        windows.map((w) =>
          w.waitForFunction(
            (s) => document.querySelector('#widget-notes textarea')?.value === s,
            text,
          ),
        ),
      )
    const active = (w, enabled) =>
      w.waitForFunction(
        (on) => document.documentElement.hasAttribute('data-shared-cards') === on,
        enabled,
      )
    const toggle = async (enabled) => {
      await p.keyboard.press('Control+Alt+m')
      await p.click('button[data-enable=crossScreen]')
      await p
        .locator('button[data-enable=crossScreen][aria-pressed=' + enabled + ']:enabled')
        .waitFor()
      await p.click('#components-close')
      await active(peer, enabled)
      assert.equal(
        await peer.evaluate(() => localStorage.getItem('xiyu.cross-screen.v1')),
        enabled ? '1' : null,
      )
    }
    await expected('')
    assert.equal(loaded.size, 0)
    await toggle(true)
    assert.equal(loaded.size, 2)
    await incoming('本地消息')
    await expected('本地消息')
    await peer.reload()
    await expected('本地消息')
    await active(peer, true)
    await incoming('重启后')
    await expected('重启后')
    await toggle(false)
    await incoming('停用后')
    await peer.waitForTimeout(140)
    for (const w of windows) assert.equal(await w.inputValue('#widget-notes textarea'), '重启后')
  } finally {
    await context.close()
    await host.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
