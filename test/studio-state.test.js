import assert from 'node:assert/strict'
import test from 'node:test'
import {
  appSlots,
  cleanStudio,
  openStudioStore,
  templates,
  validBinding,
} from '../web/studio-state.js'
import {
  cleanSettings,
  localComponent,
  presets,
  readCode,
  shareCode,
  workspace,
} from '../web/workspace.js'
import { decodePackage, makeTheme, resolveTheme } from '../web/themes.js'
import { examples } from '../web/extensions.js'

const app = 'f'.repeat(64),
  source = '1'.repeat(64),
  folder = 'a'.repeat(32)
const contents = () => ({
  version: 1,
  paused: false,
  bindings: {
    ...structuredClone(templates),
    app0: { name: '自选播放器', kind: 'player', source, app },
    app1: { name: '本机下载', kind: 'downloads', folder, folderName: '资料', app },
    app2: { name: '画板', kind: 'launcher', app },
    app3: { name: '打卡', kind: 'port', port: 'clock_1' },
    app4: { name: '文件入口', kind: 'downloads' },
  },
  rules: [
    { id: 'rule-01', enabled: true, trigger: 'project.done', action: 'task', value: '复核 {标题}' },
    { id: 'rule-02', enabled: false, trigger: 'daily', at: '20:30', action: 'open', value: 'app4' },
  ],
})
function driver(value = null) {
  return {
    read() {
      return value
    },
    write(raw) {
      value = raw
      return true
    },
  }
}
test('studio accepts eight private software widgets and copies settings and typed rules', async () => {
  const raw = contents(),
    expected = structuredClone(raw)
  assert.deepEqual(appSlots, ['app0', 'app1', 'app2', 'app3', 'app4'])
  for (const [id, b] of Object.entries(raw.bindings)) {
    assert.equal(localComponent(id), true)
    assert.equal(validBinding(id, b), true)
  }
  const state = cleanStudio(raw)
  assert.deepEqual(state, expected)
  state.rules[0].value = 'edited'
  state.bindings.app2.name = '工具'
  assert.deepEqual(raw, expected)
  const storage = driver()
  const store = await openStudioStore(storage)
  await store.change((draft) => Object.assign(draft, raw))
  raw.bindings.app2.name = 'unrelated change'
  assert.deepEqual(store.state, expected)
  assert.deepEqual((await openStudioStore(storage)).state, expected)
})

test('software slots accept typed settings only, never paths, URLs, scripts or another capability', () => {
  const { bindings: b } = contents()
  for (const id of [
    'app',
    'app5',
    'app-1',
    'qq.exe',
    'constructor',
    'ext0',
    'app00',
    ['app0'],
    null,
  ]) {
    assert.equal(localComponent(id), false)
    assert.equal(validBinding(id, b.app2), false)
  }
  for (const [id, entry] of [
    ['app0', { name: '本机工具', kind: ['launcher'] }],
    ['app0', { ...b.app1, folder: [folder] }],
    ['app1', { ...b.app1, folder: 'C:\\test' }],
    ['app1', { ...b.app1, folderName: '' }],
    ['app0', { ...b.app0, source: 'qq' }],
    ['app0', { ...b.app0, source: '123' }],
    ['netease', { ...b.netease, source: 'qq' }],
    ['qq', b.app1],
    ['baidu', b.app0],
    ['app1', { ...b.app2, source }],
    ['app2', { ...b.app2, app: 'C:\\app.exe' }],
    ['app2', { name: '编辑器', kind: 'launcher' }],
    ['app2', { ...b.app2, url: 'https://example.invalid' }],
    ['app2', { ...b.app2, script: 'no' }],
    ['app2', { ...b.app2, name: ' 多余空格' }],
    ['app3', { ...b.app3, port: 'https://example.invalid' }],
    ['app3', { ...b.app3, port: '../abc' }],
    ['app3', { ...b.app3, port: 'a'.repeat(49) }],
    ['app4', { ...b.app4, folderName: 'private' }],
    ['app4', { ...b.app4, folder }],
  ])
    assert.equal(validBinding(id, entry), false, JSON.stringify([id, entry]))
})

test('studio rejects partial and unsupported files without overwriting a newer configuration', async () => {
  const base = contents()
  const row = base.rules[0]
  for (const change of [
    { version: 2 },
    { bindings: { ext0: base.bindings.app2 } },
    { rules: {} },
    { paused: 1 },
    { script: 'no' },
    { rules: [row, row] },
    { rules: [{ ...row, enabled: 'yes' }] },
    { rules: [{ ...row, id: '../x' }] },
    { rules: [{ ...row, action: 'approve' }] },
    { rules: [{ ...row, trigger: 'external.invoke' }] },
    { rules: [{ ...row, execute: 'no' }] },
    { rules: Array.from({ length: 65 }, (_, i) => ({ ...row, id: 'r' + i })) },
  ])
    assert.equal(cleanStudio({ ...base, ...change }), null)
  for (const raw of ['{oops', JSON.stringify({ ...base, version: 2 })]) {
    const storage = driver(raw)
    const store = await openStudioStore(storage)
    assert.equal(store.locked, true)
    await assert.rejects(store.change((d) => (d.paused = true)))
    assert.equal(storage.read(), raw)
  }
})

