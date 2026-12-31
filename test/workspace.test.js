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
  prefs.edit({ shade: 20 })
  prefs.update({ volume: 43 })
  prefs.edit({ shade: 35 })
  assert.equal(snapshots.length, 1)
  pending.shift()(true)
  await new Promise((r) => setImmediate(r))
  assert.equal(snapshots.length, 2)
  assert.equal(snapshots[1].profiles[0].shade, 35)
  assert.equal(snapshots[1].volume, 43)
  pending.shift()(true)
})
