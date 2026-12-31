import assert from 'node:assert/strict'
import test from 'node:test'
import { expandGroups, layerOrder, reordered } from '../web/layers.js'
import {
  cleanSettings,
  layoutFields,
  presets,
  readCode,
  shareCode,
  validateProfile,
  workspace,
} from '../web/workspace.js'

const order = Object.freeze(['weather', 'notes', 'calendar', 'tasks', 'resources', 'usage'])
const items = Object.freeze(order.map((id) => Object.freeze({ id })))
const rect = Object.freeze([123, 456, 2200, 3700])
const visible = (...ids) => Object.fromEntries(ids.map((id) => [id, rect]))

test('legacy pages use back-to-front default ranks until a visible layer is explicitly ordered', () => {
  const cards = ['controls', 'side', 'notes', 'composer', 'calendar', 'header', 'dock'].map(
    (id) => ({ id }),
  )
  const expected = ['notes', 'calendar', 'side', 'header', 'composer', 'controls', 'dock']
  assert.deepEqual(layerOrder(cards, {}), expected)
  assert.deepEqual(layerOrder(cards, { tasks: { level: 1 }, notes: { locked: true } }), expected)
  assert.deepEqual(
    layerOrder(items, {
      notes: { level: 47 },
      calendar: { level: 1 },
      tasks: { level: 1 },
      usage: { level: 19 },
    }),
    ['calendar', 'tasks', 'usage', 'notes', 'weather', 'resources'],
  )
  assert.deepEqual(layerOrder([], {}), [])
})

test('front and back pack a noncontiguous pick, while one-step moves preserve runs at either edge', () => {
  const pick = Object.freeze(['usage', 'calendar', 'notes', 'calendar'])
  assert.deepEqual(reordered(order, pick, 'front'), [
    'weather',
    'tasks',
    'resources',
    'notes',
    'calendar',
    'usage',
  ])
  assert.deepEqual(reordered(order, pick, 'back'), [
    'notes',
    'calendar',
    'usage',
    'weather',
    'tasks',
    'resources',
  ])
  assert.deepEqual(reordered(order, pick, 'up'), [
    'weather',
    'tasks',
    'notes',
    'calendar',
    'resources',
    'usage',
  ])
  assert.deepEqual(reordered(order, pick, 'down'), [
    'notes',
    'calendar',
    'weather',
    'tasks',
    'usage',
    'resources',
  ])
  assert.deepEqual(reordered(order, ['calendar', 'tasks', 'weather'], 'down'), [
    'weather',
    'calendar',
    'tasks',
    'notes',
    'resources',
    'usage',
  ])
  assert.deepEqual(reordered(order, ['weather', 'notes'], 'down'), order)
  assert.deepEqual(reordered(order, ['resources', 'usage'], 'up'), order)
})

test('drag placement inserts a multi-selection immediately above or below a surviving target', () => {
  const pick = ['usage', 'calendar']
  assert.deepEqual(reordered(order, pick, 'above', 'notes'), [
    'weather',
    'notes',
    'calendar',
    'usage',
    'tasks',
    'resources',
  ])
  assert.deepEqual(reordered(order, pick, 'below', 'notes'), [
    'weather',
    'calendar',
    'usage',
    'notes',
    'tasks',
    'resources',
  ])
  for (const action of ['above', 'below']) {
    for (const target of ['calendar', 'usage', 'missing', undefined])
      assert.deepEqual(reordered(order, pick, action, target), order)
  }
})

test('all reorder actions preserve the relative order of picked and remaining layers for every subset', () => {
  for (let mask = 0; mask < 2 ** order.length; mask++) {
    const pick = order.filter((_, i) => mask & (1 << i))
    const rest = order.filter((id) => !pick.includes(id))
    for (const action of ['up', 'down', 'front', 'back', 'above', 'below']) {
      const targets = ['above', 'below'].includes(action) ? order : [undefined]
      for (const target of targets) {
        const result = reordered(order, [...pick].reverse(), action, target)
        assert.deepEqual(
          result.filter((id) => pick.includes(id)),
          pick,
        )
        assert.deepEqual(
          result.filter((id) => !pick.includes(id)),
          rest,
        )
        if (!pick.length || !rest.length || pick.includes(target)) assert.deepEqual(result, order)
        else if (target) {
          const offset = rest.indexOf(target) + Number(action === 'above')
          assert.deepEqual(result, [...rest.slice(0, offset), ...pick, ...rest.slice(offset)])
        }
      }
    }
  }
})

test('group expansion merges all selected groups in layer order and skips nonvisible members', () => {
  const forms = {
    notes: { group: 2, locked: true },
    usage: { group: 2 },
    tasks: { group: 1 },
    calendar: { group: 1 },
    app4: { group: 2 },
  }
  assert.deepEqual(expandGroups(['usage'], order, forms), ['notes', 'usage'])
  assert.deepEqual(
    expandGroups(['resources', 'tasks', 'usage', 'tasks'], order, forms),
    order.slice(1),
  )
  assert.deepEqual(expandGroups(['calendar', 'tasks'], order, forms), ['calendar', 'tasks'])
  assert.deepEqual(expandGroups(['missing', 'weather'], order, forms), ['weather'])
  assert.deepEqual(expandGroups([], order, forms), [])
})

