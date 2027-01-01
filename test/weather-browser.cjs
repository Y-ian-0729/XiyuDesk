const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { once } = require('node:events')
const { randomBytes } = require('node:crypto')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

// Isolated WebView bridge and upstream response. Never requests external
// weather, location permission, clipboard data, or DSH history.
async function exercise() {
  const { createWorkbench } = await import('../server/http.js')
  const dir = await mkdtemp(join(tmpdir(), 'xiyu-weather-ui-'))
  const root = join(dir, 'settings', 'weather-v1')
  const token = randomBytes(32).toString('hex')
  const desktopToken = randomBytes(32).toString('hex')
  const remote = [],
    local = [],
    errors = []
  const base = Date.parse('2026-12-30T06:00:00Z')
  const app = createWorkbench({
    desktopToken,
    weather: {
      root,
      token,
      clock: () => base,
      send: async (url) => {
        remote.push(url)
        return Response.json({
          properties: {
            timeseries: Array.from({ length: 24 }, (_, i) => ({
              time: new Date(base + i * 3600000).toISOString(),
              data: {
                instant: {
                  details: {
                    air_temperature: 17.5 - i * 0.4,
                    relative_humidity: 54,
                    wind_speed: 1.8,
                  },
                },
                next_1_hours: { summary: { symbol_code: 'partlycloudy_day' } },
              },
            })),
          },
        })
      },
    },
  }).listen(0, '127.0.0.1')
  await once(app, 'listening')
  const origin = 'http://127.0.0.1:' + app.address().port + '/'
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 760, height: 490 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
    })
    page.setDefaultTimeout(3500)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      if (!req.url().startsWith(origin)) errors.push(req.url())
      if (req.method() === 'POST') local.push(req.url())
    })
    await page.clock.setFixedTime(new Date(base + 15 * 60000))
    await page.route(origin + 'app.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: '' }),
    )
    await page.goto(origin)
    async function mount(desktop, data = null) {
      await page.evaluate(
        async ({ desktop, token, data }) => {
          if (desktop) {
            window.chrome ??= {}
            const hub = new EventTarget()
            window.chrome.webview = {
              addEventListener: (name, cb) => hub.addEventListener(name, cb),
              postMessage: ({ id, method }) => {
                if (method !== 'sessions.connect') throw new Error('Unexpected WebView request')
                hub.dispatchEvent(new MessageEvent('message', { data: { id, result: token } }))
              },
            }
          }
          const { createWeather } = await import('./weather.js')
          const node = document.createElement('section')
          node.className = 'utility-card'
          node.style.cssText =
            'width:310px;height:230px;position:fixed;left:0;top:0;overflow:hidden;background:#101d2d;color:white;--mint:#69f4de;--muted:#abc;--hair:#abcdef33;'
          document.body.replaceChildren(node)
          window.savedWeather = data
          const store = {
            get: () => window.savedWeather,
            set: (key, value) => {
              if (key !== 'weather') throw new Error('Unknown preferences')
              window.savedWeather = value
            },
          }
          window.weather = createWeather({
            node,
            icon: () => '<svg width="18" height="18"></svg>',
            notify: () => {},
            store,
          })
        },
        { desktop, token, data },
      )
    }
    const $ = (s) => page.locator(s).first()
    const choose = (id) => $('[data-weather="' + id + '"]').click()
    const cycle = (active) => page.evaluate((value) => weather.setActive(value), active)
    const fit = async (name) => {
      const dims = await $('.wx').evaluate((el) => [
        el.scrollWidth - el.clientWidth,
        el.scrollHeight - el.clientHeight,
      ])
      assert.ok(dims[0] < 2 && dims[1] < 2, name + ' dimensions ' + dims)
    }
    await mount(false)
    await cycle(true)
    assert.match(await $('.wx').innerText(), /离线预览/)
    assert.equal(await page.locator('[data-weather=allow]').count(), 0)
    await fit('offline')
    await cycle(false)
    await page.evaluate(() => weather.releaseIdle())
    assert.equal(await page.locator('.wx > *').count(), 0)
    await page.evaluate(() => weather.setActive(false, true))
    assert.match(await $('.wx').innerText(), /离线预览/)
    await page.evaluate(() => weather.releaseIdle())
    await cycle(true)
    assert.match(await $('.wx').innerText(), /离线预览/)
    await page.reload()
    await mount(true)
    await cycle(true)
    await fit('initial')
    await choose('cities')
    await fit('cities')
    await choose('coords')
    await fit('coordinates')
    await $('input[name=lat]').fill('91')
    await $('input[name=lon]').fill('10')
    await choose('continue')
    assert.match(await $('[role=status]').innerText(), /核对/)
    await $('input[name=lat]').fill('−89.9999')
    await $('input[name=lon]').fill('-179.9999')
    await choose('continue')
    await fit('custom coordinates')
    assert.match(await $('.wx p').innerText(), /-89.9999.*-179.9999/)
    await choose('cities')
    await $('input[type=search]').fill('hangzhou')
    await $('.wx-city button').click()
    await fit('consent')
    assert.match(await $('.wx p').innerText(), /IP.*30.27/)
    assert.match(await $('.wx input').inputValue(), /TermsOfService/)
    assert.equal(local.length, 0)
    assert.equal(remote.length, 0)
    await choose('allow')
    await $('.wx-summary').waitFor()
    await fit('forecast')
    assert.equal(await $('.wx-summary strong').innerText(), '18°')
    assert.equal(await page.locator('.wx-hours b').count(), 4)
    await $('.wx-hours button').click()
    assert.equal(await $('.wx-summary strong').innerText(), '16°')
    assert.equal(await $('.wx-hours button').getAttribute('aria-pressed'), 'true')
    await fit('hour')
    await choose('now')
    assert.equal(await $('.wx-summary strong').innerText(), '18°')
    assert.equal(await page.locator('.wx-trend circle').count(), 5)
    assert.equal(local.length, 1)
    assert.ok(remote[0].endsWith('?lat=30.27&lon=120.15'))
    await cycle(true)
    await cycle(false)
    await cycle(true)
    assert.equal(local.length, 1)
    const state = await page.evaluate(() => window.savedWeather)
    await page.reload()
    await mount(true, state)
    await page.evaluate(() => document.body.classList.add('watching'))
    await cycle(true)
    assert.equal(local.length, 1)
    await page.evaluate(() => document.body.classList.remove('watching'))
    await $('.wx-summary').waitFor()
    assert.equal(remote.length, 1)
    assert.equal(local.length, 2)
    await $('[data-weather=about]').focus()
    await page.evaluate(() => document.body.classList.add('some-unrelated-state'))
    assert.equal(
      await $('[data-weather=about]').evaluate((el) => el === document.activeElement),
      true,
    )
    await choose('about')
    await fit('about')
    assert.match(await $('.wx input').inputValue(), /creativecommons/)
    await choose('stop')
    assert.equal(await page.evaluate(() => window.savedWeather), null)
    await cycle(false)
    await cycle(true)
    assert.equal(local.length, 2)
    await page.reload()
    await mount(true, { ...state, consent: 'expired' })
    await cycle(true)
    assert.match(await $('.wx').innerText(), /未启用/)
    assert.equal(local.length, 2)
    assert.deepEqual(errors, [])
    console.log(
      'Weather passed: offline mode, opt-in, city lookup, coordinate bounds, mock forecasts, restart cache and consent withdrawal.',
    )
  } finally {
    await browser.close()
    await app.shutdown()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
exercise().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
