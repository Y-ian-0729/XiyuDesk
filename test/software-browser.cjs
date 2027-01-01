// Run without the normal workbench controller. Only explicit synthetic host
// capabilities can be exercised, and no software, files or sessions are opened.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const ticket = 'a'.repeat(64)
  const server = createWorkbench({ desktopToken: ticket, studio: true }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/'
  const browser = await chromium.launch()
  try {
    const p = await browser.newPage({
      viewport: { width: 1540, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    const errors = []
    p.setDefaultTimeout(4500)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (r.method() !== 'GET' || !r.url().startsWith(base)) errors.push(r.url())
    })
    await p.route(base + 'app.js', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }))
    await p.clock.install({ time: new Date('2030-10-12T10:00:00.000Z') })
    await p.goto(base)
    await p.clock.pauseAt(new Date('2030-10-12T10:02:00.000Z'))
    const folder = 'a'.repeat(32),
      playerId = 'b'.repeat(64),
      launcher = 'c'.repeat(64),
      other = 'd'.repeat(64)
    await p.evaluate(
      async ({ folder, playerId, launcher, other, ticket }) => {
        const calls = [],
          events = [],
          issues = [],
          configured = []
        const bus = new EventTarget()
        const player = {
          id: playerId,
          name: '网易云音乐',
          provider: 'netease',
          playing: true,
          title: '夜色 <img onerror=oops>',
          artist: '示例艺术家',
          controls: ['pause', 'next'],
        }
        const qq = {
          id: other,
          name: 'QQ 音乐',
          provider: 'qq',
          playing: false,
          title: '晴天练习',
          artist: '示例',
          controls: ['play', 'previous'],
        }
        const snapshot = {
          state: {
            version: 1,
            revision: 'r7',
            title: '本地渲染',
            status: '处理中 <svg onload=x>',
            progress: 61,
            actions: [
              { id: 'slow', label: '降低速度' },
              { id: 'pause', label: '暂停' },
            ],
          },
          pending: false,
          modified: Date.now(),
        }
        const files = [{ name: '原有文件.txt', modified: Date.now(), bytes: 2048, partial: false }]
        const f = (window.fixture = {
          calls,
          events,
          issues,
          configured,
          player,
          qq,
          snapshot,
          files,
        })
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 8
        canvas.getContext('2d').fillRect(0, 0, 8, 8)
        const png = canvas.toDataURL()
        function answer(method, v) {
          switch (method) {
            case 'apps.list':
              return [{ id: launcher, name: '本机应用', category: '影音创作' }]
            case 'apps.icon':
            case 'apps.launch':
              if (v.id !== launcher) issues.push(v)
              return method === 'apps.icon' ? png : true
            case 'player.sample':
              if (v.id === 'netease') return f.player
              if (v.id === 'qq') return f.linkQQ ? f.qq : null
              if (v.id === other) return f.qq
              throw new Error('unexpected media source')
            case 'player.control':
              if (![playerId, other].includes(v.id)) issues.push(v)
              if (v.id === playerId && v.action === 'pause') {
                player.playing = false
                player.controls = ['play', 'next']
              }
              return true
            case 'downloads.sample':
            case 'downloads.open':
              if (v.id !== folder) issues.push(v)
              return method === 'downloads.open'
                ? true
                : { name: '下载目录', files, truncated: false }
            case 'ports.sample':
              if (v.id !== 'render') issues.push(v)
              if (f.offline) throw new Error('模拟离线')
              return snapshot
            case 'ports.send':
              snapshot.pending = true
              return true
            default:
              issues.push(method)
              throw new Error(method)
          }
        }
        window.chrome ??= {}
        window.chrome.webview = {
          addEventListener: (type, listener) => bus.addEventListener(type, listener),
          postMessage({ id, ticket: token, params, method }) {
            if (ticket !== token) issues.push('ticket')
            calls.push({ method, params })
            const send = () => {
              let data = { id }
              try {
                data.result = structuredClone(answer(method, params))
              } catch (error) {
                data.error = error.message
              }
              bus.dispatchEvent(new MessageEvent('message', { data }))
            }
            if (f.hold && method === 'player.sample' && params.id === 'netease') f.resume = send
            else queueMicrotask(send)
          },
        }
        const { createSoftware } = await import('./software.js')
        const { createDesktop } = await import('./applications.js')
        const { subscribeWorkEvents } = await import('./work-events.js')
        const { validBinding } = await import('./studio-state.js')
        const esc = (s) =>
          String(s)
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
        const icon = () => '',
          notify = (t) => issues.push(t)
        const desktop = createDesktop({ icon, esc, notify, redraw: () => {} })
        f.desktop = desktop
        subscribeWorkEvents((key, detail) => events.push({ key, detail }))
        const bindings = {
          netease: { name: '网易云音乐', kind: 'player', source: 'netease', app: launcher },
          qq: { name: 'QQ 音乐', kind: 'player', source: 'qq' },
          baidu: { name: '百度网盘', kind: 'downloads', folder, folderName: '下载目录' },
          app0: { name: '本地渲染', kind: 'port', port: 'render' },
          app1: { name: '本机应用', kind: 'launcher', app: launcher },
          app2: { name: '未选择', kind: 'downloads' },
        }
        for (const [id, b] of Object.entries(bindings))
          if (!validBinding(id, b)) issues.push('invalid ' + id)
        f.bindings = bindings
        const tools = createSoftware({
          store: { state: { bindings } },
          desktop,
          esc,
          icon,
          settings: (id) => configured.push(id),
        })
        const root = document.querySelector('#desktop')
        const cards = (f.cards = new Map())
        root.style.cssText =
          'display:grid;grid-template-columns:repeat(3,340px);gap:22px;place-content:center'
        for (const [id] of tools.catalog()) {
          const node = document.createElement('section')
          node.id = 'widget-' + id
          node.className = 'utility-card'
          node.style.cssText = 'position:relative;width:340px;height:254px;display:block'
          root.append(node)
          cards.set(id, { node })
        }
        f.sync = (on, edit = false) => tools.sync(cards, () => on, edit)
        f.sync(false)
      },
      { folder, playerId, launcher, other, ticket },
    )
    const calls = (method) =>
      p.evaluate((m) => fixture.calls.filter((c) => c.method === m).map((c) => c.params), method)
    const widget = (id, s = '') => p.locator('#widget-' + id + ' ' + s)
    const click = (id, s) => widget(id, s).evaluate((el) => el.click())
    const body = (id) => widget(id).textContent()
    const advance = (ms) => p.clock.runFor(ms)
    const sync = (on, edit = false) =>
      p.evaluate(([on, edit]) => fixture.sync(on, edit), [on, edit])
    assert.equal(await p.evaluate(() => fixture.calls.length), 0)
    await sync(true)
    assert.match(await body('netease'), /夜色 <img onerror=oops>/)
    assert.match(await body('qq'), /未检测到/)
    assert.match(await body('baidu'), /原有文件/)
    assert.match(await body('app2'), /选择下载目录/)
    assert.equal(await widget('app0', 'progress').getAttribute('value'), '61')
    assert.equal(await p.locator('.sw-pad section img,.sw-pad section svg[onload]').count(), 0)
    assert.equal(await widget('netease', '[data-cmd=previous]').isDisabled(), true)
    assert.equal(await p.locator('.sw-pad header img[src^="data:image/png;base64,"]').count(), 2)
    assert.equal((await calls('apps.list')).length, 1)
    assert.deepEqual(await calls('apps.icon'), [{ id: launcher }])
    assert.deepEqual(await calls('apps.launch'), [])
    assert.deepEqual(await calls('player.control'), [])
    await click('netease', '[data-cmd=pause]')
    assert.match(await body('netease'), /已暂停/)
    await click('qq', '[data-config]')
    await click('app2', '[data-setup]')
    assert.deepEqual(await p.evaluate(() => fixture.configured), ['qq', 'app2'])
    await click('app1', '[data-launch]')
    await click('baidu', '[data-folder]')
    assert.deepEqual(await calls('apps.launch'), [{ id: launcher }])
    assert.deepEqual(await calls('downloads.open'), [{ id: folder }])
    assert.deepEqual(
      await p.evaluate(async () => [
        await fixture.desktop.openApp('1'),
        await fixture.desktop.appIcon('fake'),
      ]),
      [false, null],
    )
    await p.evaluate(() => {
      fixture.linkQQ = true
      fixture.files.push(
        { name: '临时文件.part', modified: Date.now(), bytes: 10, partial: true },
        { name: '新交付.zip', modified: Date.now(), bytes: 2048, partial: false },
      )
    })
    await advance(5100)
    assert.match(await body('baidu'), /临时文件/)
    await p.evaluate(() => (fixture.files.at(-1).bytes += 512))
    await advance(5100)
    assert.match(await body('qq'), /晴天练习/)
    await click('qq', '[data-cmd=play]')
    assert.deepEqual(await calls('player.control'), [
      { action: 'pause', id: playerId },
      { action: 'play', id: other },
    ])
    assert.deepEqual(await p.evaluate(() => fixture.events), [])
    await advance(10100)
    assert.deepEqual(
      await p.evaluate(() => fixture.events.map(({ key, detail }) => [key, detail.title])),
      [['download.new', '新交付.zip']],
    )
    await p.evaluate(() => (window.confirm = () => false))
    await click('app0', '[data-cmd="0"]')
    assert.deepEqual(await calls('ports.send'), [])
    await p.evaluate(() => (window.confirm = () => true))
    await click('app0', '[data-cmd="1"]')
    assert.deepEqual(await calls('ports.send'), [
      { id: 'render', revision: 'r7', action: 'pause', label: '暂停' },
    ])
    assert.equal(await widget('app0', '[data-cmd="1"]').isDisabled(), true)
    assert.match(await body('app0'), /等待软件接收/)
    await p.evaluate(() => (fixture.offline = true))
    await advance(3100)
    assert.match(await body('app0'), /自动重试/)
    await p.evaluate(() => {
      fixture.offline = false
      fixture.snapshot.pending = false
    })
    await advance(9200)
    assert.match(await body('app0'), /处理中/)
    const readCount = () => p.evaluate(() => fixture.calls.length)
    const paused = async () => {
      const n = await readCount()
      await advance(18000)
      assert.equal(await readCount(), n)
    }
    await p.evaluate(() => {
      fixture.player.provider = 'qq'
    })
    await advance(3100)
    assert.equal(await widget('netease', '[data-cmd]').count(), 0)
    assert.match(await body('netease'), /媒体来源/)
    await p.evaluate(() => {
      fixture.player.provider = 'netease'
    })
    await advance(9100)
    await sync(false)
    await paused()
    await sync(true, true)
    await paused()
    await p.evaluate(() => {
      fixture.files.push({
        name: '离线时出现.txt',
        modified: Date.now(),
        bytes: 1024,
        partial: false,
      })
      fixture.player.title = '已恢复播放'
      fixture.hold = true
    })
    await sync(true)
    await click('netease', '[data-cmd=play]')
    assert.equal((await calls('player.control')).length, 2)
    await p.evaluate(() => {
      fixture.hold = false
      fixture.resume()
    })
    assert.match(await body('netease'), /已恢复播放/)
    await p.evaluate(() => document.body.classList.add('watching'))
    await paused()
    await p.evaluate(() => document.body.classList.remove('watching'))
    await advance(5200)
    assert.equal(await p.evaluate(() => fixture.events.length), 1)
    await p.evaluate(() => {
      fixture.hold = true
    })
    await advance(3200)
    await p.evaluate(
      ({ other }) => {
        fixture.bindings.netease.source = other
        fixture.sync(true)
        fixture.resume()
      },
      { other },
    )
    assert.match(await body('netease'), /晴天练习/)
    await p.evaluate(() => {
      fixture.qq.id = 'e'.repeat(64)
    })
    await advance(3200)
    assert.equal(await widget('netease', '[data-cmd]').count(), 0)
    await p.evaluate(() => {
      fixture.cards.clear()
      fixture.sync(false)
    })
    await paused()
    assert.deepEqual(await p.evaluate(() => fixture.issues), [])
    assert.deepEqual(errors, [])
    console.log(
      'Software widgets passed: source isolation, idle states, icon cache, explicit launch, stable folder events, confirmed app actions, retry, visibility, stale sample and cleanup.',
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