test('studio serializes concurrent edits against committed state and recovers after a failed write', async () => {
  const data = contents()
  const initial = JSON.stringify(data)
  const storage = driver(initial)
  const save = storage.write
  let start, finish
  const pending = new Promise((resolve) => {
    start = resolve
  })
  storage.write = async () => {
    start()
    return new Promise((resolve) => {
      finish = resolve
    })
  }
  const store = await openStudioStore(storage)
  const failing = store.change((draft) => draft.rules.pop())
  const queued = store.change((draft) => (draft.paused = true))
  await pending
  assert.deepEqual(store.state, data)
  assert.equal(storage.read(), initial)
  storage.write = save
  finish(false)
  await assert.rejects(failing)
  await queued
  const afterPause = { ...data, paused: true }
  assert.deepEqual(store.state, afterPause)
  await assert.rejects(
    store.change((draft) => (draft.bindings.app0.app = 'https://invalid.invalid')),
  )
  assert.deepEqual(store.state, afterPause)
  assert.deepEqual(JSON.parse(storage.read()), afterPause)
  await store.change((draft) => (draft.rules[1].enabled = true))
  assert.equal((await openStudioStore(storage)).state.rules[1].enabled, true)
})

test('single-feature writes preserve the latest saved settings of the uninstalled editor', async () => {
  const saved = contents()
  const db = driver(JSON.stringify(saved))
  const software = await openStudioStore(db, { rules: false })
  const automation = await openStudioStore(db, { bindings: false })
  await automation.change((draft) => {
    draft.paused = true
    draft.rules[0].value = '另一窗口'
    draft.bindings = {}
  })
  assert.deepEqual(JSON.parse(db.read()).bindings, saved.bindings)
  await software.change((draft) => {
    draft.rules = []
    draft.paused = false
    delete draft.bindings.app4
  })
  const next = JSON.parse(db.read())
  assert.equal(next.rules[0].value, '另一窗口')
  assert.equal(next.paused, true)
  assert.equal(next.bindings.app4, undefined)
  await automation.change((draft) => {
    draft.paused = false
  })
  assert.deepEqual(JSON.parse(db.read()).bindings, next.bindings)
  db.write('{"version":22}')
  await assert.rejects(
    software.change((draft) => {
      delete draft.bindings.app3
    }),
  )
  assert.equal(db.read(), '{"version":22}')
})

const oldSlots =
  'side focus status dock music usage dial cards header graph summary composer thread index welcome footer search brand clock tools controls weather calendar tasks notes resources countdown ext0 ext1 ext2 ext3 ext4 ext5 moyiWrite moyiMood moyiReview kmpCards kmpReview kmpAsk'.split(
    ' ',
  )
