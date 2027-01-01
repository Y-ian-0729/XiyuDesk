import assert from 'node:assert/strict'
import test from 'node:test'
import {
  changeGroup,
  cleanGroups,
  expandGroups,
  groupOrder,
  groupPath,
  unitKey,
} from '../web/layers.js'
import { guideTargets, snapAxis, transformSelection } from '../web/multi-geometry.js'
import { layoutFields, shareCode, readCode, presets } from '../web/workspace.js'

const ids = ['notes', 'tasks', 'calendar', 'resources', 'usage']
const root = {
  notes: { group: 1, parents: [3, 4], material: 'ink' },
  tasks: { group: 1, parents: [3, 4] },
  calendar: { group: 2, parents: [3, 4] },
  resources: { group: 2, parents: [3, 4] },
  usage: { group: 4 },
}
const boxes = Object.fromEntries(ids.map((id, i) => [id, [10 + i * 200, 100 + i * 10, 120, 90]]))
const nest = (members, forms = {}, scope) => changeGroup(forms, members, scope).forms
test('nested groups keep each subtree, support edit-in-place, single-level ungroup and branch-local layer moves', () => {
  const one = nest(ids.slice(0, 2), { notes: { material: 'ink' } })
  const two = nest(ids.slice(2, 4), one)
  const pair = nest(ids.slice(0, 4), two)
  const all = nest(ids, pair)
  assert.deepEqual(all, root)
  assert.deepEqual(one, { notes: { group: 1, material: 'ink' }, tasks: { group: 1 } })
  assert.deepEqual(changeGroup(all, ids, null, true).forms, pair)
  assert.deepEqual(changeGroup(pair, ids.slice(0, 4), null, true).forms, two)
  assert.deepEqual(expandGroups(['notes'], ids, root), ids)
  assert.deepEqual(expandGroups(['notes'], ids, root, 4), ids.slice(0, 4))
  assert.deepEqual(expandGroups(['notes'], ids, root, 3), ids.slice(0, 2))
  assert.deepEqual(expandGroups(['notes'], ids, root, 1), ['notes'])
  assert.deepEqual(groupOrder(ids, ids.slice(0, 2), 'front', null, root, 3), [
    'calendar',
    'resources',
    'notes',
    'tasks',
    'usage',
  ])
  const unwrapped = changeGroup(root, ['notes', 'tasks'], 3, true).forms
  assert.deepEqual(unwrapped.notes, { group: 3, parents: [4], material: 'ink' })
  assert.deepEqual(nest(['notes', 'tasks'], unwrapped, 3), root)
  assert.ok(changeGroup(root, ['notes', 'usage'], 3).error)
  assert.ok(changeGroup(root, ids.slice(0, 2), 1).error)
})
test('eight levels are supported without creating a ninth or introducing duplicate keys', () => {
  let forms = {}
  const all = Array.from({ length: 10 }, (_, i) => 'w' + i)
  for (let i = 2; i <= 9; i++) forms = nest(all.slice(0, i), forms)
  assert.deepEqual(groupPath(forms.w0), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(unitKey(forms.w0), 8)
  assert.equal(unitKey(forms.w0, 1), undefined)
  assert.equal(unitKey(forms.w0, 6), 5)
  assert.ok(changeGroup(forms, all).error)
  assert.ok(cleanGroups(forms))
})
test('removing hidden or unshareable leaves collapses unary parents and keeps all surviving branches', () => {
  const form = { ...root }
  delete form.tasks
  delete form.usage
  assert.equal(cleanGroups(form), true)
  assert.deepEqual(form, {
    notes: { material: 'ink', group: 3 },
    calendar: { group: 2, parents: [3] },
    resources: { group: 2, parents: [3] },
  })
  const nodes = { ...root, app0: root.usage }
  delete nodes.usage
  const profile = {
    ...presets[0],
    frames: {
      home: Object.fromEntries(Object.keys(nodes).map((id) => [id, [200, 300, 1200, 900]])),
    },
    forms: { home: nodes },
  }
  const shared = readCode(shareCode(profile))
  assert.ok(!shared.forms.home.app0)
  assert.deepEqual(shared.forms.home.notes, { material: 'ink', group: 1, parents: [3] })
  assert.deepEqual(profile.forms.home.notes.parents, [3, 4])
  const layout = layoutFields({ frames: profile.frames, forms: profile.forms })
  assert.deepEqual(layout.forms.home, profile.forms.home)
  assert.notEqual(layout.forms.home.notes.parents, profile.forms.home.notes.parents)
})
test('corrupt parent chains cannot create cycles or inconsistent branch membership', () => {
  for (const invalid of [
    { group: 1, parents: [1] },
    { parents: [2] },
    { group: 2, parents: [3, 2] },
    { group: 1 },
    { group: 1, parents: [3] },
  ]) {
    const forms = { notes: { group: 1, parents: [2], material: 'glass' }, tasks: invalid }
    const frames = { home: { notes: [0, 0, 5000, 5000], tasks: [5000, 0, 5000, 5000] } }
    assert.equal(layoutFields({ frames, forms: { home: forms } }), null)
    assert.equal(cleanGroups(forms), false)
    assert.deepEqual(forms, { notes: { material: 'glass' } })
  }
})
test('a nested block aligns as a single unit until the user enters that branch', () => {
  const run = (list, scope, action = 'top') =>
    transformSelection({ ids: list, scope, action, boxes, forms: root, W: 1600 })
  assert.ok(run(ids).error)
  assert.ok(run(ids.slice(0, 2), 4).error)
  const result = run(ids.slice(0, 4), 3)
  assert.ok(!result.error)
  assert.deepEqual(
    ids.map((id) => result.boxes[id][1]),
    [100, 110, 100, 110, 140],
  )
  assert.deepEqual(run(ids.slice(0, 2), 1).boxes.tasks, [210, 100, 120, 90])
  assert.ok(run(ids.slice(0, 2), 1, 'move').boxes)
})
test('guides freeze other group envelopes and snap to actual horizontal and vertical whitespace', () => {
  const targets = guideTargets(['usage'], boxes, root, 3)
  assert.equal(targets[0].length, 2)
  assert.equal(targets[0][0].to, 330)
  const row = {
    left: [10, 10, 100, 80],
    right: [290, 0, 100, 100],
    wait: 0,
    off: [145, 300, 100, 60],
  }
  const check = (rect, dx, expected, dist) => {
    const guide = snapAxis(guideTargets([], row, {})[0], 0, 1000, rect, '', dx, 0)
    assert.equal(guide.kind, 'equal')
    assert.equal(guide.offset, expected)
    assert.deepEqual(
      guide.segments.map((s) => s.to - s.from),
      [dist, dist],
    )
    assert.equal(guide.segments[0].cross, 50)
  }
  check([150, 10, 100, 80], 4, -4, 40)
  check([570, 10, 50, 80], -2, 2, 180)
  const column = { a: [0, 10, 100, 80], b: [0, 290, 100, 80] }
  const y = snapAxis(guideTargets([], column, {})[1], 1, 1000, [0, 141, 100, 100], '', 0, -5)
  assert.equal(y.kind, 'equal')
  assert.equal(y.offset, 4)
  assert.equal(y.label, '等距 50')
})
test('resizing matches lengths without changing the fixed axis, and a distant drag offers no snap', () => {
  const targets = guideTargets([], { notes: [50, 20, 220, 90] }, {})
  const rect = [500, 150, 215, 120]
  const resize = snapAxis(targets[0], 0, 1600, rect, 'e', 2, 0)
  assert.equal(resize.kind, 'size')
  assert.equal(resize.offset, 3)
  assert.equal(snapAxis(targets[1], 1, 1000, rect, 'e', 2, 0), null)
  assert.equal(snapAxis(targets[0], 0, 1600, rect, '', 2, 0), null)
  const center = snapAxis(targets[0], 0, 1600, rect, '', 195, 0)
  assert.equal(center.kind, 'canvas')
  assert.equal(center.at, 800)
  assert.equal(center.offset, -2.5)
})
