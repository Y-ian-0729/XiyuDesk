const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench({ packs: 'web' }).listen(0, '127.0.0.1')
  await once(host, 'listening')
  const base = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const p = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(8000)
  const errors = [],
    assets = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (!r.url().startsWith(base) || r.method() !== 'GET') errors.push(r.url())
    assets.push(r.url().slice(base.length))
  })
  const notes = [2000, 4200, 3200, 2500],
    style = { rotate: 8, material: 'glass' }
  const read = () =>
    p.evaluate(() => JSON.parse(localStorage.getItem('xiyu.workspace.v2')).profiles[0])
  const click = (s) => p.locator(s).first().click(),
    key = (s) => p.keyboard.press(s)
  const save = async () => {
    await click('[data-cmd=save]')
    if (await p.locator('[data-cmd=save]').isVisible()) await click('[data-cmd=save]')
    await p.locator('#board-tools').waitFor({ state: 'detached' })
  }
  const install = async (installed) => {
    await p.evaluate(
      (installed) =>
        localStorage.setItem('xiyu.packs.v1', JSON.stringify({ version: 1, installed })),
      installed,
    )
    await p.reload()
    await p.waitForSelector('#plot')
  }
  try {
    await p.addInitScript(
      ({ notes, style }) => {
        if (localStorage.getItem('xiyu.packs.v1')) return
        localStorage.setItem(
          'xiyu.packs.v1',
          JSON.stringify({ version: 1, installed: ['sessions', 'studio'] }),
        )
        const main = {
          frames: { home: { usage: [2100, 1200, 4600, 3600], notes } },
          forms: { home: { usage: style, notes: style } },
        }
        localStorage.setItem(
          'xiyu.workspace.v2',
          JSON.stringify({
            version: 2,
            profiles: [main, { frames: {}, forms: {} }, { frames: {}, forms: {} }],
            active: 0,
          }),
        )
        const rules = [
          { id: 'a', enabled: true, trigger: 'download.new', action: 'play' },
          { id: 'b', enabled: true, trigger: 'focus.end', action: 'notify', value: 'wrong' },
          { id: 'c', enabled: true, trigger: 'download.new', action: 'open', value: 'notes' },
          { id: 'd', enabled: true, trigger: 'download.new', action: 'notify', value: 'test-ok' },
        ]
        localStorage.setItem(
          'xiyu.studio.v1',
          JSON.stringify({ version: 1, paused: false, bindings: {}, rules }),
        )
      },
      { notes, style },
    )
    await p.goto(base)
    await p.waitForSelector('[data-widget=usage][data-material=glass][data-rotated]')
    await click('#layout-open')
    await p.waitForSelector('#board-tools')
    await key('l')
    await key('p')
    await key('Control+g')
    await key('k')
    assert.equal(
      await p
        .locator(
          '#board-layers,#frame-inspector,[data-cmd=inspect],[data-cmd=snap],[data-cmd=layers],[data-frame=music],[data-frame=focus],[data-frame=dock],[data-frame=notes]',
        )
        .count(),
      0,
    )
    await click('[data-cmd=library]')
    await click('[data-cmd=library]')
    await p.locator('[data-frame=usage]').focus()
    await key('ArrowRight')
    await key('Alt+ArrowRight')
    await key('Control+z')
    await key('Control+y')
    await click('[data-cmd=preview]')
    await click('[data-cmd=preview]')
    await save()
    let profile = await read()
    assert.deepEqual(profile.frames.home.notes, notes)
    assert.deepEqual(profile.forms.home.notes, style)
    assert.deepEqual(profile.forms.home.usage, style)
    assert.ok(profile.frames.home.usage[0] > 2100)
    await click('#layout-open')
    await click('[data-cmd=arrange]')
    await click('[data-cmd=reset]')
    await save()
    profile = await read()
    assert.deepEqual(profile.frames.home, { notes })
    assert.deepEqual(profile.forms.home, { notes: style })
    await click('#studio-open')
    await p.fill('#rule-studio textarea', '添加便签')
    await click('[data-parse]')
    await p.locator('#rule-studio output').filter({ hasText: '尚未安装' }).waitFor()
    assert.equal(await p.locator('[data-apply]').count(), 0)
    await click('#rule-studio [data-page=rules]')
    assert.equal(await p.locator('#rule-studio [data-toggle]:disabled').count(), 3)
    await click('#rule-studio [data-new]')
    assert.deepEqual(
      await p
        .locator('#rule-studio [name=action] option')
        .evaluateAll((els) => els.map((e) => e.value)),
      ['notify', 'preset'],
    )
    assert.deepEqual(
      await p
        .locator('#rule-studio [name=trigger] option')
        .evaluateAll((els) => els.map((e) => e.value)),
      ['daily', 'download.new', 'project.done', 'project.approval'],
    )
    await click('#rule-studio [data-close]')
    await p.evaluate(async () => {
      const { publish } = await import('./work-events.js')
      publish('download.new', { key: 'fixture' })
      publish('focus.end', { key: 'fixture' })
    })
    await p.locator('#notice').filter({ hasText: 'test-ok' }).waitFor()
    await click('#studio-open')
    await click('#rule-studio [data-page=history]')
    assert.equal(await p.locator('#rule-studio .st-record').count(), 1)
    await click('#rule-studio [data-close]')
    for (const file of [
      'designer.css',
      'layers.css',
      'frame-inspector.js',
      'layer-panel.js',
      'multi-geometry.js',
      'music.js',
      'planner.js',
    ])
      assert.ok(!assets.includes(file), file + ' eagerly loaded')
    await install(['sessions', 'studio', 'agenda'])
    await p.waitForSelector('[data-widget=notes][data-material=glass][data-rotated]')
    await click('#studio-open')
    await p.fill('#rule-studio textarea', '便签改成圆角')
    await click('[data-parse]')
    await p.locator('#rule-studio output').filter({ hasText: '专业设计器' }).waitFor()
    assert.equal(await p.locator('[data-apply]').count(), 0)
    await click('#rule-studio [data-close]')
    await install(['sessions', 'agenda', 'designer'])
    await p.waitForSelector('[data-widget=notes][data-material=glass][data-rotated]')
    await click('#layout-open')
    assert.equal(await p.locator('#studio-open').count(), 0)
    await click('[data-cmd=layers]')
    await p.waitForSelector('#board-layers')
    await click('[data-cmd=inspect]')
    await p.waitForSelector('#frame-inspector')
    for (const file of [
      'designer.css',
      'layers.css',
      'frame-inspector.js',
      'layer-panel.js',
      'multi-geometry.js',
    ])
      assert.ok(assets.includes(file), file + ' missing after reinstall')
    assert.deepEqual(errors, [])
    console.log(
      'Design packs pass. Preserved styles, dormant frames through save/reset, base resizing, linked rules filtered, module isolation and reinstall.',
    )
  } finally {
    await browser.close()
    await host.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