const privateSlots = Object.keys(contents().bindings)
test('all 47 local slots survive relaunch even in five-page layouts with full bookmarks and commands', async () => {
  const keys = [...oldSlots, ...privateSlots]
  const profiles = presets.map((p, i) => ({
    ...p,
    frames: Object.fromEntries(
      ['home', 'live', 'flow', 'detail', 'welcome'].map((page, k) => [
        page,
        Object.fromEntries(keys.map((id, j) => [id, [1070 + i, 3020 + j, 8100 + k, 5200 + i]])),
      ]),
    ),
  }))
  profiles[0].frames.home.qq = 0
  delete profiles[1].frames.detail.baidu
  const bookmarks = Array.from({ length: 64 }, (_, i) => i.toString(16).padStart(64, '0'))
  const snippets = Array(8).fill({ title: '字'.repeat(20), text: '令'.repeat(220) })
  const storage = driver()
  const state = await workspace(storage, assert.fail)
  assert.equal(state.update({ profiles, bookmarks, snippets }), true)
  assert.ok(Buffer.byteLength(storage.read()) <= 16384)
  const restored = await workspace(storage, assert.fail)
  assert.deepEqual(restored.state.profiles, profiles)
  assert.deepEqual(restored.state, state.state)

  // Even all fifteen preferences differing from their defaults in each
  // profile must coexist with 47 visible slots per page and a running timer.
  const custom = profiles.map((p, i) => ({
    ...p,
    palette: 'rose',
    scene: i === 2 ? 'planet' : 'aurora',
    shade: 80,
    layout: i === 2 ? 'overview' : 'projects',
    compact: !p.compact,
    player: !p.player,
    timer: !p.timer,
    cost: !p.cost,
    dockSize: i === 1 ? 'normal' : 'large',
    dense: !p.dense,
    largeText: !p.largeText,
    period: 'week',
    chart: i === 2 ? 'line' : 'bars',
    order: 'usage',
    opening: i === 1 ? 'flow' : 'detail',
  }))
  custom[0].frames.home.qq = [10, 15, 100, 100]
  custom[1].frames.detail.baidu = [500, 500, 500, 500]
  const clock = {
    phase: 'focus',
    duration: 7200000,
    until: 8640000000000000,
    remaining: 7200000,
    day: 99991231,
    count: 9999,
  }
  assert.equal(
    restored.update({
      profiles: custom,
      active: 2,
      minutes: 120,
      rest: 30,
      playback: 'shuffle',
      clock,
    }),
    true,
  )
  const packed = JSON.parse(storage.read())
  assert.equal(packed.profiles[2].options.length, 15)
  assert.equal(packed.snippetPairs.length, 8)
  assert.ok(Buffer.byteLength(storage.read()) <= 16384)
  const relaunched = await workspace(storage, assert.fail)
  assert.deepEqual(relaunched.state, restored.state)
  assert.deepEqual(relaunched.state.profiles, custom)
  assert.deepEqual(relaunched.state.snippets, snippets)
  assert.deepEqual(relaunched.state.clock, clock)
  assert.deepEqual(relaunched.state.bookmarks, bookmarks)

  packed.profiles[2].options[0] = 'bad palette'
  packed.profiles[1].options.push('unsupported')
  packed.snippetPairs = [
    null,
    ['', 'empty'],
    ['x', 'x'.repeat(221)],
    ['t', 'ok'],
    ['t', 'v', 'extra'],
  ]
  const safe = cleanSettings(packed)
  assert.equal(safe.profiles[2].palette, presets[2].palette)
  assert.equal(safe.profiles[1].palette, presets[1].palette)
  assert.deepEqual(safe.snippets, [{ title: 't', text: 'ok' }])
})

test('old 39-slot binary and base-36 layouts load without remapping the last learning widget', () => {
  const bytes = Buffer.alloc(39 * 7)
  bytes[0] = 1 // hidden sidebar
  bytes[38 * 7 + 3] = 100 // width and height both 100
  bytes[38 * 7 + 5] = 25
  const rect = [0, 0, 100, 100]
  const wanted = { home: { side: 0, kmpAsk: rect } }
  for (const profile of [
    { frames64: { home: bytes.toString('base64') } },
    { frames36: { home: '-' + '.'.repeat(38) + '00000002s02s' } },
    { frames: wanted },
  ])
    assert.deepEqual(cleanSettings({ version: 1, profiles: [profile] }).profiles[0].frames, wanted)
  const malformed = { frames64: { home: Buffer.alloc(40 * 7).toString('base64') } }
  assert.deepEqual(cleanSettings({ version: 1, profiles: [malformed] }).profiles[0].frames, {})
})

test('layout codes and full themes omit private software slots in both directions but preserve extensions', () => {
  const boxes = Object.fromEntries(
    privateSlots.map((k, i) => [k, i === 0 ? 0 : [i, 200, 300, 400]]),
  )
  const rect = [50, 60, 700, 800]
  const profile = {
    ...presets[0],
    frames: { home: { ...boxes, tasks: rect, ext1: rect }, detail: { ...boxes, notes: rect } },
  }
  const snapshot = structuredClone(profile)
  const standard = { home: { tasks: rect }, detail: { notes: rect } }
  assert.deepEqual(readCode(shareCode(profile)).frames, standard)
  assert.deepEqual(readCode('XIYU-1 ' + JSON.stringify(profile)).frames, standard)
  const theme = makeTheme(profile, { ext1: examples[0] })
  assert.deepEqual(theme.profile.frames, {
    home: { tasks: rect, ext1: rect },
    detail: { notes: rect },
  })
  assert.deepEqual(theme.extensions, { ext1: examples[0] })
  const foreign = { ...theme, profile }
  assert.deepEqual(decodePackage(JSON.stringify(foreign)), theme)
  assert.deepEqual(resolveTheme(foreign, {}).profile.frames, {
    home: { tasks: rect, ext0: rect },
    detail: { notes: rect },
  })
  assert.deepEqual(profile, snapshot)
  assert.doesNotMatch(JSON.stringify(theme), /"(?:netease|qq|baidu|app[0-4])"/)
})
