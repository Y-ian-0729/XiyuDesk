import assert from 'node:assert/strict'
import test from 'node:test'
import { examples } from '../web/extensions.js'
import { decodePackage, makeTheme, resolveTheme } from '../web/themes.js'
import {
  cleanSettings,
  presets,
  readCode,
  shareCode,
  shareLimit,
  workspace,
} from '../web/workspace.js'

const box = [300, 1000, 2700, 4320]
const form = { shape: 'custom', fit: 'contain', ratio: 10000, radius: 23, zoom: 114 }
const tick = () => new Promise((resolve) => setImmediate(resolve))
const driver = (data) => ({
  read: () => data,
  write(value) {
    data = value
    return true
  },
})
const layout = {
  frames: { home: { notes: box, usage: box }, flow: { notes: box } },
  forms: {
    home: { notes: form, usage: { shape: 'pill' } },
    flow: { notes: { shape: 'square', fit: 'flow', zoom: 60 } },
  },
}

test('per-page styling upgrades from v1 once and prunes removed frames without changing other profiles', async () => {
  const storage = driver()
  const original = await workspace(storage, assert.fail)
  original.update({ volume: 40, bookmarks: ['sample-1'] })
  await tick()
  assert.equal(JSON.parse(storage.read()).version, 1)
  const prefs = await workspace(storage, assert.fail)
  assert.deepEqual(prefs.current().forms, {})
  const changed = structuredClone(layout)
  assert.ok(prefs.edit(changed))
  changed.forms.home.notes.radius = 0
  assert.deepEqual(prefs.current().forms, layout.forms)
  assert.equal(JSON.parse(storage.read()).version, 2)
  const saved = await workspace(storage, assert.fail)
  assert.deepEqual(saved.state, prefs.state)
  saved.update({ active: 1 })
  assert.deepEqual(saved.current().forms, {})
  saved.edit({ frames: { live: { music: box } }, forms: { live: { music: { shape: 'pill' } } } })
  saved.update({ active: 0 })
  saved.edit({ frames: { home: { notes: 0, usage: box } } })
  assert.deepEqual(saved.current().forms, { home: { usage: { shape: 'pill' } } })
  saved.edit(readCode(shareCode(presets[0])))
  assert.deepEqual(saved.current().forms, {})
  await tick()
  const reset = await workspace(storage, assert.fail)
  assert.equal(reset.state.volume, 40)
  assert.deepEqual(reset.state.bookmarks, ['sample-1'])
  assert.deepEqual(reset.state.profiles[1].forms.live.music, { shape: 'pill' })
  reset.update({ active: 1 })
  reset.edit({ frames: {} })
  await tick()
  const empty = JSON.parse(storage.read())
  assert.equal(empty.version, 2)
  assert.ok(empty.profiles.every((p) => !Object.keys(p.forms).length))
})

test('form fields are inert, bounded and attached to named visible widgets only', () => {
  const doc = { ...presets[0], ...layout }
  const basic = (forms) => readCode('XIYU-1 ' + JSON.stringify({ ...doc, forms }))
  for (const forms of [
    null,
    false,
    [],
    { home: [] },
    { unknown: {} },
    { detail: null },
    JSON.parse('{"__proto__":{"notes":{}}}'),
    { home: { constructor: form } },
    { home: { alien: form } },
    { home: { notes: 0 } },
  ])
    assert.equal(basic(forms), null)
  for (const part of [
    { ratio: 99 },
    { ratio: 0 },
    { ratio: 1000001 },
    { ratio: 100.5 },
    { ratio: '12000' },
    { shape: 'url(x)' },
    { shape: '__proto__' },
    { shape: 3 },
    { fit: 'hidden' },
    { radius: 51 },
    { radius: -1 },
    { radius: 5.5 },
    { zoom: 59 },
    { zoom: 161 },
    { zoom: null },
    { style: 'color:red' },
    { text: 'private' },
    JSON.parse('{"__proto__":{}}'),
  ]) {
    const forms = { home: { notes: part, usage: form } }
    assert.equal(basic(forms), null)
    assert.equal(makeTheme({ ...doc, forms }, {}), null)
    const local = cleanSettings({ version: 1, profiles: [{ ...doc, forms }] })
    assert.deepEqual(local.profiles[0].forms, { home: { usage: form } })
  }
  for (const shape of ['auto', 'square', 'round', 'circle', 'pill', 'custom']) {
    for (const fit of ['auto', 'flow', 'contain']) {
      const forms = {
        home: {
          notes: { shape, fit, ratio: 1000000, zoom: 160, radius: 50 },
          usage: { radius: 0, ratio: 100, zoom: 60 },
        },
      }
      assert.deepEqual(basic(forms).forms, forms)
    }
  }
  const stale = { home: { notes: form, calendar: form }, detail: { thread: form } }
  assert.deepEqual(basic(stale).forms, { home: { notes: form } })
  assert.doesNotMatch(
    shareCode({ ...doc, forms: { home: { notes: { text: 'private' } } } }),
    /private/,
  )
})

