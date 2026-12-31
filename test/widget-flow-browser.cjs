const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const token = require('node:crypto').randomBytes(32).toString('hex')
  const app = createWorkbench({
    desktopToken: token,
    studio: true,
    weather: {
      token,
      root: require('node:path').join(require('node:os').tmpdir(), 'xiyu-flow-' + token),
      send() {
        throw new Error('Unexpected upstream request')
      },
    },
  }).listen(0, '127.0.0.1')
  await once(app, 'listening')
  const origin = 'http://127.0.0.1:' + app.address().port + '/'
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(5700)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith(origin)) errors.push(r.url())
    })
    const ids = [
      'calendar',
      'tasks',
      'notes',
      'countdown',
      'weather',
      'resources',
      'moyiWrite',
      'moyiReview',
      'moyiMood',
      'kmpCards',
      'kmpReview',
      'kmpAsk',
      'ext0',
      'ext1',
      'ext2',
      'netease',
      'baidu',
    ]
    const extensions = {
      ext0: require('../docs/examples/studio-clocks.widget.json'),
      ext1: require('../docs/examples/studio-sprint.widget.json'),
      ext2: require('../docs/examples/studio-checklist.widget.json'),
    }
    // Render real cards against fresh in-memory settings and fake Windows responses.
    await page.addInitScript(
      ({ ids, extensions, token }) => {
        const home = Object.fromEntries(ids.map((id) => [id, [100, 100, 2000, 3000]]))
        const studio = {
          version: 1,
          paused: false,
          rules: [],
          bindings: {
            netease: { name: '网易云音乐', kind: 'player', source: 'netease' },
            baidu: {
              name: '百度网盘',
              kind: 'downloads',
              folder: 'f'.repeat(32),
              folderName: '素材',
            },
          },
        }
        localStorage.setItem(
          'xiyu.market.v1',
          JSON.stringify({ version: 1, themes: [], extensions }),
        )
        const GiB = 1024 ** 3
        const results = {
          'workspace.load': JSON.stringify({ version: 1, profiles: [{ frames: { home } }] }),
          'studio.load': JSON.stringify(studio),
          'widgets.load': JSON.stringify({
            version: 1,
            weather: { consent: 'MET-2026-11-05', lat: 39.9, lon: 116.41 },
          }),
          'widgets.save': true,
          'sessions.connect': token,
          'system.sample': {
            cpu: 28,
            memoryUsed: 4 * GiB,
            memoryTotal: 16 * GiB,
            diskFree: 25 * GiB,
            diskTotal: 1024 * GiB,
          },
          'player.sample': {
            id: token,
            provider: 'netease',
            title: '示例内容'.repeat(16),
            artist: '示例',
            controls: ['play', 'previous', 'next'],
          },
          'downloads.sample': {
            name: '素材',
            files: [
              {
                name: '很长的文件名'.repeat(9),
                bytes: 9232579,
                modified: Date.now(),
                partial: false,
              },
            ],
          },
        }
        const hub = new EventTarget()
        window.chrome ??= {}
        window.chrome.webview = {
          addEventListener: (type, cb) => hub.addEventListener(type, cb),
          postMessage: ({ id, method }) =>
            hub.dispatchEvent(
              new MessageEvent('message', { data: { id, result: results[method] ?? null } }),
            ),
        }
      },
      { ids, extensions, token },
    )
    await page.route(origin + 'api/weather', (route) => {
      const now = Date.now() - 1000
      return route.fulfill({
        json: {
          next: now + 7200000,
          saved: now,
          rows: Array.from({ length: 15 }, (_, i) => ({
            t: now + i * 3600000,
            temp: 22 - i / 2,
            humidity: 42,
            wind: 1.8,
            code: 'partlycloudy_day',
          })),
        },
      })
    })
    await page.goto(origin)
    await page.locator('.wx-summary').waitFor()
    await page.locator('.sw-bar').waitFor()
    const cards = page.locator('#utilities > .utility-card[data-widget]')
    assert.equal(await cards.count(), ids.length)
    assert.ok(
      await cards.evaluateAll((nodes) =>
        nodes.every((card) => getComputedStyle(card).containerName === 'utility'),
      ),
    )
    await page.locator('.memo-pad textarea').fill('保留便签文字', { force: true })
    // Exercise the logical panel sizes separately from frame-level zoom and rounding.
    async function inspect(width, height, fit = 'flow') {
      const failures = await cards.evaluateAll(
        (nodes, { width, height, fit }) => {
          const issues = []
          for (const card of nodes) {
            card.dataset.fit = fit
            card.dataset.format =
              width / height >= 1.65 ? 'wide' : width / height <= 0.92 ? 'tall' : 'balanced'
            card.style.setProperty('--fw', width + 'px')
            card.style.setProperty('--fh', height + 'px')
            card.style.setProperty('--fz', '1')
          }
          for (const card of nodes) {
            const root = card.firstElementChild
            const failure = (what) => issues.push([card.id, what])
            if (getComputedStyle(card).containerName !== 'utility') failure('container')
            if (!root || !root.clientHeight) failure('empty')
            else {
              if (root.scrollWidth > root.clientWidth + 1)
                failure('horizontal overflow ' + (root.scrollWidth - root.clientWidth))
              if (
                root.scrollHeight > root.clientHeight + 1 &&
                getComputedStyle(root).overflowY !== 'auto'
              )
                failure('cropped')
              const controls = [
                ...card.querySelectorAll('button,input:not([type=hidden]),textarea'),
              ].filter((el) => el.offsetWidth)
              const rectangles = controls.map((el) => el.getBoundingClientRect())
              for (const [i, box] of rectangles.entries()) {
                if (!box.height) failure('zero height')
                if (
                  rectangles
                    .slice(0, i)
                    .some(
                      (other) =>
                        Math.min(other.right, box.right) - Math.max(other.left, box.left) > 2 &&
                        Math.min(other.bottom, box.bottom) - Math.max(other.top, box.top) > 2,
                    )
                )
                  failure('overlapping ' + controls[i].outerHTML.slice(0, 80))
              }
              if (
                card.dataset.widget === 'calendar' &&
                root.querySelector('[data-plan-day]').offsetWidth < 21
              )
                failure('compressed date')
              if (
                card.dataset.widget === 'moyiMood' &&
                root.querySelector('.my-nav').scrollWidth >
                  root.querySelector('.my-nav').clientWidth + 1
              )
                failure('month navigation')
            }
          }
          return issues
        },
        { width, height, fit },
      )
      assert.deepEqual(failures, [], JSON.stringify({ width, height, failures }))
    }
    for (const [width, height] of [
      [276, 288],
      [320, 320],
      [278, 610],
      [380, 216],
      [490, 264],
      [580, 262],
      [720, 320],
      [960, 483],
      [340, 411],
      [912, 660],
    ]) {
      await inspect(width, height)
    }
    await inspect(700, 320, 'auto')
    for (const selector of ['.km-plan', '.my-recent', '.wx-trend', '.sw-bar'])
      assert.ok(await page.locator(selector).first().isVisible())
    for (const selector of ['.plan-cal', '.plan-tasks', '.xw-items', '.sw-files > div'])
      assert.equal(
        await page
          .locator(selector)
          .first()
          .evaluate((el) => getComputedStyle(el).display),
        'grid',
      )
    assert.equal(await page.locator('.memo-pad textarea').inputValue(), '保留便签文字')
    await page.keyboard.press('Alt+q')
    await page.locator('[data-peek=moyiWrite]').click()
    const container = () =>
      page.locator('#widget-moyiWrite').evaluate((el) => getComputedStyle(el).containerName)
    assert.notEqual(await container(), 'utility')
    await page.keyboard.press('Escape')
    assert.equal(await container(), 'utility')
    await page.locator('#widget-moyiWrite').evaluate((el) => {
      el.dataset.fit = 'contain'
    })
    assert.notEqual(await container(), 'utility')
    assert.deepEqual(errors, [])
    console.log(
      'Responsive widgets passed: wide, tall and compact cards, extension and software controls, Peek and proportional mode.',
    )
  } finally {
    await browser.close()
    await app.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
