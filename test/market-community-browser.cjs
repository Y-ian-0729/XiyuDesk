const assert = require('node:assert/strict')
const { once } = require('node:events')
const { mkdtemp, readFile, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { promisify } = require('node:util')
const { execFile } = require('node:child_process')
const { chromium } = require('playwright')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { createCommunity } = await import('../server/community.js')
  const { featured, validateTheme } = await import('../web/themes.js')
  const folder = await mkdtemp(join(tmpdir(), 'xiyu-community-ui-'))
  const browsers = [],
    services = [],
    upstream = [],
    requests = [],
    issues = []
  async function listen(app) {
    services.push(app)
    app.listen(0, '127.0.0.1')
    await once(app, 'listening')
    return 'http://127.0.0.1:' + app.address().port
  }
  async function openClient(marketUrl, who) {
    const origin = await listen(createWorkbench({ marketUrl }))
    const browser = await chromium.launch()
    browsers.push(browser)
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(6000)
    await page.route('**/*', (route) => {
      const request = route.request()
      if (!request.url().startsWith(origin + '/')) {
        issues.push('Unexpected external request')
        return route.abort()
      }
      if (request.method() !== 'GET') {
        if (request.url() !== origin + '/api/community' || request.method() !== 'POST') {
          issues.push('Unexpected local action')
          return route.abort()
        }
        requests.push({ who, packet: request.postDataJSON() })
      }
      return route.continue()
    })
    page.on('pageerror', (error) => issues.push(error.message))
    await page.context().addCookies([{ name: 'private', value: 'local-cookie', url: origin }])
    await page.addInitScript((who) => {
      if (localStorage.getItem('xiyu.widgets.v1')) return
      localStorage.setItem(
        'xiyu.widgets.v1',
        JSON.stringify({
          version: 1,
          notes: { index: 0, pages: [who + '的私人便签', '', ''] },
          tasks: {
            version: 1,
            items: [{ date: '2030-06-01', title: who + '的私人待办', done: false }],
          },
          weather: { lat: 14.35, lon: 71.78 },
        }),
      )
      localStorage.setItem(
        'xiyu.workspace.v1',
        JSON.stringify({
          version: 1,
          snippets: [{ title: '个人指令', text: who + '的私有指令' }],
          bookmarks: ['sample-2'],
        }),
      )
    }, who)
    await page.goto(origin + '/')
    await page.locator('#plot').waitFor()
    const click = (selector) => page.locator(selector).first().click()
    const action = (name) => click('[data-market="' + name + '"]')
    return { page, click, action }
  }
  try {
    const server = createCommunity(folder)
    server.on('request', (request) => {
      const parts = []
      request.on('data', (part) => parts.push(part))
      request.on('end', () => {
        upstream.push({
          headers: request.headers,
          packet: JSON.parse(Buffer.concat(parts).toString()),
        })
      })
    })
    const endpoint = await listen(server)
    const publisher = await openClient(endpoint, '作者')
    const reader = await openClient(endpoint, '读者')
    const { page, click, action } = publisher
    await reader.click('#market-open')
    await reader.action('tab-community')
    await click('#market-open')
    // The template includes both a local notes panel and a portable extension.
    const template = featured.find((t) => t.name === '午夜专注')
    await page
      .locator('.market-card')
      .filter({ hasText: template.name })
      .locator('[data-market=apply]')
      .click()
    await page.locator('#widget-notes textarea').waitFor()
    assert.equal(await page.locator('#widget-notes textarea').inputValue(), '作者的私人便签')
    await click('#layout-open')
    await page.selectOption('#board-select', 'notes')
    await click('[data-size=compact]')
    await click('[data-cmd=save]')
    await page.locator('#board-tools').waitFor({ state: 'detached' })
    const profile = await page.evaluate(
      () => JSON.parse(localStorage.getItem('xiyu.workspace.v1')).profiles[0],
    )
    assert.notDeepEqual(profile.frames.home.notes, template.profile.frames.home.notes)
    await click('#market-open')
    await action('create')
    const name = '协作日程',
      author = '测试团队'
    await page.fill('#theme-name', name)
    await page.fill('#theme-author', author)
    await action('publish')
    await page.locator('[data-market=confirm]').waitFor()
    assert.equal(requests.length, 0)
    assert.equal(upstream.length, 0)
    // Any edit invalidates the pending user confirmation.
    await page.fill('#theme-description', '公开的模拟桌面')
    assert.equal(await page.locator('[data-market=confirm]').count(), 0)
    await action('publish')
    assert.equal(requests.length, 0)
    await action('confirm')
    await page.locator('#market-review').filter({ hasText: '已投稿' }).waitFor()
    assert.equal(upstream.length, 1)
    const packet = upstream[0].packet
    assert.deepEqual(requests, [{ who: '作者', packet }])
    assert.deepEqual(packet, {
      action: 'submit',
      theme: validateTheme({ ...template, name, author, description: '公开的模拟桌面', profile }),
    })
    assert.equal(packet.theme.wallpaper, null)
    assert.doesNotMatch(JSON.stringify(packet), /私人便签|私人待办|私有指令|sample-2|14\.35|71\.78/)
    const catalog = JSON.parse(await readFile(join(folder, 'catalog-v1.json'), 'utf8'))
    assert.equal(catalog.pending.length, 1)
    assert.deepEqual(catalog.pending[0].theme, packet.theme)
    assert.deepEqual(catalog.published, [])

    await reader.action('refresh')
    await reader.page.locator('.market-empty').filter({ hasText: '还没有上架' }).waitFor()
    assert.equal(await reader.page.locator('.market-card').count(), 0)
    await promisify(execFile)(
      process.execPath,
      [join(__dirname, '../server/community.js'), 'approve', catalog.pending[0].id],
      {
        env: { SystemRoot: process.env.SystemRoot || '', XIYU_COMMUNITY_DIR: folder },
        windowsHide: true,
      },
    )
    assert.equal(await reader.page.locator('.market-card').count(), 0)
    await reader.action('refresh')
    await reader.page.locator('.market-card').filter({ hasText: name }).waitFor()
    assert.equal(await reader.page.locator('.market-card').count(), 1)
    await reader.action('apply')
    const note = reader.page.locator('#widget-notes textarea')
    await note.waitFor()
    assert.equal(await note.inputValue(), '读者的私人便签')
    await reader.page.locator('#widget-ext0').waitFor()
    const installed = await reader.page.evaluate(() => ({
      state: JSON.parse(localStorage.getItem('xiyu.workspace.v1')),
      market: JSON.parse(localStorage.getItem('xiyu.market.v1')),
    }))
    assert.deepEqual(installed.state.profiles[0], profile)
    assert.deepEqual(installed.market.extensions, packet.theme.extensions)
    assert.equal(installed.state.snippets[0].text, '读者的私有指令')
    await reader.page.reload()
    await note.waitFor()
    assert.equal(await note.inputValue(), '读者的私人便签')
    await reader.page.locator('#widget-ext0').waitFor()
    assert.deepEqual(
      requests.slice(1),
      [1, 2].map(() => ({ who: '读者', packet: { action: 'list' } })),
    )
    assert.deepEqual(
      upstream.map((r) => r.packet),
      requests.map((r) => r.packet),
    )
    for (const { headers } of upstream)
      for (const field of ['cookie', 'authorization', 'origin', 'referer', 'x-xiyu-community'])
        assert.equal(headers[field], undefined)
    assert.deepEqual(issues, [])
    console.log(
      'Community UI passed: explicit consent, no background submission, moderation, separate browsers, private state isolation, layout and extension restore.',
    )
  } finally {
    for (const browser of browsers) await browser.close()
    for (const app of services) {
      if (app.shutdown) await app.shutdown()
      else {
        app.close()
        app.closeAllConnections()
      }
    }
    await rm(folder, { recursive: true, force: true })
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
