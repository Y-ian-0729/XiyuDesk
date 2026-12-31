const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const token = 'd'.repeat(64)
  const host = createWorkbench({ desktopToken: token, displays: true }).listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(6000)
  const errors = [],
    saves = [],
    loads = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => {
    if (!request.url().startsWith(url) || request.method() !== 'GET')
      errors.push(request.method() + ' ' + request.url())
  })
  const a = { id: 'a'.repeat(64), name: '显示器 1', width: 1920, height: 1080, primary: true }
  const b = { ...a, id: 'b'.repeat(64), name: '显示器 2', primary: false }
  const c = { ...b, id: 'c'.repeat(64), name: '显示器 3' }
  const local = (shape) => ({
    frames: {
      home: { usage: [2250, 1250, 3070, 3200] },
      flow: { composer: [6350, 6720, 3270, 1940] },
    },
    forms: { home: { usage: { shape } }, flow: { composer: { shape } } },
  })
  const documentFor = (shape) =>
    JSON.stringify({ version: 1, profiles: [local(shape), null, null] })
  const layouts = new Map([
    [a.id, documentFor('round')],
    [b.id, documentFor('square')],
  ])
  const common = local('custom')
  common.forms.home.usage.radius = 8
  const state = {
    workspace: JSON.stringify({
      version: 2,
      profiles: [common, { frames: {}, forms: {} }, { frames: {}, forms: {} }],
    }),
  }
  let screen = a,
    release
  const held = new Promise((resolve) => {
    release = resolve
  })
  await page.exposeFunction('bridge', async (m) => {
    if (m.ticket !== token) errors.push('wrong host ticket')
    if (m.method === 'display.current') {
      assert.deepEqual(m.params, {})
      return screen
    }
    if (m.method === 'display.load') {
      assert.deepEqual(Object.keys(m.params), ['id'])
      loads.push(m.params.id)
      return layouts.get(m.params.id) ?? null
    }
    if (m.method === 'display.save') {
      assert.deepEqual(Object.keys(m.params).sort(), ['id', 'value'])
      const data = JSON.parse(m.params.value)
      assert.deepEqual(Object.keys(data).sort(), ['profiles', 'version'])
      assert.equal(data.version, 1)
      assert.equal(data.profiles.length, 3)
      for (const profile of data.profiles)
        if (profile !== null) assert.deepEqual(Object.keys(profile).sort(), ['forms', 'frames'])
      saves.push(m.params.id)
      // The first disk reply is delayed past the switch to the next monitor.
      if (saves.length === 1) await held
      layouts.set(m.params.id, m.params.value)
      return true
    }
    if (m.method === 'apps.list') return []
    const [key, op] = m.method.split('.')
    if (op === 'load') return state[key] ?? null
    if (op === 'save') {
      state[key] = m.params.value
      return true
    }
    errors.push(m.method)
    return null
  })
  await page.addInitScript(() => {
    const bus = new EventTarget()
    window.chrome ??= {}
    window.chrome.webview = {
      addEventListener: (type, listener) => bus.addEventListener(type, listener),
      async postMessage(message) {
        const result = await window.bridge(message)
        bus.dispatchEvent(new MessageEvent('message', { data: { id: message.id, result } }))
        if (message.method === 'display.current') window.displayObserved = result?.id || 'fallback'
      },
    }
    window.resizeCount = 0
    window.addEventListener('resize', () => window.resizeCount++)
  })
  const $ = (s) => page.locator(s).first()
  const click = (s) => $(s).click()
  const cmd = (id) => click('[data-cmd=' + id + ']')
  const shown = (shape, id = 'usage') =>
    $('#desktop.freeboard [data-widget=' + id + '][data-shape=' + shape + ']').waitFor()
  const move = async (target) => {
    screen = target
    await page.evaluate(() => {
      window.displayObserved = ''
      window.dispatchEvent(new Event('focus'))
    })
    await page.waitForFunction((id) => window.displayObserved === id, target?.id || 'fallback')
  }
  const edit = async (shape) => {
    await click('#layout-open')
    await $('#board-select').selectOption('usage')
    await cmd('inspect')
    await click('#frame-inspector [data-shape=' + shape + ']')
    await shown(shape)
  }
  const save = async () => {
    await cmd('save')
    if (await $('[data-cmd=save]').isVisible()) {
      assert.equal(await $('[data-cmd=save]').innerText(), '仍然保存')
      await cmd('save')
    }
    await $('#board-tools').waitFor({ state: 'detached' })
  }
  const saved = (target) => JSON.parse(layouts.get(target.id)).profiles[0]
  try {
    await page.goto(url)
    await shown('round')
    assert.deepEqual(loads, [a.id])
    const before = await page.evaluate(() => window.resizeCount)
    await move(b)
    await shown('square')
    assert.deepEqual(loads, [a.id, b.id])
    assert.equal(await page.evaluate(() => window.resizeCount), before)
    await move(a)
    await shown('round')
    await edit('pill')
    await move(b)
    await $('#board-tools').waitFor()
    await shown('pill')
    if (process.env.XIYU_CAPTURE) {
      await page.mouse.move(0, 0)
      await page.screenshot({ path: 'artifacts/ui19/display-edit.png' })
    }
    await save()
    await shown('square')
    assert.deepEqual(saves, [a.id])
    assert.deepEqual(saved(b), local('square'))
    await edit('round')
    await save()
    release()
    await move(a)
    await shown('pill')
    assert.deepEqual(saves, [a.id, b.id])
    assert.equal(saved(a).forms.home.usage.shape, 'pill')
    assert.equal(saved(b).forms.home.usage.shape, 'round')
    assert.deepEqual(saved(a).forms.flow, local('round').forms.flow)
    assert.deepEqual(saved(b).forms.flow, local('square').forms.flow)
    await page.reload()
    await shown('pill')
    await move(b)
    await shown('round')
    await move(null)
    await shown('custom')
    await move(c)
    await shown('custom')
    assert.ok(loads.includes(c.id))
    assert.deepEqual(JSON.parse(state.workspace).profiles[0], common)
    assert.equal(layouts.has(c.id), false)
    // Editing a new screen creates a distinct local copy of the common layout.
    await edit('round')
    await save()
    await move(null)
    await shown('custom')
    assert.equal(saved(c).forms.home.usage.shape, 'round')
    assert.deepEqual(JSON.parse(state.workspace).profiles[0], common)
    await move(c)
    await shown('round')
    await move(a)
    await shown('pill')
    // A damaged or newer layout must never redirect new edits to screen A.
    const broken = { ...b, id: 'e'.repeat(64), name: '显示器 4' }
    const future = JSON.stringify({ version: 2, profiles: [null, null, null] })
    layouts.set(broken.id, future)
    await move(broken)
    await page.waitForFunction(() => document.body.innerText.includes('显示器布局读取失败'))
    await edit('round')
    await cmd('save')
    if ((await $('[data-cmd=save]').innerText()) === '仍然保存') await cmd('save')
    await page.waitForFunction(() => document.body.innerText.includes('已暂停保存'))
    await cmd('cancel')
    assert.equal(layouts.get(broken.id), future)
    assert.equal(saved(a).forms.home.usage.shape, 'pill')
    await move(a)
    await shown('pill')
    await click('.proj')
    await shown('round', 'composer')
    const draft = $('#draft')
    await draft.fill('这条草稿始终不发送')
    for (const [target, shape] of [
      [b, 'square'],
      [null, 'custom'],
      [a, 'round'],
    ]) {
      await move(target)
      await shown(shape, 'composer')
      assert.equal(await draft.inputValue(), '这条草稿始终不发送')
      assert.ok(await draft.evaluate((node) => node === document.activeElement))
    }
    assert.deepEqual(saves, [a.id, b.id, c.id])
    assert.deepEqual(errors, [])
    console.log(
      'Display layouts passed: same-size focus change, edit pinned to original, delayed save, reload, fallback, damaged-file protection, shared settings and draft isolation.',
    )
  } finally {
    release()
    await browser.close()
    await host.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
