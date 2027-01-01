const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')

const token = '6'.repeat(64)
const key = 'xiyu.packs.v1'
const app = { id: 'b'.repeat(64), name: '晨间笔记', category: '办公学习' }
const order = ['0', '1', '2', '3', '7', '8']
const groups = { [app.id]: '写作工具' }

// Keep the native preferences shared by the shelf and Dock populated. Editing
// one feature in isolation must preserve the uninstalled feature's settings.
async function desktop(page, id, value, errors) {
  const calls = []
  await page.exposeFunction('bridge', ({ ticket, method, params }) => {
    assert.equal(ticket, token)
    calls.push({ method, params })
    if (method === 'packs.load') return { value, legacy: false }
    if (method === 'workspace.load' || method === 'background.load') return null
    if (id === 'organizer' && method === 'organize.preview')
      return {
        token: 'c'.repeat(32),
        files: [{ id: 'd'.repeat(32), name: '工作简报.pdf', category: '文档', size: 1024 }],
        skipped: 0,
        undo: null,
      }
    if (id === 'apps' || id === 'dock') {
      if (method === 'dock.load') return { order, groups, magnify: 1 }
      if (method === 'dock.save') return true
      if (method === 'apps.list') return [app]
      if (method === 'apps.icon') return null
      if (method === 'apps.launch' && id === 'apps') return params.id === app.id
    }
    errors.push(method)
    return null
  })
  await page.addInitScript(() => {
    const bus = new EventTarget()
    window.chrome ??= {}
    window.chrome.webview = {
      addEventListener: (...args) => bus.addEventListener(...args),
      async postMessage(m) {
        const result = await window.bridge(m)
        bus.dispatchEvent(new MessageEvent('message', { data: { id: m.id, result } }))
      },
    }
  })
  return (method) => calls.filter((c) => c.method === method).map((c) => c.params)
}

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { fixture } = await import('./fixtures.js')
  const { examples } = await import('../web/extensions.js')
  const { featured } = await import('../web/themes.js')
  const host = async (options) => {
    const server = createWorkbench(options).listen(0, '127.0.0.1')
    await once(server, 'listening')
    return server
  }
  const browser = await chromium.launch()
  const native = await host({ packs: 'native', desktopToken: token })
  const web = await host({ packs: 'web' })

  async function check(id, test) {
    const isDesktop = ['apps', 'dock', 'organizer'].includes(id)
    const url = 'http://127.0.0.1:' + (isDesktop ? native : web).address().port + '/'
    const value = JSON.stringify({ version: 2, installed: [id] })
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    const errors = [],
      files = new Set()
    const $ = (s) => page.locator(s)
    const absent = async (s) => assert.equal(await $(s).count(), 0, id + ' should omit ' + s)
    page.setDefaultTimeout(6500)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
      files.add(new URL(r.url()).pathname.slice(1))
    })
    try {
      let calls
      if (isDesktop) calls = await desktop(page, id, value, errors)
      else await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [key, value])
      await page.goto(url)
      await $('#plot').waitFor()
      await $('#packs-open').click()
      await $('#pack-center [data-open=' + id + ']').waitFor()
      assert.equal(await $('#pack-center [data-open]').count(), 1)
      await $('#pack-center [data-open=' + id + ']').click()
      await $('#pack-center').waitFor({ state: 'detached' })
      await test({ page, $, absent, calls, files })
      if (!isDesktop) assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), value)
      for (const module of [
        'session-pack',
        'mirror',
        'live',
        'control',
        'selection',
        'studio',
        'music',
      ])
        assert(!files.has(module + '.js'), id + ' loaded ' + module)
      if (id !== 'archive') assert(!files.has('library.js'))
      if (id !== 'translation') assert(!files.has('tutor.js'))
      assert.deepEqual(errors, [])
    } catch (e) {
      throw new Error(id + ' standalone test failed. ' + errors.join(', '), { cause: e })
    } finally {
      await page.close()
    }
  }

  try {
    await check('apps', async ({ $, absent, calls }) => {
      const launch = $('[data-launch="' + app.id + '"]')
      await launch.waitFor()
      await absent('#dock,.shelf-dock,[data-pin],[data-tidy]')
      assert.equal(await launch.getAttribute('draggable'), 'false')
      await $('#shelf-find').fill(app.name)
      await $('[data-classify]').selectOption('new')
      await $('.shelf-custom input').fill('创作')
      await $('.shelf-custom input').press('Enter')
      await $('#shelf [data-group="创作"]').click()
      await launch.click()
      await $('#shelf').waitFor({ state: 'detached' })
      assert.deepEqual(calls('apps.launch'), [{ id: app.id }])
      assert.deepEqual(calls('dock.save'), [{ order, groups: { [app.id]: '创作' }, magnify: 1 }])
    })
    await check('dock', async ({ $, absent, calls }) => {
      const pin = $('.shelf-pin[data-pin="' + app.id + '"]')
      await pin.waitFor()
      await absent(
        '[data-classify],[data-tidy],#dock [data-app="7"],#dock [data-app="8"],#dock [data-app="2"]',
      )
      await pin.click()
      await $('.shelf-pins [data-dock-key="' + app.id + '"]').waitFor()
      assert.deepEqual(calls('dock.save'), [{ order: [...order, app.id], groups, magnify: 1 }])
    })
    await check('organizer', async ({ $, absent, calls, files }) => {
      await $('#organizer [data-file-index="0"]').uncheck()
      assert(await $('[data-org=apply]').isDisabled())
      await absent('#dock,#shelf,[data-org=library]')
      assert.equal(calls('organize.preview').length, 1)
      assert(!files.has('applications.js'))
    })
    for (const id of ['market', 'extensions'])
      await check(id, async ({ $, absent }) => {
        const market = id === 'market'
        await $('.market-card').first().waitFor()
        if (market) {
          await absent('[data-market=tab-extensions],[data-market=install],.extension-print')
          await $('[data-market=favorite]').first().click()
          await $('[data-market=favorite][aria-pressed=true]').waitFor()
        } else {
          await absent(
            '[data-market=tab-featured],[data-market=tab-local],[data-market=tab-community],[data-market=create],[data-market=apply]',
          )
          await $('[data-market=install]').first().click()
          await $('[data-market=place]').waitFor()
        }
        // A pasted, otherwise valid file from the other side must not bypass
        // the feature gate just because the two dialogs share a decoder.
        await $('[data-market=import]').click()
        await $('#market-source').fill(JSON.stringify(market ? examples[0] : featured[0]))
        await $('[data-market=decode]').click()
        await $('.market-status.market-error').waitFor()
        assert.match(await $('.market-status').textContent(), market ? /组件扩展/ : /主题市场/)
        await absent('.market-details')
      })
    await check('scenes', async ({ page, $, absent }) => {
      await $('[data-scene-command=add]').click()
      await $('[data-scene-field=when]').selectOption('wide')
      await $('[data-scene-field=slot]').selectOption('2')
      await $('#studio [data-act=close]').click()
      await page.setViewportSize({ width: 1920, height: 900 })
      await page.waitForFunction(() =>
        document.querySelector('#settings-open').title.includes('项目'),
      )
      const state = await page.evaluate(() => JSON.parse(localStorage.getItem('xiyu.workspace.v2')))
      assert.equal(state.switches[0].when, 'wide')
      assert.equal(state.switches[0].slot, 2)
      assert.equal(state.active, 0)
      await page.setViewportSize({ width: 1600, height: 1000 })
      await page.waitForFunction(() =>
        document.querySelector('#settings-open').title.includes('日常'),
      )
      await absent('#board-tools')
    })
    await check('archive', async ({ page, $, files }) => {
      await $('[data-act=choose]').waitFor()
      assert(!files.has('library.js'))
      const chooser = page.waitForEvent('filechooser')
      await $('[data-act=choose]').click()
      await (
        await chooser
      ).setFiles({
        name: 'session.v4.jsonl',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(fixture('独立归档测试')),
      })
      await $('.archive-row').waitFor()
      await $('#side [data-proj="0"]').click()
      assert.match(await $('h1').innerText(), /独立归档测试/)
      assert(files.has('library.js'))
    })
    await check('translation', async ({ $, absent, files }) => {
      const translate = $('[data-tutor-translate]')
      await translate.waitFor()
      assert.equal(await translate.getAttribute('aria-pressed'), 'false')
      await translate.click()
      await $('.tutor-dialog[open] [data-tutor-enable]').waitFor()
      await absent('[data-tutor-submit],#links-open,[data-act=import]')
      assert(files.has('tutor.js'))
      assert(!files.has('kmp.js') && !files.has('explain.js'))
    })
    console.log(
      'Standalone components passed: applications, Dock, organizer, themes, extensions, scenes, offline archive and translation.',
    )
  } finally {
    await browser.close()
    await web.shutdown()
    await native.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
