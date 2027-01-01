const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const token = '2'.repeat(64),
    server = createWorkbench({ desktopToken: token, displays: true }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port + '/'
  const b = await chromium.launch()
  const pages = await b.newContext({
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    viewport: { width: 1600, height: 1000 },
  })
  let reject = false
  const shared = {
    widgets: JSON.stringify({ version: 1, notes: { pages: ['私密正文', '', ''], index: 0 } }),
    workspace: JSON.stringify({
      version: 2,
      active: 0,
      profiles: [0, 1, 2].map(() => ({ frames: {}, forms: {} })),
    }),
  }
  const errors = [],
    docs = new Map(),
    saves = []
  const targets = [0, 1].map((i) => ({
    id: 'ab'[i].repeat(64),
    name: '显示器 ' + (i + 1),
    width: 1920,
    height: 1080,
    primary: !i,
    multi: true,
    leader: !i,
  }))
  const read = (i) => JSON.parse(docs.get(targets[i].id))
  async function client(i) {
    const p = await pages.newPage()
    p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(origin) || r.method() !== 'GET') errors.push(r.url())
    })
    const t = targets[i]
    await p.exposeFunction('bridge', async ({ ticket, method, params }) => {
      if (ticket !== token) errors.push('unexpected token')
      if (method === 'display.current') return t
      if (method.startsWith('display.')) {
        if (params.id !== t.id) errors.push('cross-display request')
        if (method === 'display.load') return docs.get(t.id) ?? null
        if (method === 'display.save') {
          await new Promise((res) => setTimeout(res, i ? 15 : 45))
          if (reject && i) return false
          docs.set(t.id, params.value)
          saves.push(i)
          return true
        }
      }
      if (method === 'apps.list') return []
      const [k, op] = method.split('.')
      if (op === 'load') return shared[k] ?? null
      if (op === 'save') {
        errors.push('layout leaked into ' + method)
        return false
      }
      errors.push(method)
      return null
    })
    await p.addInitScript(() => {
      window.outbound = []
      window.BroadcastChannel = class extends BroadcastChannel {
        postMessage(data) {
          if (this.name === 'xiyu.layout-tools.v1') window.outbound.push(data)
          return super.postMessage(data)
        }
      }
      const bus = new EventTarget()
      window.chrome ??= {}
      window.chrome.webview = {
        addEventListener: (...args) => bus.addEventListener(...args),
        removeEventListener: (...args) => bus.removeEventListener(...args),
        async postMessage(m) {
          const result = await window.bridge(m)
          bus.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result } }))
        },
      }
    })
    await p.goto(origin)
    await p.locator('#plot').waitFor()
    return p
  }
  const source = {
    frames: {
      home: {
        cards: 0,
        usage: [2100, 1200, 4600, 3600],
        dial: [7000, 1200, 2500, 3600],
        notes: [2150, 5300, 3200, 3350],
        tasks: [5700, 5300, 3600, 3350],
      },
    },
    forms: {
      home: {
        notes: { material: 'glass', rotate: 9, group: 2 },
        tasks: { material: 'mist', group: 2 },
      },
    },
  }
  const dest = {
    frames: { home: { cards: 0, usage: [2100, 1200, 4600, 3600], dial: [7000, 1200, 2500, 3600] } },
    forms: { home: { usage: { locked: true } } },
  }
  for (const i of [0, 1])
    docs.set(
      targets[i].id,
      JSON.stringify({ version: 1, profiles: [i ? dest : source, null, null] }),
    )
  const enable = async (p, peer) => {
    await p.keyboard.press('Control+Alt+m')
    await p.click('[data-enable=crossScreen]')
    await p.waitForSelector('[data-enable=crossScreen][aria-pressed=true]:enabled')
    await p.click('#components-close')
    await peer.waitForFunction(() => document.documentElement.hasAttribute('data-shared-cards'))
    assert.equal(await peer.evaluate(() => localStorage.getItem('xiyu.cross-screen.v1')), '1')
  }
  const tools = async (p) => {
    await p.click('#layout-open')
    await p.click('[data-tx=toggle]')
  }
  const save = async (p) => {
    await p.click('[data-cmd=save]')
    if (await p.locator('[data-cmd=save]').isVisible()) await p.click('[data-cmd=save]')
    await p.locator('#board-tools').waitFor({ state: 'detached' })
  }
  const waitMsg = (p, regex) =>
    p.locator('#layout-transfer [role=status]').filter({ hasText: regex }).waitFor()
  const pick = (p, id) => p.selectOption('#board-select', id)
  const visible = (p, id) => p.locator('[data-frame=' + id + ']').waitFor()
  const missing = (p, id) => p.locator('[data-frame=' + id + ']').waitFor({ state: 'detached' })
  const move = (p) => p.click('[data-peer]')
  const accept = (p) => p.click('[data-tx=accept]')
  const cancel = (p) => p.click('[data-cmd=cancel]')
  let a, c
  try {
    ;[a, c] = await Promise.all([client(0), client(1)])
    await enable(a, c)
    await Promise.all([a, c].map(tools))
    await pick(a, 'notes')
    await a.keyboard.press('Control+c')
    await c.waitForSelector('[data-tx=paste]:enabled')
    await c.keyboard.press('Control+v')
    await visible(c, 'notes')
    await visible(c, 'tasks')
    assert.equal(await c.locator('[data-widget=notes]').getAttribute('data-material'), 'glass')
    await c.keyboard.press('Control+z')
    await missing(c, 'notes')
    await pick(a, 'usage')
    await a.keyboard.press('Control+c')
    await a.waitForTimeout(140)
    await c.click('[data-tx=paste]')
    await waitMsg(c, /锁定/)
    await Promise.all([a, c].map(cancel))
    await Promise.all([a, c].map(tools))
    await pick(a, 'notes')
    await move(a)
    await accept(c)
    await cancel(c)
    await waitMsg(a, /原件已保留/)
    await visible(a, 'notes')
    await tools(c)
    await move(a)
    await accept(c)
    reject = true
    await save(c)
    await waitMsg(a, /原件已保留/)
    await visible(a, 'notes')
    assert.equal(read(1).profiles[0].frames.home.notes, undefined)
    reject = false
    await c.reload()
    await c.locator('#plot').waitFor()
    await tools(c)
    await a.locator('[data-peer]').waitFor()
    const old = await a.locator('[data-frame=notes]').boundingBox()
    const target = await a.locator('[data-peer]').boundingBox()
    await a.mouse.move(old.x + old.width / 2, old.y + old.height / 2)
    await a.mouse.down()
    await a.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 })
    await a.mouse.up()
    await accept(c)
    if (process.env.XIYU_CAPTURE) await c.screenshot({ path: 'artifacts/ui21/handoff.png' })
    await visible(a, 'notes')
    await save(c)
    await missing(a, 'notes')
    assert.equal(read(1).profiles[0].forms.home.notes.rotate, 9)
    assert.equal(
      read(1).profiles[0].forms.home.notes.group,
      read(1).profiles[0].forms.home.tasks.group,
    )
    await a.keyboard.press('Control+z')
    await visible(a, 'notes')
    await a.keyboard.press('Control+y')
    await missing(a, 'notes')
    await save(a)
    await a.waitForTimeout(180)
    assert.equal(read(0).profiles[0].frames.home.notes, undefined)
    for (const p of [a, c]) {
      assert.equal(await p.locator('#layout-transfer').count(), 0)
      const sent = await p.evaluate(() => window.outbound)
      assert.ok(sent.length > 0)
      assert.ok(!JSON.stringify(sent).includes('私密正文'))
    }
    assert.deepEqual(errors, [])
    console.log(
      'Transfer passed: one-switch activation across windows, grouped copy/paste, locked conflict, cancel, disk failure, drag, confirmed move, independent saves, reload, undo and content isolation.',
    )
  } catch (e) {
    console.error(errors, saves)
    for (const p of [a, c])
      if (p)
        console.error(
          await p.locator('#layout-transfer').allTextContents(),
          await p.locator('#components-center [data-error]').allTextContents(),
        )
    throw e
  } finally {
    await b.close()
    await server.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
