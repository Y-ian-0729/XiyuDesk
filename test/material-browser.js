import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

// Exercise inspector controls in isolation. All source modules come from disk.
const source = (name) => readFile(new URL('../web/' + name, import.meta.url), 'utf8')
const asModule = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
const geometry = asModule(await source('frame-geometry.js'))
const inspector = asModule(
  (await source('frame-inspector.js'))
    .replace('./modules.js', asModule(await source('modules.js')))
    .replace('./frame-geometry.js', geometry)
    .replace('./conditions.js', asModule(await source('conditions.js'))),
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    locale: 'zh-CN',
    offline: true,
    viewport: { width: 1240, height: 900 },
  })
  page.setDefaultTimeout(3600)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{--accent:#65efd3;background:#040c19;font-family:sans-serif}#desktop{--tint:#5fd3ef}#card{background:#102040}.frame-surface{left:30px;top:30px;width:210px;height:180px;border-radius:24px}#dock::before{content:''}#lookup>.row{background:#456}</style>
 <div id="desktop" class="freeboard"><div class="frame-surface"></div>
 <div id="card" data-widget="notes" data-face>便签正文</div>
 <div id="foot"><div id="dock" data-face data-material="clear"></div></div>
 <div id="lookup" data-face data-material="clear"><div class="row"></div></div>
 <div id="utility-peek"></div></div>`)
  await page.addStyleTag({ content: await source('frame-inspector.css') })
  await page.evaluate(
    async ({ inspector, geometry }) => {
      const { frameInspector } = await import(inspector)
      const { presentation } = await import(geometry)
      const item = {
        id: 'notes',
        name: '便签',
        minW: 144,
        minH: 140,
        mw: 320,
        mh: 240,
        cap: 1.35,
        extra: true,
      }
      const state = { group: 3, level: 7, locked: true }
      const box = [100, 100, 410, 310]
      window.calls = []
      const tool = frameInspector({
        icon: () => '',
        hide() {},
        edit(key, value, phase) {
          window.calls.push([key, value, phase])
          if (key === 'opacity' || key === 'material') {
            state[key] = value
            window.refreshInspector()
          }
        },
      })
      document.body.append(tool.panel)
      tool.panel.hidden = false
      let options = {}
      window.refreshInspector = (next = options) => {
        options = next
        tool.update(item, box, 1600, state, !!options.locked, options)
        const { material, opacity } = presentation(item, box, state)
        for (const node of document.querySelectorAll('#card,.frame-surface')) {
          node.dataset.material = material
          node.style.setProperty('--component-opacity', opacity)
        }
      }
      window.refreshInspector()
    },
    { inspector, geometry },
  )
  const panel = page.locator('#frame-inspector')
  const inspect = (q) => panel.locator(q)
  const track = inspect('[data-track=opacity]')
  const styles = () =>
    page.evaluate(() => {
      const css = (selector) => getComputedStyle(document.querySelector(selector))
      const surface = css('.frame-surface')
      return {
        card: css('#card').opacity,
        face: surface.opacity,
        background: surface.backgroundImage + ' / ' + surface.backgroundColor,
        filter: surface.backdropFilter,
        shadow: surface.boxShadow,
        border: surface.borderWidth,
      }
    })
  assert.equal(await track.inputValue(), '100')
  const variants = new Set()
  for (const mode of ['auto', 'solid', 'ink', 'mist', 'glass', 'clear']) {
    const button = inspect('[data-material=' + mode + ']')
    await button.click()
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
    const value = await styles()
    variants.add(value.background)
    if (mode === 'clear') {
      assert.equal(value.background, 'none / rgba(0, 0, 0, 0)')
      assert.equal(value.border, '0px')
      assert.equal(value.shadow, 'none')
    }
    if (mode !== 'glass') assert.equal(value.filter, 'none')
  }
  assert.equal(variants.size, 6)
  await track.press('Home')
  assert.equal(await track.getAttribute('aria-valuetext'), '10%')
  await track.press('ArrowRight')
  assert.deepEqual(await page.evaluate(() => window.calls.slice(-2)), [
    ['opacity', 11, 'preview'],
    ['opacity', 11, 'commit'],
  ])
  const result = await styles()
  assert.equal(result.card, '0.11')
  assert.equal(result.face, result.card)
  assert.deepEqual(
    await page.evaluate(() => {
      const $ = (s) => document.querySelector(s)
      $('#utility-peek').append($('#card'))
      const stored = getComputedStyle($('#card'))
      return [
        stored.opacity,
        stored.backgroundColor,
        getComputedStyle($('#dock'), '::before').content,
        getComputedStyle($('#lookup>.row')).backgroundColor,
      ]
    }),
    ['1', 'rgb(16, 32, 64)', 'none', 'rgba(0, 0, 0, 0)'],
  )
  await page.evaluate(() => window.refreshInspector({ count: 3, locked: true }))
  await inspect('[data-fr=copy]').click()
  assert.equal(await inspect('.fr-scroll > .fr-finish:first-child').count(), 1)
  assert.equal(
    await inspect(
      '.fr-geometry :enabled,[data-fr=reset]:enabled,[data-fr=paste]:enabled,[data-fr=avoid]:enabled',
    ).count(),
    0,
  )
  assert.ok(await track.isEnabled())
  assert.equal(await inspect('[data-fit]:enabled').count(), 3)
  assert.match(await inspect('[data-scope]').innerText(), /3/)
  await inspect('[data-material=glass]').click()
  await track.press('End')
  await page.evaluate(() => window.refreshInspector({ count: 2, locked: false }))
  assert.equal(await inspect('.fr-geometry :disabled').count(), 0)
  assert.match(await inspect('.fr-context').innerText(), /主项/)
  await inspect('[data-fr=paste]').click()
  assert.deepEqual(await page.evaluate(() => window.calls.at(-1).slice(0, 2)), [
    'paste',
    { material: 'clear', opacity: 11 },
  ])
  for (const [width, height] of [
    [1024, 768],
    [860, 600],
    [580, 460],
  ]) {
    await page.setViewportSize({ width, height })
    await inspect('[data-material=mist]').click()
    assert.ok(await inspect('.fr-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth))
    const target = await inspect('[data-material=mist]').boundingBox()
    assert.ok(
      target.x >= 0 &&
        target.y >= 0 &&
        target.x + target.width <= width &&
        target.y + target.height <= height,
    )
  }
  await page.evaluate(() => window.refreshInspector({ count: 1, locked: false }))
  assert.equal(await inspect('.fr-scroll > .fr-geometry:first-child').count(), 1)
  assert.deepEqual(errors, [])
  console.log(
    'Materials passed: six finishes, independent opacity, clear backgrounds, Peek isolation, multi-selection, locking and compact inspector.',
  )
} finally {
  await browser.close()
}