test('group, lock, material, opacity and level survive storage; memberships are page-local and pruned after removal', async () => {
  let raw
  const storage = {
    read: () => raw,
    write(value) {
      raw = value
      return true
    },
  }
  const prefs = await workspace(storage, assert.fail)
  const frames = {
    home: visible('calendar', 'tasks', 'app4'),
    live: visible('calendar'),
    flow: visible('usage'),
  }
  const forms = {
    home: {
      calendar: { group: 47, locked: true, material: 'glass', opacity: 10, level: 47 },
      tasks: { group: 47, level: 2 },
      app4: { group: 47, level: 1 },
    },
    live: { calendar: { group: 47, shape: 'round' } },
    flow: { usage: { group: 47 } },
  }
  assert.equal(prefs.edit({ frames, forms }), true)
  const restored = await workspace(storage, assert.fail)
  assert.deepEqual(restored.current().forms, {
    home: forms.home,
    live: { calendar: { shape: 'round' } },
  })
  assert.deepEqual(
    layerOrder(
      Object.keys(frames.home).map((id) => ({ id })),
      restored.current().forms.home,
    ),
    ['app4', 'tasks', 'calendar'],
  )
  assert.equal(restored.edit({ frames: { home: { calendar: rect, tasks: 0, app4: rect } } }), true)
  assert.equal(restored.current().forms.home.calendar.group, 47)
  assert.equal(restored.edit({ frames: { home: visible('calendar') } }), true)
  const { group, ...style } = forms.home.calendar
  assert.equal(group, 47)
  assert.deepEqual(restored.current().forms, { home: { calendar: style } })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual((await workspace(storage, assert.fail)).current().forms, {
    home: { calendar: style },
  })
  assert.equal(forms.home.calendar.group, 47)
})

test('per-display layouts retain local groups; sharing strips software and orphan groups, simple codes also drop extensions', () => {
  const frames = {
    home: visible(
      'notes',
      'tasks',
      'calendar',
      'resources',
      'app0',
      'qq',
      'baidu',
      'netease',
      'ext0',
    ),
  }
  const forms = {
    home: {
      notes: { group: 2, material: 'ink', locked: true },
      app0: { group: 2 },
      qq: { group: 1 },
      tasks: { group: 1, level: 2 },
      calendar: { group: 1, level: 1 },
      resources: { group: 3, opacity: 100 },
      ext0: { group: 3 },
      baidu: { group: 4 },
      netease: { group: 4 },
    },
  }
  const doc = { ...presets[0], frames, forms }
  const original = structuredClone(doc)
  const local = layoutFields({ frames, forms })
  assert.deepEqual(local, { frames, forms })
  assert.notEqual(local.forms.home.notes, forms.home.notes)
  const shared = validateProfile(doc)
  assert.deepEqual(shared.frames.home, visible('notes', 'tasks', 'calendar', 'resources', 'ext0'))
  assert.deepEqual(shared.forms.home, {
    notes: { material: 'ink', locked: true },
    tasks: forms.home.tasks,
    calendar: forms.home.calendar,
    resources: forms.home.resources,
    ext0: forms.home.ext0,
  })
  const code = shareCode(doc)
  assert.doesNotMatch(code, /"(?:app0|qq|netease|baidu|ext0)"/)
  const compact = readCode(code)
  assert.deepEqual(compact.frames.home, visible('notes', 'tasks', 'calendar', 'resources'))
  assert.deepEqual(compact.forms.home, {
    notes: { material: 'ink', locked: true },
    tasks: forms.home.tasks,
    calendar: forms.home.calendar,
    resources: { opacity: 100 },
  })
  assert.deepEqual(doc, original)
})

test('invalid layer metadata rejects a shared layout and is isolated to the affected widget in private data', () => {
  const frames = { home: visible('calendar', 'notes') }
  for (const field of [
    ...['group', 'level'].flatMap((k) =>
      [0, -1, 48, 1.5, '1', null].map((value) => ({ [k]: value })),
    ),
    { locked: 1 },
    { locked: 'true' },
    { locked: false },
    { opacity: 9 },
    { opacity: 101 },
    { opacity: 75.5 },
    { material: 'url(file:///private)' },
    { material: '__proto__' },
    { material: null },
    { css: 'position:fixed' },
  ]) {
    const forms = { home: { notes: field, calendar: { group: 1, locked: true, level: 3 } } }
    const profile = { ...presets[0], frames, forms }
    assert.equal(layoutFields({ frames, forms }), null)
    assert.equal(validateProfile(profile), null)
    assert.equal(readCode('XIYU-1 ' + JSON.stringify(profile)), null)
    assert.deepEqual(cleanSettings({ version: 1, profiles: [profile] }).profiles[0].forms, {
      home: { calendar: { locked: true, level: 3 } },
    })
  }
  assert.equal(layoutFields({ frames, forms: {}, active: 0 }), null)
  assert.equal(layoutFields({ frames, forms: {}, bookmarks: [] }), null)
})