test('theme swaps move extension forms and frames together and never disclose local application slots', () => {
  const frames = {
    home: { app4: box, qq: box, ext0: box, ext1: box, notes: box },
    detail: { netease: box, ext1: box },
  }
  const forms = {
    home: { app4: form, qq: form, ext0: { shape: 'pill' }, ext1: { ratio: 17778 }, notes: form },
    detail: { netease: form, ext1: { zoom: 88 } },
  }
  const profile = { ...presets[0], frames, forms }
  const original = structuredClone(profile)
  const simple = shareCode(profile)
  assert.doesNotMatch(simple, /"(?:app4|qq|netease|ext0|ext1)"/)
  assert.deepEqual(readCode(simple).forms, { home: { notes: form } })
  const wire = JSON.stringify(makeTheme(profile, { ext0: examples[0], ext1: examples[1] }))
  assert.doesNotMatch(wire, /"(?:app4|qq|netease)"/)
  const theme = decodePackage(wire)
  const moved = resolveTheme(theme, { ext0: examples[1], ext1: examples[0] })
  assert.deepEqual(moved.profile.forms, {
    home: { ext1: { shape: 'pill' }, ext0: { ratio: 17778 }, notes: form },
    detail: { ext0: { zoom: 88 } },
  })
  assert.deepEqual(moved.profile.frames.detail, { ext0: box })
  assert.deepEqual(theme.profile.forms.home.ext0, { shape: 'pill' })
  assert.deepEqual(original, profile)
  const legacy = structuredClone(theme)
  delete legacy.profile.forms
  assert.deepEqual(decodePackage(JSON.stringify(legacy)).profile.forms, {})
})

test('all 705 styled frames, full bookmarks and snippets fit the new local budget', async () => {
  const ids =
    'side focus status dock music usage dial cards header graph summary composer thread index welcome footer search brand clock tools controls weather calendar tasks notes resources countdown ext0 ext1 ext2 ext3 ext4 ext5 moyiWrite moyiMood moyiReview kmpCards kmpReview kmpAsk netease qq baidu app0 app1 app2 app3 app4'.split(
      ' ',
    )
  assert.equal(ids.length, 47)
  const matrix = (v) =>
    Object.fromEntries(
      ['home', 'live', 'welcome', 'detail', 'flow'].map((page) => [
        page,
        Object.fromEntries(ids.map((id) => [id, v])),
      ]),
    )
  const profiles = presets.map((p) => ({
    ...p,
    frames: matrix([1050, 1020, 8100, 6500]),
    forms: matrix({ ...form, ratio: 1000000, radius: 50, zoom: 160 }),
  }))
  const storage = driver()
  const prefs = await workspace(storage, assert.fail)
  assert.ok(
    prefs.update({
      profiles,
      bookmarks: Array.from({ length: 64 }, (_, i) => i.toString(16).padStart(64, '0')),
      snippets: Array(8).fill({ title: '\u0001'.repeat(20), text: '\u0001'.repeat(220) }),
    }),
  )
  assert.equal(Buffer.byteLength(storage.read()) <= 128 * 1024, true)
  assert.deepEqual((await workspace(storage, assert.fail)).state, prefs.state)
  assert.deepEqual(prefs.state.profiles, profiles)
  const code = shareCode(profiles[0])
  assert.ok(code.length > 6000 && code.length <= shareLimit)
  assert.deepEqual(readCode(code).forms.detail.kmpAsk, profiles[0].forms.detail.kmpAsk)
  assert.equal(readCode(code.padEnd(shareLimit + 1)), null)
})

function pageGlobal(t, key, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, value })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, key, old)
    else delete globalThis[key]
  })
}
test('browser storage selects the latest key while keeping the original document untouched', async (t) => {
  pageGlobal(t, 'document', { querySelector: () => null })
  const map = new Map()
  pageGlobal(t, 'localStorage', {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  })
  const { workspaceStorage } = await import('../web/desktop.js?browser')
  const prefs = await workspace(workspaceStorage, assert.fail)
  prefs.update({ volume: 37 })
  const legacy = map.get('xiyu.workspace.v1')
  assert.equal(map.has('xiyu.workspace.v2'), false)
  prefs.edit(layout)
  await tick()
  assert.equal(map.get('xiyu.workspace.v1'), legacy)
  assert.equal(workspaceStorage.write(legacy), false)
  assert.deepEqual((await workspace(workspaceStorage, assert.fail)).state, prefs.state)
  for (const broken of ['{', '{"version":2}', '{"version":3}', ' '.repeat(128 * 1024 + 1)]) {
    map.set('xiyu.workspace.v2', broken)
    let warnings = 0
    const locked = await workspace(workspaceStorage, () => warnings++)
    locked.update({ volume: 12 })
    assert.ok(warnings)
    assert.equal(map.get('xiyu.workspace.v2'), broken)
    assert.equal(map.get('xiyu.workspace.v1'), legacy)
  }
})

test('WebView keeps the legacy envelope for v1 and explicitly opts into v2 on first styled save', async (t) => {
  let reply,
    saved = null
  const writes = []
  pageGlobal(t, 'document', { querySelector: () => ({ content: 'mock-ticket' }) })
  pageGlobal(t, 'window', {
    chrome: {
      webview: {
        addEventListener: (_, fn) => (reply = fn),
        postMessage: ({ id, method, params }) => {
          if (method === 'workspace.save') {
            writes.push(params)
            saved = params.value
          }
          reply({ data: { id, result: method === 'workspace.load' ? saved : true } })
        },
      },
    },
  })
  const { workspaceStorage } = await import('../web/desktop.js?native')
  const prefs = await workspace(workspaceStorage, assert.fail)
  prefs.edit({ palette: 'gold' })
  prefs.edit(layout)
  await tick()
  assert.deepEqual(Object.keys(writes[0]), ['value'])
  assert.equal(writes[1].version, 2)
  assert.equal(JSON.parse(writes[1].value).version, 2)
  assert.deepEqual((await workspace(workspaceStorage, assert.fail)).state, prefs.state)
})
