const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const token = '7'.repeat(64)
const key = (i) => ((i * 35281) % 65536).toString(16).padStart(4, '0').repeat(16)
const apps = [
  ['星笺笔记', '办公学习'],
  ['光影剪辑', '影音创作'],
  ['松果会议', '社交通讯'],
  ['云帆浏览器', '浏览网络'],
  ['云图设计', '影音创作'],
  ['晨光日历', '办公学习'],
  ['星轨代码', '开发工具'],
  ['每日播客', '影音创作'],
  ['萤火截图', '系统工具'],
  ['回声音乐', '影音创作'],
  ['远山文档', '办公学习'],
  ['北极阅读', '办公学习'],
  ['海浪终端', '开发工具'],
  ['启程邮箱', '社交通讯'],
  ['像素画板', '影音创作'],
  ['山川翻译', '办公学习'],
  ['星座时钟', '系统工具'],
  ['云雀直播', '影音创作'],
  ['<img src=x> "X"', '其他应用'],
].map(([name, category], i) => ({ id: key(i + 1), name, category }))
const files = [
  ['调研报告.pdf', '文档', 2820160],
  ['会议纪要.docx', '文档', 12908],
  ['海岸线.jpg', '图片', 1670112],
  ['路线图.png', '图片', 531540],
  ['项目预算.xlsx', '表格', 87032],
  ['素材备份.zip', '压缩包', 47001308],
].map(([name, category, size], i) => ({ id: String(i + 1).repeat(32), name, category, size }))
const fixture = { token: 'a'.repeat(32), files, skipped: 4, undo: null }
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const server = createWorkbench({ desktopToken: token }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
    page.setDefaultTimeout(6000)
    const errors = [],
      calls = []
    page.on('pageerror', (e) => {
      console.error(e)
      errors.push(e.message)
    })
    page.on('request', (r) => {
      if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
    })
    let workspace = null
    let widgets = null
    let stored = null,
      plan = fixture
    await page.exposeFunction('nativeFixture', ({ ticket, method, params }) => {
      assert.equal(ticket, token)
      calls.push({ method, params })
      switch (method) {
        case 'widgets.load':
          return widgets
        case 'widgets.save':
          widgets = params.value
          return true
        case 'system.sample':
          return {
            cpu: 43,
            memoryTotal: 2 ** 34,
            memoryUsed: 2 ** 33,
            diskTotal: 2 ** 38,
            diskFree: 2 ** 37,
          }
        case 'workspace.load':
          return workspace
        case 'workspace.save':
          workspace = params.value
          return true
        case 'background.load':
          return 'auto'
        case 'dock.load':
          return stored
        case 'dock.save':
          stored = params
          return true
        case 'apps.list':
          return apps
        case 'apps.icon':
          return apps.findIndex((app) => app.id === params.id)
        case 'apps.launch':
          return apps.some((a) => a.id === params.id)
        case 'organize.preview':
          return plan
        case 'organize.apply': {
          assert.equal(params.token, fixture.token)
          plan = {
            ...plan,
            files: files.filter((f) => !params.ids.includes(f.id)),
            undo: { token: 'b'.repeat(32), count: params.ids.length },
          }
          return { moved: params.ids.length, skipped: 0, undo: plan.undo }
        }
        case 'organize.undo':
          assert.equal(params.token, plan.undo.token)
          plan = fixture
          return { moved: 5, skipped: 0, undo: null }
        default:
          throw new Error('Unexpected operation ' + method)
      }
    })
    await page.addInitScript(() => {
      window.chrome ??= {}
      // Synthetic PNGs exercise the same icon-loading branch as Windows without exposing an installed-app list.
      function picture(index) {
        const paths = [
          'M6 4h13v16H6z M9 9h7M9 13h5M4 7h3M4 12h3M4 17h3',
          'M4 5h16v14H4z M10 9l5 3-5 3z',
          'M4 5h12v13H4z M16 10l5-3v10l-5-3',
          'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16 8l-3 5-5 3 3-5z',
          'M12 3l9 9-9 9-9-9z M12 8v8M8 12h8',
          'M4 6h16v14H4z M4 10h16 M8 4v4M16 4v4 M9 15l2 2 4-4',
          'M8 7l-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16',
          'M8 5v7a4 4 0 0 0 8 0V5a4 4 0 0 0-8 0M5 11a7 7 0 0 0 14 0M12 18v3',
          'M4 9V4h5 M15 4h5v5 M20 15v5h-5M9 20H4v-5M8 12h8M12 8v8',
          'M4 10v4m4-8v12m4-15v18m4-14v10m4-7v4',
        ]
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 72
        const ctx = canvas.getContext('2d')
        ctx.scale(3, 3)
        const hue = (index * 137 + 259) % 360
        const gradient = ctx.createLinearGradient(0, 0, 18, 24)
        gradient.addColorStop(0, 'hsl(' + hue + ' 76% 64%)')
        gradient.addColorStop(1, 'hsl(' + (hue + 24) + ' 82% 39%)')
        ctx.beginPath()
        ctx.roundRect(0, 0, 24, 24, 6)
        ctx.fillStyle = gradient
        ctx.fill()
        ctx.translate(3, 3)
        ctx.scale(0.75, 0.75)
        ctx.strokeStyle = 'white'
        ctx.lineWidth = 1.8
        ctx.lineJoin = ctx.lineCap = 'round'
        ctx.stroke(new Path2D(paths[index % paths.length]))
        return canvas.toDataURL()
      }
      const events = new EventTarget()
      window.chrome.webview = {
        addEventListener: (type, fn) => events.addEventListener(type, fn),
        async postMessage(message) {
          let result = await window.nativeFixture(message)
          if (message.method === 'apps.icon') result = picture(result)
          events.dispatchEvent(new MessageEvent('message', { data: { id: message.id, result } }))
        },
      }
    })
    const $ = (s) => page.locator(s)
    const dock = (id) => $('#dock [data-app="' + id + '"]')
    const capture = async (name) => {
      if (!process.env.XIYU_CAPTURE) return
      await page.mouse.move(1, 1)
      await page.screenshot({ path: 'docs/' + name + '.png' })
    }
    await page.goto(url)
    await dock(0).click()
    await $('[data-launch="' + key(1) + '"]').waitFor()
    assert.equal(await $('.shelf-tile').count(), apps.length + 5)
    assert.equal(await $('#shelf img:not([src^="data:image/png;base64,"])').count(), 0)
    await $('[data-launch="' + key(1) + '"]').dragTo($('.shelf-pins'))
    await $('[data-pin="' + key(2) + '"].shelf-pin').click()
    await $('[data-pin="' + key(3) + '"].shelf-pin').click()
    await $('.shelf-pins [data-dock-key="' + key(3) + '"]').waitFor()
    await $('.shelf-tile').nth(14).locator('img').waitFor()
    await capture('library')
    await $('[data-dock-lens]').selectOption('1')
    await $('#shelf-find').fill('星笺')
    assert.equal(await $('.shelf-tile').count(), 1)
    await $('select[data-classify]').selectOption('new')
    await $('.shelf-custom input').fill('内容策划')
    await $('.shelf-custom input').press('Enter')
    await $('#shelf-find').fill('')
    await $('[data-group="内容策划"]').click()
    assert.equal(await $('.shelf-tile').count(), 1)
    await $('[data-launch="' + key(1) + '"]').click()
    await $('#shelf').waitFor({ state: 'detached' })
    assert.deepEqual(
      calls.filter((c) => c.method === 'apps.launch').map((c) => c.params),
      [{ id: key(1) }],
    )
    await dock(key(3)).dragTo(dock('1'))
    await page.waitForFunction(
      (id) => document.querySelectorAll('#dock button')[1].dataset.app === id,
      key(3),
    )
    await $('#settings-open').click()
    await $('[data-choice="iris"]').click()
    await page.keyboard.press('Escape')
    await $('#side [data-star="2"]').click()
    await page.waitForTimeout(100)
    assert.equal(JSON.parse(workspace).profiles[0].palette, 'iris')
    assert.deepEqual(JSON.parse(workspace).bookmarks, ['sample-2'])
    await dock(key(3)).press('Alt+ArrowRight')
    assert.equal(await $('#dock button').nth(2).getAttribute('data-app'), key(3))
    await page.reload()
    await dock(key(3)).waitFor()
    await $('#side [data-star="2"][aria-pressed=true]').waitFor()
    assert.equal(await $('.proj').first().getAttribute('data-proj'), '2')
    assert.equal(await $('#dock button').nth(2).getAttribute('data-app'), key(3))
    await dock(0).click()
    await $('[data-group="内容策划"]').waitFor()
    assert.equal(await $('[data-dock-lens]').inputValue(), '1')
    await $('.shelf-remove[data-pin="' + key(2) + '"]').click()
    assert.equal(await dock(key(2)).count(), 0)
    await $('[data-tidy]').click()
    await $('[data-org="apply"]').waitFor()
    assert.equal(calls.filter((c) => c.method === 'organize.apply').length, 0)
    await $('[data-file-index="1"]').uncheck()
    await capture('organizer')
    await $('[data-org="apply"]').click()
    await $('[data-org="undo"]').waitFor()
    assert.deepEqual(
      calls.find((c) => c.method === 'organize.apply').params.ids,
      files.filter((_, i) => i !== 1).map((f) => f.id),
    )
    assert.ok(await $('[data-org="apply"]').isDisabled())
    await page.reload()
    await dock(7).click()
    await $('[data-org="undo"]').click()
    await $('.org-result').waitFor()
    assert.match(await $('.org-result').innerText(), /已还原 5 个/)
    await $('[data-org="library"]').click()
    await $('[data-reset]').click()
    assert.equal(await $('[data-dock-lens]').inputValue(), '2')
    assert.equal(await $('#dock button').count(), 6)
    await page.keyboard.press('Escape')
    assert.equal(await $('#pop .modal').count(), 0)
    // A long catalog must not construct every tile. The end of the list
    // remains reachable, with the same search and keyboard interactions.
    for (let i = 0; i < 300; i++)
      apps.push({ id: key(i + 100), name: '附加应用 ' + i, category: '其他应用' })
    await page.evaluate(() => (document.documentElement.dataset.performance = 'lean'))
    await dock(0).click()
    await $('[data-refresh]').click()
    await $('[data-result]:has-text("324 个应用")').waitFor()
    assert.ok((await $('.shelf-tile').count()) < 70)
    await $('[data-launch="' + key(1) + '"] img').waitFor()
    const iconRequests = () =>
      calls.filter((c) => c.method === 'apps.icon' && c.params.id === key(1)).length
    const before = iconRequests()
    for (const row of [10, 20, 30, 40]) {
      await $('.shelf-list').evaluate((el, row) => (el.scrollTop = row * 136), row)
      await $('.shelf-tile[data-index="' + (row * 5 + 12) + '"] img').waitFor()
    }
    await $('.shelf-list').evaluate((el) => (el.scrollTop = 0))
    await $('[data-launch="' + key(1) + '"] img').waitFor()
    assert.ok(iconRequests() > before, 'old icons evicted after lean limit')
    await $('.shelf-list').evaluate((el) => (el.scrollTop = el.scrollHeight))
    await $('[data-launch="' + key(399) + '"] img').waitFor()
    assert.ok((await $('.shelf-tile').count()) < 70)
    await $('#shelf-find').fill('附加应用 299')
    assert.equal(await $('.shelf-tile').count(), 1)
    await page.keyboard.press('Escape')
    await $('#shelf').waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
    assert.ok(!calls.some((c) => ['system.sample', 'widgets.load'].includes(c.method)))
    await $('#widgets-open').click()
    await $('[data-toggle=notes]').click()
    await $('[data-toggle=resources]').click()
    await $('[data-cmd=save]').click()
    await $('#widget-notes textarea').fill('模拟原生持久化')
    await page.waitForFunction(
      () =>
        document.querySelector('#widget-resources').textContent.includes('43%') &&
        document.querySelector('.memo-foot').textContent.includes('已保存'),
    )
    assert.equal(JSON.parse(widgets).notes.pages[0], '模拟原生持久化')
    assert.doesNotMatch(workspace, /模拟原生持久化/)
    await page.reload()
    await $('#widget-notes textarea').waitFor()
    assert.equal(await $('#widget-notes textarea').inputValue(), '模拟原生持久化')
    assert.deepEqual(errors, [])
    const web = await browser.newPage()
    await web.goto(url)
    await web.locator('[data-app="7"]').click()
    assert.match(await web.locator('.modal').innerText(), /Windows 桌面版/)
    await web.keyboard.press('Escape')
    await web.locator('[data-app="8"]').dragTo(web.locator('[data-app="0"]'))
    await web.reload()
    await web.locator('#dock').waitFor()
    assert.equal(await web.locator('#dock button').first().getAttribute('data-app'), '8')
    console.log(
      'Desktop browser passed: launch by ID, groups, pin, reorder, persistence, selection, undo, browser fallback.',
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
