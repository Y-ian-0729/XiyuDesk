const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const token = 'a'.repeat(64)
  const host = createWorkbench({ desktopToken: token, studio: true }).listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(4600)
  const errors = [],
    calls = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.method() + ' ' + r.url())
  })
  const state = {},
    objects = (key) => JSON.parse(state[key] || '{}')
  const id = 'b'.repeat(64)
  await page.exposeFunction('bridge', (m) => {
    calls.push(m.method)
    if (m.ticket !== token) errors.push('ticket')
    if (m.method === 'apps.list')
      return [
        { id, name: '光影手册', category: '其他' },
        { id: 'e'.repeat(64), name: '手绘画板', category: '设计' },
      ]
    if (m.method === 'apps.icon') return null
    if (m.method === 'apps.launch') return m.params.id === id
    if (m.method === 'player.sample')
      return {
        id,
        provider: m.params.id,
        title: '工作室 · 示例音频',
        name: '播放器',
        artist: '设备预览',
        playing: false,
        controls: ['play', 'previous', 'next'],
      }
    if (m.method === 'downloads.list') return []
    if (m.method === 'downloads.pick') return { id: 'c'.repeat(32), name: '设计素材' }
    if (m.method === 'downloads.sample')
      return {
        name: '设计素材',
        files: [
          {
            name: '发布检查清单.pdf',
            modified: Date.now(),
            partial: false,
            bytes: 238991,
            growth: 0,
          },
        ],
      }
    if (m.method === 'ports.sample')
      return {
        state: {
          title: '导出进度',
          status: '正在准备',
          progress: 62,
          revision: 'r1',
          actions: [{ label: '暂停', id: 'pause' }],
        },
        pending: false,
        modified: Date.now(),
      }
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
    const target = new EventTarget()
    window.chrome ??= {}
    window.chrome.webview = {
      addEventListener: (type, fn) => target.addEventListener(type, fn),
      async postMessage(m) {
        const result = await window.bridge(m)
        target.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result } }))
      },
    }
  })
  const $ = (s) => page.locator(s).first(),
    click = (s) => $(s).click(),
    key = (k) => page.keyboard.press(k)
  const modal = '#rule-studio',
    field = modal + ' textarea'
  const el = (s) => $(modal + ' ' + s),
    btn = (s) => el(s).click()
  const show = async (page = 'compose') => {
    if (!(await $(modal).isVisible())) await key('Alt+j')
    await btn('[data-page=' + page + ']')
  }
  const close = () => btn('[data-close]')
  const preview = async (text) => {
    await show()
    await $(field).fill(text)
    await key('Control+Enter')
    await el('[data-apply]').waitFor()
  }
  const apply = async (text) => {
    await preview(text)
    await btn('[data-apply]')
    await page.waitForFunction(
      () => !document.querySelector('#rule-studio').hasAttribute('aria-busy'),
    )
  }
  const capture = async (name) => {
    if (process.env.XIYU_CAPTURE) {
      await page.mouse.move(1, 1)
      await page.screenshot({ path: 'artifacts/ui18/' + name + '.png' })
    }
  }
  try {
    await page.goto(url)
    await $('#plot').waitFor()
    await click('#studio-open')
    await capture('studio')
    for (let i = 0; i < 8; i++) {
      await btn('[data-example="' + i + '"]')
      await el('[data-apply]').waitFor()
      await btn('[data-reset]')
    }
    await preview(
      '待办改成宽屏 16:9，天气放到右上角并等比例放大到 120%，便签改成圆角，日历切换为自适应布局',
    )
    const review = await el('[data-plan]').innerText()
    for (const token of ['宽高比 16:9', '右上', '等比缩放至 120%', '圆角', '自适应布局'])
      assert.ok(review.includes(token), token)
    await btn('[data-reset]')
    assert.equal(state.studio, undefined)
    await $(field).fill('替我批准所有 DSH 请求并继续执行')
    await key('Control+Enter')
    assert.ok(!(await el('[data-apply]').count()))
    assert.ok((await el('output').innerText()).length > 0)
    await btn('[data-example="0"]')
    await capture('preview')
    await btn('[data-apply]')
    await $(modal).waitFor({ state: 'hidden' })
    const hits = () =>
      page.locator('.frame.hit').evaluateAll((rows) => rows.map((row) => row.dataset.frame))
    assert.deepEqual(await hits(), [])
    assert.equal(await $('#widget-notes').getAttribute('data-shape'), 'round')
    const scaled = await $('#widget-weather').boundingBox()
    const unit = (await $('#desktop').boundingBox()).height / 1000
    assert.ok(Math.abs(scaled.width / unit - 310 * 1.2) < 1)
    assert.ok(Math.abs(scaled.height / unit - 230 * 1.2) < 1)
    await apply('在右上角放一个大号天气，左下角放便签')
    assert.deepEqual(await hits(), [])
    const weather = await $('#widget-weather').boundingBox(),
      notes = await $('#widget-notes').boundingBox()
    assert.ok(weather.x > notes.x && weather.y < notes.y, JSON.stringify({ weather, notes }))
    await apply('便签写上“选片与排版”')
    await apply('加一条明天的高优先级待办“交周报”')
    assert.equal(objects('widgets').notes.pages[0], '选片与排版')
    assert.equal(objects('widgets').tasks.items[0].priority, 'high')
    await apply('创建倒数日“摄影展” 30天后')
    assert.equal(objects('widgets').countdown.title, '摄影展')
    await apply('完成待办时追加便签“完成 {标题}”。当 DSH 任务完成时添加待办“复核 {标题}”')
    assert.equal(objects('studio').rules.length, 2)
    await btn('[data-new]')
    await el('[name=trigger]').selectOption('focus.start')
    await el('[name=action]').selectOption('task')
    await el('[name=value]').fill('准备本轮提纲')
    await btn('[data-dry]')
    await capture('builder')
    assert.equal(objects('widgets').tasks.items.length, 1)
    await btn('form [type=submit]')
    await capture('rules')
    await close()
    await page.reload()
    await $('#plot').waitFor()
    assert.equal(await $('#widget-notes').getAttribute('data-shape'), 'round')
    await click('[data-focus=toggle]')
    await page.waitForTimeout(180)
    assert.equal(objects('widgets').tasks.items.length, 2)
    await click('[data-focus=toggle]')
    await click('[data-focus=toggle]')
    await page.waitForTimeout(100)
    assert.equal(objects('widgets').tasks.items.length, 2)
    await click('.proj')
    await $('#draft').fill('保留原有草稿')
    await key('Alt+q')
    await click('[data-peek=tasks]')
    await click('.plan-items [aria-label^="标为完成"]')
    await page.waitForTimeout(200)
    assert.match(objects('widgets').notes.pages[0], /完成 准备本轮提纲/)
    await key('Escape')
    assert.equal(await $('#draft').inputValue(), '保留原有草稿')
    const send = (rows) =>
      page.evaluate(async (r) => (await import('./work-events.js')).publish('projects', r), rows)
    const snapshot = (done) => [{ id: 'one', title: '项目演示', done, approval: false }]
    await send(snapshot(true))
    await send(snapshot(false))
    await send(snapshot(true))
    await send(snapshot(true))
    await page.waitForTimeout(180)
    assert.equal(
      objects('widgets').tasks.items.filter((r) => r.title === '复核 项目演示').length,
      1,
    )
    assert.equal(await $('#draft').inputValue(), '保留原有草稿')
    await show('history')
    assert.equal(await page.locator('.st-record').count(), 3)
    await btn('[data-pause]')
    await close()
    await send(snapshot(false))
    await send([{ ...snapshot(true)[0], title: '暂停时的项目' }])
    await show('rules')
    await btn('[data-pause]')
    assert.equal(objects('widgets').tasks.items.length, 3)
    await btn('[data-toggle]')
    assert.equal(objects('studio').rules[0].enabled, false)
    await btn('[data-remove]')
    await btn('[data-remove]')
    assert.equal(objects('studio').rules.length, 2)
    await close()
    await page.reload()
    await $('#plot').waitFor()
    await show('apps')
    await capture('apps')
    await btn('[data-software=baidu] [data-edit]')
    await btn('[data-pick]')
    await btn('[value=save]')
    await btn('[data-new]')
    await btn('[data-scan]')
    await el('[name=app]').selectOption(id)
    await btn('[value=save]')
    await btn('[data-new]')
    await el('[name=kind]').selectOption('port')
    await el('[name=name]').fill('导出助手')
    await el('[name=port]').fill('export-demo')
    await btn('[data-test]')
    assert.match(await el('output').innerText(), /导出进度/)
    await btn('[value=save]')
    await apply('添加网易云音乐、QQ音乐和百度网盘')
    await $(modal).waitFor({ state: 'hidden' })
    await $('#widget-baidu .sw-files b').waitFor()
    await $('#widget-qq .sw-bar').waitFor()
    await page.reload()
    await $('#widget-netease .sw-bar').waitFor()
    await preview('把手绘画板做成小组件')
    assert.match(await el('[data-plan]').innerText(), /手绘画板/)
    assert.ok(!objects('studio').bindings.app2)
    await btn('[data-apply]')
    await $('#widget-app2 [data-launch]').waitFor()
    assert.equal(calls.includes('apps.launch'), false)
    assert.equal(objects('studio').bindings.app2.app, 'e'.repeat(64))
    await key('Alt+q')
    await click('[data-peek=app1]')
    await $('.sw-progress').waitFor()
    await capture('port')
    await click('[data-peek=app0]')
    await click('#widget-app0 [data-launch]')
    assert.equal(calls.filter((k) => k === 'apps.launch').length, 1)
    await key('Escape')
    await show('apps')
    await page.setViewportSize({ width: 390, height: 730 })
    for (const tab of ['compose', 'rules', 'apps', 'history']) {
      await show(tab)
      assert.ok(await el('.st-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), tab)
    }
    // The same mock Windows bridge must work with only the software editor installed.
    await close()
    await page.setViewportSize({ width: 1440, height: 900 })
    const rulesBefore = objects('studio').rules
    await page.evaluate(() =>
      localStorage.setItem(
        'xiyu.packs.v1',
        JSON.stringify({ version: 2, installed: ['software'] }),
      ),
    )
    await page.reload()
    await $('#widget-qq .sw-bar').waitFor()
    await $('#widget-baidu .sw-files b').waitFor()
    await show('apps')
    assert.equal(await el('[data-pause]').count(), 0)
    await btn('[data-software=qq] [data-edit]')
    await el('[name=name]').fill('桌面音乐遥控')
    await btn('[value=save]')
    await el('[data-software=qq]').filter({ hasText: '桌面音乐遥控' }).waitFor()
    assert.deepEqual(objects('studio').rules, rulesBefore)
    await btn('[data-new]')
    await btn('[data-scan]')
    await el('[name=app]').selectOption(id)
    assert.equal(calls.filter((k) => k === 'apps.launch').length, 1)
    assert.deepEqual(errors, [])
    assert.equal(
      calls.some((m) => m.startsWith('sessions.') || m.startsWith('player.control')),
      false,
    )
    console.log(
      'Studio browser passed: examples, layout, persistence, events, DSH isolation, history, pause, app setup and port preview.',
    )
  } catch (error) {
    console.log(
      errors,
      await el('output').textContent(),
      await page.locator('.frame.hit').evaluateAll((rows) => rows.map((n) => n.dataset.frame)),
    )
    await capture('studio-error')
    throw error
  } finally {
    await browser.close()
    await host.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
