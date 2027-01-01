import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanSettings, presets, workspace, readCode, shareCode } from '../web/workspace.js'

test('workspaces isolate appearance preferences and preserve independent chart choices', async () => {
  let stored
  const storage = {
    read: () => stored,
    write: (v) => {
      stored = v
      return true
    },
  }
  const prefs = await workspace(storage, assert.fail)
  prefs.edit({ chart: 'bars', dense: true })
  prefs.update({ active: 1, minutes: 49, rest: 8 })
  prefs.edit({ palette: 'rose', chart: 'line', scene: 'grid' })
  await new Promise((resolve) => setImmediate(resolve))
  const saved = await workspace(storage, assert.fail)
  assert.equal(saved.state.active, 1)
  assert.equal(saved.state.minutes, 49)
  assert.equal(saved.current().palette, 'rose')
  saved.update({ active: 0 })
  assert.equal(saved.current().chart, 'bars')
  assert.equal(saved.current().palette, 'tide')
  assert.equal(saved.current().dense, true)
  assert.equal(presets[0].dense, false)
})

test('shared codes accept only display fields, and reject unknown or out-of-range options', () => {
  const code = shareCode({
    ...presets[0],
    session: 'hidden',
    snippets: [{ title: 'sensitive', text: 'private' }],
    files: ['photo.jpg'],
  })
  assert.doesNotMatch(code, /photo|hidden|private|files|snippets|bookmarks/)
  assert.deepEqual(readCode(code), presets[0])
  for (const bad of [
    null,
    '',
    'XIYU-1 null',
    code + 'bad',
    code.replace('tide', 'other'),
    code.replace('"shade":0', '"shade":81'),
    code.replace('"dense":false', '"dense":1'),
    code.replace('{', '{"exec":true,'),
    code.replace('{', '{"__proto__":{},'),
  ])
    assert.equal(readCode(bad), null)
})

test('per-page layouts survive restart, stay separate by slot and reset with a legacy code', async () => {
  let stored
  const storage = {
    read: () => stored,
    write: (text) => {
      stored = text
      return true
    },
  }
  const prefs = await workspace(storage, assert.fail)
  const frames = {
    home: { usage: [0, 0, 5000, 6500], music: [9000, 9900, 1000, 100] },
    detail: { thread: [0, 0, 10000, 10000], index: [0, 10, 100, 9900] },
  }
  const initial = structuredClone(frames)
  assert.equal(prefs.edit({ frames }), true)
  frames.home.music[0] = 0
  assert.deepEqual(prefs.current().frames, initial)
  const shared = shareCode(prefs.current())
  assert.deepEqual(readCode(shared).frames, initial)
  prefs.update({ active: 1 })
  assert.deepEqual(prefs.current().frames, {})
  const second = { live: { cards: [100, 100, 2000, 2500] } }
  prefs.edit({ frames: second })
  await new Promise((resolve) => setImmediate(resolve))
  const restarted = await workspace(storage, assert.fail)
  assert.deepEqual(restarted.current().frames, second)
  restarted.update({ active: 0 })
  assert.deepEqual(restarted.current().frames, initial)
  const { frames: empty, forms, ...legacy } = presets[0]
  assert.deepEqual(empty, {})
  assert.deepEqual(forms, {})
  const oldCode = 'XIYU-1 ' + JSON.stringify(legacy)
  assert.equal(shareCode(presets[0]), oldCode)
  restarted.edit(readCode(oldCode))
  assert.deepEqual(restarted.current().frames, {})
  assert.deepEqual(restarted.state.profiles[1].frames, second)
})

test('only allowed layout pages, widgets and integer bounds can be shared', () => {
  const rect = [10, 20, 300, 400]
  const codeFor = (frames) => 'XIYU-1 ' + JSON.stringify({ ...presets[1], frames })
  for (const frames of [
    null,
    [],
    'home',
    { home: [] },
    { live: null },
    { project: { graph: rect } },
    { detail: { hidden: rect } },
    { welcome: { controls: { x: 200 } } },
    JSON.parse('{"__proto__":{"side":[0,0,100,100]}}'),
    JSON.parse('{"home":{"constructor":[0,0,100,100]}}'),
    ...[
      [0, 0, 100],
      [...rect, 'path'],
      [0, 0, 0, 0],
      [1, 2, 99, 500],
      [-1, 0, 100, 100],
      [0, 0.5, 200, 100],
      [0, 0, '300', 200],
      [0, 0, 500, null],
      [9901, 0, 100, 100],
      [1, 1, 1000, 10000],
    ].map((bad) => ({ flow: { graph: bad } })),
  ]) {
    assert.equal(readCode(codeFor(frames)), null)
    const clean = cleanSettings({ version: 1, profiles: [{ palette: 'blue', frames }] })
    assert.deepEqual(clean.profiles[0].frames, {})
    assert.equal(clean.profiles[0].palette, 'blue')
  }
  assert.equal(readCode(codeFor({}).padEnd(6001)), null)
  const privateLayout = { home: { usage: rect, secret: 'private file' } }
  assert.doesNotMatch(shareCode({ frames: privateLayout }), /secret|private file/)
  assert.equal(readCode('XIYU-1 ' + JSON.stringify({ ...presets[0], frames36: {} })), null)
})

