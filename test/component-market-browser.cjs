const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createServer } = require('node:http')
const { generateKeyPairSync } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { componentFiles: files } = await import('../server/component-files.js')
  const { createComponentStore, buildCatalog } = await import('../server/component-store.js')
  const keys = generateKeyPairSync('ed25519')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xiyu-hot-'))
  const root = path.join(temp, 'components')
  const web = path.join(temp, 'web')
  fs.cpSync(path.resolve('web'), web, { recursive: true })
  const v1 = '0.24.0',
    v2 = '0.24.1'
  const publish = async (dir, version) => buildCatalog({ dir, files, web, version, ...keys })
  let source = path.join(temp, 'a'),
    corrupt = false,
    offline = false
  const requests = []
  await publish(source, v1)
  const market = createServer((req, res) => {
    const file = path.basename(req.url)
    requests.push(file)
    if (offline || !fs.existsSync(path.join(source, file))) {
      res.writeHead(503)
      res.end()
      return
    }
    const data = fs.readFileSync(path.join(source, file))
    if (corrupt && file === 'notes.xiyu') data[data.length - 1] ^= 1
    res.end(data)
  }).listen(0, '127.0.0.1')
  await once(market, 'listening')
  const url = (s) => 'http://127.0.0.1:' + s.address().port + '/'
  const store = createComponentStore({
    root,
    files,
    publicKey: keys.publicKey,
    source: url(market),
  })
  const app = createWorkbench({ packs: 'web', componentStore: store }).listen(0, '127.0.0.1')
  await once(app, 'listening')
  const base = url(app)
  const browser = await chromium.launch()
  const issues = []
  try {
    const context = await browser.newContext({
      locale: 'zh-CN',
      reducedMotion: 'reduce',
      viewport: { width: 1600, height: 1000 },
    })
    const fresh = async () => {
      const page = await context.newPage()
      page.setDefaultTimeout(6500)
      page.on('pageerror', (err) => {
        issues.push(err.message)
        console.error(err)
      })
      page.on('response', (r) => {
        if (r.status() >= 400 && !r.url().endsWith('/api/components'))
          issues.push([r.status(), r.url()])
      })
      await page.goto(base)
      await page.waitForSelector('#plot')
      return page
    }
    const p = await fresh(),
      q = await fresh()
    const click = (selector) => p.click(selector)
    const status = () => p.locator('#pack-center [role=status]').innerText()
    const ready = async () => {
      await p.waitForSelector('#pack-center [data-refresh]:enabled')
    }
    const open = async () => {
      await click('#packs-open')
      await ready()
    }
    const close = async () => {
      await click('#pack-center [data-close]')
      await p.waitForSelector('#pack-center', { state: 'detached' })
    }
    async function change(id, op = 'install') {
      const start = '[data-' + (op === 'update' ? 'upgrade' : 'toggle') + '=' + id + ']'
      await click(start)
      if (op === 'remove') await click('[data-toggle=' + id + '].danger')
      await ready()
      assert.match(await status(), /已安装|已更新|已卸载/, id + ' ' + op + ' ' + (await status()))
      assert.equal(await p.locator('[data-open=' + id + ']').count(), op === 'remove' ? 0 : 1)
      assert.equal(fs.existsSync(path.join(root, id + '.xiyu')), op !== 'remove')
    }
    const shot = async (name) => {
      if (process.env.XIYU_CAPTURE) await p.screenshot({ path: 'artifacts/ui24/' + name + '.png' })
    }
    const noSource = await fetch(base + 'desk-tools.js')
    assert.equal(noSource.status, 404)
    const denied = await fetch(base + 'api/components', { method: 'POST', body: '{}' })
    assert.equal(denied.status, 403)
    assert.deepEqual(requests, [])
    await click('[data-proj="0"]')
    await p.fill('#draft', '保留未发送的项目输入')
    await p.evaluate(() => {
      window.originalInput = document.querySelector('#draft')
    })
    await open()
    assert.equal(await p.locator('[data-pack]').count(), 25)
    assert.equal(await p.locator('[data-open]').count(), 0)
    assert.deepEqual(requests, ['catalog.json'])
    await shot('fresh')
    await change('notes')
    assert.deepEqual(requests, ['catalog.json', 'notes.xiyu'])
    await click('[data-open=notes]')
    await p.fill('#widget-notes textarea', '热更新前的内容')
    await p.waitForFunction(() =>
      localStorage.getItem('xiyu.widgets.v1')?.includes('热更新前的内容'),
    )
    await p.keyboard.press('Escape')
    await open()
    await change('dock')
    await q.waitForSelector('#dock')
    await change('music')
    await change('focus')
    await shot('market')
    const next = path.join(temp, 'b')
    fs.appendFileSync(
      path.join(web, 'desk-tools.js'),
      '\ndocument.documentElement.dataset.updatedNote="yes"\n',
    )
    await publish(
      next,
      Object.fromEntries(Object.keys(files).map((id) => [id, id === 'notes' ? v2 : v1])),
    )
    source = next
    await click('[data-refresh]')
    await ready()
    assert.equal(await p.locator('[data-upgrade]').count(), 1)
    await shot('update')
    corrupt = true
    await click('[data-upgrade=notes]')
    await ready()
    assert.match(await status(), /校验|版本/)
    assert.equal(store.version('notes'), v1)
    corrupt = false
    await change('notes', 'update')
    assert.equal(store.version('notes'), v2)
    await click('[data-open=notes]')
    await p.waitForSelector('#widget-notes textarea')
    assert.equal(await p.inputValue('#widget-notes textarea'), '热更新前的内容')
    assert.equal(await p.evaluate(() => document.documentElement.dataset.updatedNote), 'yes')
    await p.keyboard.press('Escape')
    await open()
    await change('notes', 'remove')
    assert.equal((await fetch(base + 'desk-tools.js?c=notes&v=0.24.1&i=2')).status, 404)
    await change('notes')
    for (const id of Object.keys(files)) {
      if (store.version(id)) continue
      await change(id)
    }
    assert.equal(await p.locator('[data-open]').count(), 25)
    await shot('complete')
    await close()
    assert(await p.evaluate(() => document.querySelector('#draft') === window.originalInput))
    assert.equal(await p.inputValue('#draft'), '保留未发送的项目输入')
    await click('#widgets-open')
    await p.waitForSelector('#widget-library [data-toggle=notes]')
    await click('#widget-library [data-toggle=notes]')
    await click('[data-cmd=save]')
    await p.waitForSelector('#widget-notes textarea')
    await open()
    await change('notes', 'remove')
    await p.waitForSelector('#widget-notes', { state: 'detached' })
    await change('notes')
    await p.waitForSelector('#widget-notes textarea')
    assert.equal(await p.inputValue('#widget-notes textarea'), '热更新前的内容')
    await click('[data-open=crossScreen]')
    await click('[data-enable=crossScreen]')
    await p.waitForSelector('html[data-shared-cards]', { state: 'attached' })
    await click('[data-enable=crossScreen]')
    await p.waitForSelector('html[data-shared-cards]', { state: 'detached' })
    await p.keyboard.press('Escape')
    await open()
    for (const id of Object.keys(files).reverse()) if (id !== 'notes') await change(id, 'remove')
    await close()
    await q.waitForSelector('#dock', { state: 'detached' })
    assert.equal(
      await p
        .locator(
          '#dock,#miniMusic,#studio-open,#market-open,#mo-open,#links-open,#focus-widget .focus-panel',
        )
        .count(),
      0,
    )
    assert(await p.evaluate(() => document.querySelector('#draft') === window.originalInput))
    assert.equal(await p.inputValue('#draft'), '保留未发送的项目输入')
    assert.deepEqual(
      fs.readdirSync(root).filter((f) => f.endsWith('.xiyu')),
      ['notes.xiyu'],
    )
    offline = true
    await p.reload()
    await open()
    assert.match(await status(), /暂时无法连接/)
    await click('[data-open=notes]')
    await p.waitForSelector('#widget-notes textarea')
    assert.equal(await p.inputValue('#widget-notes textarea'), '热更新前的内容')
    assert.deepEqual(issues, [])
    console.log(
      'Market passed. Verified single downloads, signed updates, tamper rejection, 25 installs and removals, draft identity, multi-window switches, card data and offline startup.',
    )
  } finally {
    await browser.close()
    await app.shutdown()
    market.closeAllConnections()
    market.close()
    fs.rmSync(temp, { recursive: true, force: true })
  }
}
run().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
