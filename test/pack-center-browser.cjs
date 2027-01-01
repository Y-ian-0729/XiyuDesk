const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const b = await chromium.launch()
  const token = '9'.repeat(64)
  const errors = []
  const host = async (opts) => {
    const s = createWorkbench(opts).listen(0, '127.0.0.1')
    await once(s, 'listening')
    return s
  }
  const web = await host({ packs: 'web' })
  const native = await host({
    packs: 'native',
    desktopToken: token,
    studio: true,
    displays: true,
    crossScreen: true,
  })
  const origin = (s) => 'http://127.0.0.1:' + s.address().port + '/'
  const key = 'xiyu.packs.v1'
  try {
    const p = await b.newPage({
      locale: 'zh-CN',
      viewport: { width: 1600, height: 1000 },
      reducedMotion: 'reduce',
    })
    const files = new Set()
    p.setDefaultTimeout(9000)
    p.on('request', (r) => {
      if (!r.url().startsWith(origin(web)) || r.method() !== 'GET') errors.push(r.url())
      files.add(new URL(r.url()).pathname.slice(1))
    })
    p.on('pageerror', (e) => errors.push(e.message))
    const selected = () => p.evaluate((k) => JSON.parse(localStorage.getItem(k)).installed, key)
    const click = (s) => p.click(s)
    const show = async () => {
      await click('#packs-open')
      await p.waitForSelector('#pack-center[open]')
    }
    const change = (id) => click('[data-toggle=' + id + ']')
    const shot = async (name) => {
      if (!process.env.XIYU_CAPTURE) return
      await p.mouse.move(1, 1)
      await p.screenshot({ path: 'artifacts/ui23/' + name + '.png' })
    }
    const apply = async () => {
      files.clear()
      await Promise.all([p.waitForEvent('domcontentloaded'), click('#pack-center [data-apply]')])
      await p.waitForSelector('#plot')
    }
    await p.goto(origin(web))
    await p.waitForSelector('#plot')
    await shot('lite')
    assert.deepEqual(await selected(), ['sessions'])
    const unloaded = [
      'applications',
      'ambient',
      'music',
      'focus',
      'widgets',
      'studio',
      'canvas',
      'pack-center',
      'market',
      'personal',
      'tutor',
      'components',
      'session-pack',
      'mirror',
      'scene-panel',
      'organize',
      'software',
      'studio-host',
      'studio-rules',
      'planner',
      'calendar',
      'countdown',
      'desk-tools',
      'library',
      'archive',
    ]
    for (const module of unloaded) assert(!files.has(module + '.js'), module)
    await show()
    assert.equal(await p.locator('[data-pack]').count(), 25)
    assert.equal(await p.locator('[data-pack=crossScreen]').count(), 1)
    assert(!files.has('components.js'))
    assert(!files.has('scenes.css'))
    await shot('center')
    await p.fill('#pack-center input', 'QQ')
    assert.equal(await p.locator('[data-pack]').count(), 1)
    await p.fill('#pack-center input', '')
    for (const id of [
      'calendar',
      'tasks',
      'notes',
      'countdown',
      'apps',
      'dock',
      'organizer',
      'software',
      'studio',
      'market',
      'extensions',
    ]) {
      assert.equal(await p.locator('[data-pack=' + id + ']').count(), 1)
    }
    await change('music')
    await change('notes')
    await change('focus')
    await change('weather')
    await change('dock')
    await shot('selection')
    await click('#pack-center [data-reset]')
    assert.equal(await p.locator('[data-change=true]').count(), 0)
    for (const id of ['music', 'notes', 'dock', 'focus']) await change(id)
    await apply()
    await p.waitForSelector('#miniMusic .nowToggle')
    assert(files.has('applications.js') && files.has('music.js') && files.has('focus.js'))
    assert(!files.has('planner.js'))
    await p.keyboard.press('Alt+q')
    await click('[data-peek=notes]')
    await p.fill('#widget-notes textarea', '保存在原来的便签里')
    await p.waitForFunction(() =>
      localStorage.getItem('xiyu.widgets.v1')?.includes('保存在原来的便签里'),
    )
    await p.keyboard.press('Escape')
    await show()
    await click('[data-preset=empty]')
    await apply()
    assert.deepEqual(await selected(), [])
    for (const module of unloaded) assert(!files.has(module + '.js'), module)
    assert(
      !(await p
        .locator(
          '#miniMusic,#dock,[data-act=import],#links-open,#studio-open,#market-open,#mo-open',
        )
        .count()),
    )
    await click('[data-proj="0"]')
    await p.fill('#draft', '这是一段未发送的输入')
    await show()
    await change('notes')
    assert(await p.locator('#pack-center [data-apply]').isDisabled())
    await click('#pack-center [data-later]')
    await p.locator('#pack-center').waitFor({ state: 'detached' })
    assert.deepEqual(await selected(), ['notes'])
    assert.equal(await p.inputValue('#draft'), '这是一段未发送的输入')
    await p.reload()
    await p.waitForSelector('#plot')
    await show()
    await click('[data-open=notes]')
    await p.waitForFunction(
      () => document.querySelector('#widget-notes textarea')?.value === '保存在原来的便签里',
    )
    await p.keyboard.press('Escape')
    await show()
    await change('crossScreen')
    await p.waitForSelector('#components-center[open]')
    await click('[data-enable=crossScreen]')
    await p.waitForSelector('html[data-shared-cards]', { state: 'attached' })
    await p.keyboard.press('Escape')
    await show()
    await click('[data-preset=initial]')
    await apply()
    assert.deepEqual(await selected(), ['sessions'])
    await p.waitForSelector('html[data-shared-cards]', { state: 'attached' })
    await p.evaluate((k) => localStorage.removeItem(k), key)
    await p.reload()
    await p.waitForSelector('#plot')
    assert.equal((await selected()).length, 24)
    await shot('full')
    await show()
    for (const width of [1024, 720, 470]) {
      await p.setViewportSize({ width, height: 680 })
      assert(
        await p
          .locator('#pack-center')
          .evaluate(
            (d) =>
              d.clientWidth >= d.scrollWidth &&
              d.querySelector('.pack-area').scrollWidth <=
                d.querySelector('.pack-area').clientWidth,
          ),
      )
    }
    // Each item has a working first action on an otherwise empty desktop.
    // Cross-screen has its own confirmation flow, exercised above.
    await p.setViewportSize({ width: 1280, height: 760 })
    const entry = {
      sessions: '#pop .modal',
      archive: '#pop .modal',
      focus: '.focus-editor[open]',
      translation: '[data-tutor-translate]',
      apps: '#shelf',
      dock: '#shelf',
      organizer: '#pop .modal',
      music: '#music-player',
      wallpaper: 'body.watching',
      designer: '#board-tools',
      scenes: '[data-scene-command=add]',
      studio: '#rule-studio[open]',
      software: '#rule-studio[open] [data-new]',
      market: '#theme-market .market-card',
      extensions: '#theme-market [data-market=install]',
      calendar: '#widget-calendar .plan-cal',
      tasks: '#widget-tasks .plan-tasks',
      notes: '#widget-notes .memo-pad',
      countdown: '#widget-countdown .goal-pad',
      moyi: '#widget-moyiWrite .my-panel',
      kmp: '#widget-kmpCards .km-list',
      explain: '#widget-kmpAsk .km-quote',
      weather: '#widget-weather .wx',
      resources: '#widget-resources .rs-browser',
    }
    const { ids } = await import('../web/packs.js')
    assert.deepEqual(Object.keys(entry).sort(), [...ids].sort())
    for (const id of ids) {
      await p.evaluate(
        ({ key, id }) => {
          localStorage.clear()
          localStorage.setItem(key, JSON.stringify({ version: 2, installed: [id] }))
        },
        { key, id },
      )
      await p.reload()
      await show()
      assert.equal(await p.locator('#pack-center [data-open]').count(), 1, id)
      await click('#pack-center [data-open=' + id + ']')
      await p.waitForSelector(entry[id], { state: id === 'wallpaper' ? 'attached' : 'visible' })
      assert.deepEqual(await selected(), [id])
    }
    await p.close()
    let value = null,
      fail = false
    const calls = []
    const a = await b.newPage({ viewport: { width: 1600, height: 1000 } })
    a.setDefaultTimeout(9000)
    a.on('pageerror', (e) => errors.push(e.message))
    await a.exposeFunction('bridge', (m) => {
      assert.equal(m.ticket, token)
      calls.push(m.method)
      if (m.method === 'packs.load') return { value, legacy: false }
      if (m.method === 'packs.save') {
        if (fail) return 'write-error'
        if (m.params.previous !== value) return false
        value = m.params.value
        return true
      }
      if (m.method === 'display.current') return null
      if (['workspace.load', 'background.load', 'dock.load'].includes(m.method)) return null
      errors.push(m.method)
      return null
    })
    await a.addInitScript(() => {
      const bus = new EventTarget()
      window.chrome ??= {}
      window.chrome.webview = {
        addEventListener: (...args) => bus.addEventListener(...args),
        async postMessage(m) {
          const result = await window.bridge(m)
          bus.dispatchEvent(
            new MessageEvent('message', {
              data:
                result === 'write-error'
                  ? { id: m.id, error: '组件清单写入失败' }
                  : { id: m.id, result },
            }),
          )
        },
      }
    })
    await a.goto(origin(native))
    await a.waitForSelector('#plot')
    assert.deepEqual(JSON.parse(value).installed, ['sessions'])
    assert.equal(calls[0], 'packs.load')
    await a.keyboard.press('Control+Alt+p')
    await a.click('#pack-center [data-toggle=dock]')
    fail = true
    await a.click('#pack-center [data-apply]')
    await a.waitForFunction(() =>
      document.querySelector('#pack-center [role=status]')?.textContent.includes('保存失败'),
    )
    assert.deepEqual(JSON.parse(value).installed, ['sessions'])
    fail = false
    await Promise.all([a.waitForEvent('domcontentloaded'), a.click('#pack-center [data-apply]')])
    await a.waitForSelector('#dock')
    assert.deepEqual(JSON.parse(value).installed, ['sessions', 'dock'])
    assert(!calls.includes('sessions.connect'))
    assert.deepEqual(errors, [])
    console.log(
      'Component center passed: cold start, batch selection, immediate and deferred changes, draft protection, independent cross-screen state, retained notes, legacy migration and native save failure.',
    )
  } finally {
    await b.close()
    await web.shutdown()
    await native.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
