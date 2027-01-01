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
  const shared = {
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
  const shapes = ['round', 'pill'],
    presets = ['专注', '项目'],
    colors = ['gold', 'leaf']
  async function prepare(p, i) {
    await p.keyboard.press('Control+Alt+' + (i + 2))
    await p.keyboard.press('Control+,')
    await p.click('[data-setting=palette][data-choice=' + colors[i] + ']')
    await p.click('[data-studio-tab=scenes]')
    assert.equal(await p.locator('[data-monitor]').innerText(), targets[i].name)
    await p.click('[data-scene-command=add]')
    await p.selectOption('[data-scene-field=when]', i ? 'narrow' : 'wide')
    await p.click('#studio [data-act=close]')
    await p.click('#layout-open')
    await p.selectOption('#board-select', 'usage')
    await p.click('[data-cmd=layers]')
    assert.ok(
      (await p.locator('#board-layers [data-display]').innerText()).includes(
        i ? '独立工作台' : '多屏主窗口',
      ),
    )
    await p.click('[data-cmd=inspect]')
    await p.click('#frame-inspector [data-shape=' + shapes[i] + ']')
    const angle = p.locator('[data-field=rotate]')
    await angle.fill(i ? '-12' : '16')
    await angle.press('Enter')
  }
  const save = async (p) => {
    await p.click('[data-cmd=save]')
    if (await p.locator('[data-cmd=save]').isVisible()) await p.click('[data-cmd=save]')
    await p.locator('#board-tools').waitFor({ state: 'detached' })
  }
  try {
    const [a, c] = await Promise.all([client(0), client(1)])
    await Promise.all([prepare(a, 0), prepare(c, 1)])
    await save(c)
    assert.equal(await a.locator('#frame-inspector').isVisible(), true)
    await save(a)
    await a.waitForTimeout(300)
    for (const i of [0, 1]) {
      const d = read(i)
      assert.equal(d.active, i + 1)
      assert.equal(d.switches[0].when, i ? 'narrow' : 'wide')
      const form = d.profiles[i + 1].forms.home.usage
      assert.equal(form.shape, shapes[i])
      assert.equal(form.rotate, i ? -12 : 16)
      assert.ok(d.looks[i + 1])
      assert.equal(d.profiles[2 - i], null)
      assert.ok(!JSON.stringify(d).includes(targets[i].id))
    }
    const restore = async (p, i) => {
      await p.reload()
      await p.locator('[data-widget=usage][data-shape=' + shapes[i] + ']').waitFor()
      assert.ok((await p.locator('#settings-open').getAttribute('title')).includes(presets[i]))
      await p.keyboard.press('Control+,')
      assert.equal(
        await p.locator('[data-setting=palette][aria-pressed=true]').getAttribute('data-choice'),
        colors[i],
      )
      await p.click('#studio [data-act=close]')
      await p.click('.proj')
      await p.fill('#draft', '未发送的草稿 ' + i)
    }
    await Promise.all([restore(a, 0), restore(c, 1)])
    await a.keyboard.press('Control+Alt+1')
    await a.waitForTimeout(220)
    assert.equal(read(0).active, 0)
    assert.equal(read(1).active, 2)
    assert.equal(await c.inputValue('#draft'), '未发送的草稿 1')
    assert.equal(await a.inputValue('#draft'), '未发送的草稿 0')
    assert.ok(saves.includes(0) && saves.includes(1))
    assert.deepEqual(errors, [])
    console.log(
      'Concurrent screens passed: two pages, same resolution, parallel editors, delayed writes, distinct slots, conditions, colors, rotation, reload, draft isolation.',
    )
  } catch (e) {
    console.error(errors, saves)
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
