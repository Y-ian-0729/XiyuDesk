// Observe the real mounted canvas in a disposable preview. No profile or native bridge.
const { once } = require('node:events')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const base = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  try {
    const p = await browser.newPage({
      viewport: { width: 1580, height: 1020 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(8000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(base) || r.method() !== 'GET') errors.push(r.method() + ' ' + r.url())
    })
    // Count only listeners this canvas installs on long-lived page objects.
    await p.addInitScript(() => {
      const add = EventTarget.prototype.addEventListener,
        remove = EventTarget.prototype.removeEventListener
      const tracked = new Set()
      EventTarget.prototype.addEventListener = function (type, fn, opts) {
        if (
          (this === window || this === document || this.id === 'utilities') &&
          /(?:calendar|countdown|planner|peek|widgets|weather|resources|kmp|moyi)\.js/.test(
            new Error().stack.split('\n')[2] || '',
          )
        ) {
          const row = { target: this, type, fn }
          tracked.add(row)
          if (opts?.signal)
            add.call(opts.signal, 'abort', () => tracked.delete(row), { once: true })
        }
        return add.call(this, type, fn, opts)
      }
      EventTarget.prototype.removeEventListener = function (type, fn, ...opts) {
        for (const o of tracked)
          if (o.target === this && o.type === type && o.fn === fn) tracked.delete(o)
        return remove.call(this, type, fn, ...opts)
      }
      const observers = new Set()
      window.MutationObserver = class extends MutationObserver {
        observe(target, ...args) {
          if (
            target === document.body &&
            /(?:calendar|countdown|planner|weather|resources)\.js/.test(new Error().stack)
          )
            observers.add(this)
          super.observe(target, ...args)
        }
        disconnect() {
          observers.delete(this)
          super.disconnect()
        }
      }
      window.residue = () => ({
        listeners: [...tracked].map((o) => o.type),
        observers: observers.size,
        nodes: document.querySelectorAll(
          '.utility-card,#utility-peek,#widget-rescue,.library-links,.km-dialog,.my-modal,.frame-surface,[data-widget],[data-widget-off]',
        ).length,
      })
    })
    // Wrap the public factory in this test browser only, so all generations
    // receive the original workbench dependencies without a navigation.
    await p.route('**/canvas.js*', async (r) => {
      const res = await r.fetch()
      const js = (await res.text()).replace(
        'export function createCanvas(',
        'export function createCanvas(options){window.makeCanvas=()=>window.currentCanvas=mount(options);return makeCanvas()} function mount(',
      )
      await r.fulfill({ response: res, body: js })
    })
    await p.goto(base)
    await p.waitForSelector('#plot')
    await p.click('#widgets-open')
    for (const id of [
      'calendar',
      'tasks',
      'notes',
      'resources',
      'weather',
      'countdown',
      'kmpCards',
      'moyiWrite',
    ])
      await p.click('[data-toggle=' + id + ']')
    await p.click('[data-cmd=arrange]')
    await p.click('[data-cmd=save]')
    await p.waitForSelector('#widget-notes textarea')
    await p.fill('#widget-notes textarea', '保留便签')
    await p.fill('.plan-input', '测试未提交')
    assert.match(await p.evaluate(() => currentCanvas.blockChange()), /待办/)
    await p.press('.plan-input', 'Enter')
    await p.waitForSelector('.plan-row')
    const position = () =>
      p
        .locator('#widget-notes')
        .evaluate((el) =>
          ['--fx', '--fy', '--fw', '--fh'].map((key) => el.style.getPropertyValue(key)),
        )
    const original = await position()
    assert(original.every(Boolean))
    await p.evaluate(() => {
      window.stable = document.querySelector('#plot')
    })
    for (let i = 0; i < 3; i++) {
      await p.waitForSelector('.my-panel')
      await p.waitForSelector('.km-list')
      await p.waitForSelector('.rs-panel')
      await p.waitForSelector('.wx')
      await p.waitForSelector('.goal-pad')
      assert.deepEqual(await position(), original)
      await p.evaluate(() => currentCanvas.links.open())
      await p.waitForSelector('.library-links[open]')
      await p.keyboard.press('Escape')
      assert.equal(await p.evaluate(() => currentCanvas.blockChange()), '')
      assert.equal(await p.evaluate(() => currentCanvas.settled()), true)
      await p.evaluate(() => currentCanvas.peek.open('notes'))
      await p.waitForSelector('#utility-peek[open] textarea')
      assert.equal(await p.locator('#widget-notes textarea').inputValue(), '保留便签')
      assert.match(await p.locator('.plan-row').first().innerText(), /测试未提交/)
      const live = await p.evaluate(() => residue())
      assert(live.observers > 0 && live.listeners.length > 0 && live.nodes > 0)
      await p.evaluate(() => {
        currentCanvas.dispose()
        currentCanvas.dispose()
      })
      assert.equal(await p.evaluate(() => stable === document.querySelector('#plot')), true)
      const left = await p.evaluate(() => residue())
      assert.deepEqual(left, { listeners: [], observers: 0, nodes: 0 })
      if (i < 2) await p.evaluate(() => makeCanvas().refresh())
    }
    assert.deepEqual(errors, [])
    console.log(
      'Canvas lifecycle passed: 3 mounts, task draft guard, placement, note and task retention, stable project node, listener and observer disposal.',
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
