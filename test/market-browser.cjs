const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const { readFile } = require('node:fs/promises')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { examples } = await import('../web/extensions.js')
  const server = createWorkbench().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const browser = await chromium.launch()
  const errors = []
  try {
    let page
    const $ = (s) => page.locator(s).first(),
      click = (s) => $(s).click(),
      cmd = (id) => click('[data-market="' + id + '"]')
    const key = (k) => page.keyboard.press(k)
    const open = async () => {
      await click('#market-open')
      await $('#theme-market').waitFor()
    }
    const profile = () =>
      page.evaluate(() => JSON.parse(localStorage.getItem('xiyu.workspace.v1')).profiles[0])
    async function fresh() {
      page = await browser.newPage({
        viewport: { width: 1600, height: 1000 },
        locale: 'zh-CN',
        reducedMotion: 'reduce',
      })
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('request', (r) => {
        if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
      })
      page.setDefaultTimeout(5500)
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (value) => {
              window.fixtureClipboard = value
            },
          },
        }),
      )
      await page.goto(url)
      await $('#plot').waitFor()
    }
    async function capture(name) {
      if (!process.env.XIYU_CAPTURE) return
      await page.mouse.move(0, 0)
      await page.waitForTimeout(240)
      await page.screenshot({ path: 'docs/' + name + '.png' })
    }
    async function download() {
      const wait = page.waitForEvent('download')
      await cmd('export')
      const file = await wait
      assert.match(file.suggestedFilename(), /\.(xiyu|widget)\.json$/)
      return readFile(await file.path(), 'utf8')
    }
    await fresh()
    await open()
    assert.equal(await page.locator('.market-card').count(), 9)
    await capture('market')
    await $('.market-search input').fill('跨时区')
    assert.equal(await page.locator('.market-card').count(), 1)
    await cmd('favorite')
    await cmd('tab-local')
    assert.equal(await page.locator('.market-card').count(), 1)
    await cmd('preview')
    for (const view of ['live', 'detail', 'flow', 'welcome', 'home']) await cmd('view-' + view)
    await cmd('apply')
    await $('#widget-ext0 .xw-root').waitFor()
    await click('#theme-undo')
    await $('#theme-undo').waitFor({ state: 'detached' })
    assert.deepEqual((await profile()).frames, {})
    await page.reload()
    await open()
    await cmd('tab-local')
    await cmd('apply')
    await $('#widget-ext0 .xw-root').waitFor()
    await $('.plan-input').fill('PRIVATE_TASK')
    await key('Enter')
    await click('#settings-open')
    await $('#localPhoto').setInputFiles({
      name: 'private-photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    })
    await $('.photoNote[data-state=saved]').waitFor({ state: 'attached' })
    await key('Escape')
    await open()
    await cmd('create')
    await $('#theme-name').fill('跨城写作')
    await $('#theme-author').fill('演示作者')
    await cmd('copy')
    const code = await page.evaluate(() => window.fixtureClipboard)
    assert.match(code, /^XIYU-DESK-1 /)
    assert.doesNotMatch(code, /PRIVATE_TASK|image\/jpeg|private-photo/)
    assert.ok(!Object.hasOwn(JSON.parse(code.slice('XIYU-DESK-1 '.length)).profile, 'forms'))
    await $('#theme-wall').check()
    await $('.market-scene img').waitFor()
    const data = await download()
    assert.match(data, /data:image\/jpeg;base64,/)
    assert.doesNotMatch(data, /PRIVATE_TASK|private-photo/)
    await cmd('save')
    await $('[data-market=tab-local][aria-pressed=true]').waitFor()
    await cmd('tab-extensions')
    await cmd('preview')
    const widget = JSON.parse(await download())
    assert.deepEqual(widget, examples[0])
    await cmd('remove-ext')
    assert.match(await $('.market-status').textContent(), /使用/)
    await fresh()
    await open()
    await cmd('tab-extensions')
    await click('[data-index="1"] [data-market=install]')
    await cmd('import')
    await $('#market-source').fill('{"version":1,"script":"bad"}')
    await cmd('decode')
    assert.match(await $('.market-status').textContent(), /无效/)
    await $('#market-file').setInputFiles({
      name: 'import.xiyu.json',
      mimeType: 'application/json',
      buffer: Buffer.from(data),
    })
    await $('.market-scene img').waitFor()
    await cmd('apply')
    await $('#widget-ext1 .xw-root').waitFor()
    assert.ok((await profile()).frames.home.ext1)
    assert.equal(await $('.plan-row').count(), 0)
    await $('#local-scene').waitFor({ state: 'attached' })
    await page.reload()
    await $('#widget-ext1 .xw-root').waitFor()
    await $('#local-scene').waitFor({ state: 'attached' })
    await open()
    await cmd('import')
    await $('#market-source').fill(code)
    await cmd('decode')
    await cmd('apply')
    await $('#local-scene').waitFor({ state: 'detached' })
    await open()
    await cmd('undo')
    await $('#local-scene').waitFor({ state: 'attached' })
    await open()
    await cmd('import')
    const third = { ...examples[2], id: 'lab-next', name: '自制发布清单' }
    await $('#market-source').fill(JSON.stringify(third))
    await cmd('decode')
    await $('#market-widget').waitFor()
    await cmd('install')
    await cmd('place')
    await $('[data-frame=ext2]').waitFor()
    await key('1')
    await click('[data-cmd=arrange]')
    await capture('extension-editor')
    await click('[data-cmd=save]')
    await $('#widget-ext2 .xw-root').waitFor()
    await page.reload()
    await $('#widget-ext2 .xw-root').waitFor()
    assert.match(await $('#widget-ext2').innerText(), /自制发布清单/)
    // Import a styled variant from the first desktop. ext0 must map to the
    // original clock now installed at ext1, even in the thumbnail preview.
    const styled = JSON.parse(code.slice('XIYU-DESK-1 '.length))
    styled.profile.forms = {
      home: {
        ext0: { shape: 'circle', fit: 'contain' },
        calendar: { shape: 'custom', radius: 16 },
      },
    }
    await open()
    await cmd('import')
    await $('#market-source').fill(JSON.stringify(styled))
    await cmd('decode')
    const mini = $('.market-scene .skin-ext0')
    await mini.waitFor()
    const rect = await mini.boundingBox()
    assert.ok(rect.width > 10 && Math.abs(rect.width - rect.height) < 1)
    const radius = await mini.evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius))
    assert.ok(Math.abs(radius - rect.width / 2) < 1)
    await cmd('apply')
    await $('#widget-ext1[data-shape=circle]').waitFor()
    const next = await page.evaluate(
      () => JSON.parse(localStorage.getItem('xiyu.workspace.v2')).profiles[0],
    )
    assert.deepEqual(next.forms.home.ext1, styled.profile.forms.home.ext0)
    assert.equal(next.forms.home.ext0, undefined)
    assert.deepEqual(next.forms.home.calendar, styled.profile.forms.home.calendar)
    await page.reload()
    await $('#widget-ext1[data-shape=circle]').waitFor()
    await open()
    await cmd('create')
    await cmd('copy')
    const reexported = await page.evaluate(() =>
      JSON.parse(window.fixtureClipboard.slice('XIYU-DESK-1 '.length)),
    )
    assert.deepEqual(reexported.profile.forms, next.forms)
    // WebView2 storage spans launches on different loopback ports. The host
    // receives a package and kind, never a browser-selected destination.
    const ticket = '3'.repeat(64)
    let library = null
    const exports = []
    for (const cycle of [1, 2, 3]) {
      const host = createWorkbench({ desktopToken: ticket, market: true }).listen(0, '127.0.0.1')
      await once(host, 'listening')
      try {
        page = await browser.newPage({ viewport: { width: 1540, height: 1000 } })
        page.setDefaultTimeout(5000)
        page.on('pageerror', (e) => errors.push(e.message))
        await page.exposeFunction('nativeOperation', ({ method, params, ticket: incoming }) => {
          assert.equal(incoming, ticket)
          if (method === 'market.load') return cycle === 3 ? '{"version":25}' : library
          if (method === 'market.save') {
            assert.notEqual(cycle, 3)
            library = params.value
            return true
          }
          if (method === 'market.export') {
            assert.deepEqual(Object.keys(params).sort(), ['kind', 'value'])
            exports.push(params)
            return false
          }
          if (method === 'apps.list') return []
          if (method === 'background.load') return 'auto'
          return null
        })
        await page.addInitScript(() => {
          window.chrome ??= {}
          const target = new EventTarget()
          window.chrome.webview = {
            addEventListener: (type, fn) => target.addEventListener(type, fn),
            async postMessage(request) {
              const result = await window.nativeOperation(request)
              target.dispatchEvent(
                new MessageEvent('message', { data: { id: request.id, result } }),
              )
            },
          }
        })
        await page.goto('http://127.0.0.1:' + host.address().port + '/')
        await $('#plot').waitFor()
        await open()
        if (cycle === 1) {
          await cmd('favorite')
          await $('[data-market=favorite][aria-pressed=true]').waitFor()
          assert.equal(JSON.parse(library).themes.length, 1)
        } else if (cycle === 2) {
          await cmd('tab-local')
          await cmd('preview')
          await cmd('export')
          await page.waitForFunction(() =>
            document.querySelector('.market-status').textContent.includes('取消导出'),
          )
          assert.equal(exports[0].kind, 'theme')
          assert.equal(JSON.parse(exports[0].value).format, 'xiyu-theme')
          assert.equal(await page.evaluate(() => localStorage.getItem('xiyu.market.v1')), null)
        } else {
          const old = library
          await cmd('favorite')
          assert.match(await $('.market-status').textContent(), /原文件/)
          assert.equal(library, old)
        }
        await page.close()
      } finally {
        await host.shutdown()
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      'Theme market passed: previews, filter, favorites, rollback, image opt-in, package downloads, independent profiles, extension remapping, install and reload.',
    )
  } finally {
    await browser.close()
    await server.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