test('large layouts with bookmarks and full-length Chinese commands fit local storage', async () => {
  const widgets = [
    'side',
    'focus',
    'status',
    'dock',
    'music',
    'usage',
    'dial',
    'cards',
    'header',
    'graph',
    'summary',
    'composer',
    'thread',
    'index',
    'welcome',
    'footer',
    'search',
    'brand',
    'clock',
    'tools',
    'controls',
    'calendar',
    'weather',
    'tasks',
    'resources',
    'countdown',
    'notes',
  ]
  const profiles = presets.map((p, i) => {
    const frames = {}
    for (const page of ['home', 'live', 'flow', 'detail', 'welcome']) {
      frames[page] = Object.fromEntries(
        widgets.map((key, j) => [key, [1000 + i, 1000 + j, 8000, 8000]]),
      )
    }
    delete frames.home.music
    frames.live.dial = 0
    return { ...p, frames }
  })
  const bookmarks = Array.from({ length: 64 }, (_, i) => i.toString(16).padStart(64, '0'))
  const snippets = Array(8).fill({ title: '字'.repeat(20), text: '令'.repeat(220) })
  let value
  const storage = {
    read: () => value,
    write: (text) => {
      value = text
      return true
    },
  }
  const prefs = await workspace(storage, assert.fail)
  assert.equal(prefs.update({ profiles, bookmarks, snippets }), true)
  assert.ok(Buffer.byteLength(JSON.stringify(prefs.state)) > 16384)
  assert.ok(Buffer.byteLength(value) <= 16384)
  assert.match(value, /"frames36"/)
  const restored = await workspace(storage, assert.fail)
  assert.deepEqual(restored.state.profiles, profiles)
  assert.deepEqual(restored.state.bookmarks, bookmarks)
  assert.deepEqual(restored.state.snippets, snippets)
  const shared = shareCode(restored.current())
  assert.ok(shared.length > 1600 && shared.length <= 6000)
  assert.deepEqual(readCode(shared), profiles[0])
  assert.doesNotMatch(shared, /frames36|bookmarks|snippets/)
  for (const home of ['not-a-frame', 'zzzzzzzzzzzz', '.'.repeat(30), null]) {
    const broken = cleanSettings({ version: 1, profiles: [{ frames36: { home } }] })
    assert.deepEqual(broken.profiles[0].frames, {})
  }
})

test('persisted personal settings are small and validated, including template lengths and clock fields', () => {
  const cfg = cleanSettings({
    version: 1,
    profiles: [
      { scene: 'url(x)', layout: 7, player: 'yes', dockSize: [], __proto__: { timer: false } },
    ],
    active: 99,
    volume: -1,
    rest: 31,
    bookmarks: ['session-name', 'sample-0', 'sample-0', 'a'.repeat(64)],
    snippets: [
      { text: 'x', title: 't', secret: true },
      { text: 'x'.repeat(221), title: 't' },
    ],
    clock: { phase: 'focus', until: -1 },
  })
  assert.deepEqual(cfg.profiles[0], presets[0])
  assert.deepEqual(cfg.bookmarks, ['sample-0', 'a'.repeat(64)])
  assert.deepEqual(cfg.snippets, [{ text: 'x', title: 't' }])
  assert.equal(cfg.active, 0)
  assert.equal(cfg.volume, 100)
  assert.equal(cfg.rest, 5)
  assert.equal(cfg.clock, null)
})
test('failed writes do not freeze the UI, and a newer schema remains intact', async () => {
  let saved = 0,
    notices = 0
  const prefs = await workspace(
    { read: () => '{"version":2}', write: () => saved++ },
    () => notices++,
  )
  prefs.edit({ palette: 'blue' })
  assert.equal(prefs.current().palette, 'blue')
  assert.equal(saved, 0)
  const unavailable = await workspace(
    {
      read: () => null,
      write: () => {
        throw Error('full')
      },
    },
    () => notices++,
  )
  unavailable.edit({ compact: true })
  assert.equal(unavailable.current().compact, true)
  assert.equal(notices, 2)
  assert.equal(prefs.readyToLeave(), false)
  assert.equal(unavailable.readyToLeave(), false)
})
test('slow storage keeps last value even with overlapping edits and widget saves', async () => {
  const snapshots = [],
    pending = []
  const prefs = await workspace(
    {
      read: () => null,
      write: (s) => {
        snapshots.push(JSON.parse(s))
        return new Promise((done) => pending.push(done))
      },
    },
    assert.fail,
  )
  assert.equal(prefs.readyToLeave(), true)
  prefs.edit({ shade: 20 })
  assert.equal(prefs.readyToLeave(), false)
  prefs.update({ volume: 43 })
  prefs.edit({ shade: 35 })
  assert.equal(snapshots.length, 1)
  pending.shift()(true)
  await new Promise((r) => setImmediate(r))
  assert.equal(snapshots.length, 2)
  assert.equal(snapshots[1].profiles[0].shade, 35)
  assert.equal(snapshots[1].volume, 43)
  assert.equal(prefs.readyToLeave(), false)
  pending.shift()(true)
  assert.equal(await prefs.whenSaved(), true)
  assert.equal(prefs.readyToLeave(), true)
})
