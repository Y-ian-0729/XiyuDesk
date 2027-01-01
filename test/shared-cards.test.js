import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeCards } from '../web/shared-cards.js'
import { widgetDocument } from '../web/widget-store.js'
const notes = (...pages) => ({ pages, index: 0 })
const tasks = (...items) => ({ version: 1, items })
const row = (id, title = id) => ({ id, title, date: '2026-01-01', done: false })
test('card reconciliation merges independent pages, tasks, removals and unrelated fields', () => {
  const base = { version: 1, notes: notes('a', 'b'), tasks: tasks(row('1'), row('2')) }
  const local = {
    ...base,
    notes: notes('a!', 'b'),
    tasks: tasks(row('1')),
    countdown: { date: '2026-01-01' },
  }
  const remote = {
    ...base,
    notes: notes('a', 'b!'),
    tasks: tasks(row('1', 'updated'), row('2'), row('3')),
    weather: { city: 'local' },
  }
  const { conflicts, merged } = mergeCards(base, local, remote)
  assert.deepEqual(conflicts, [])
  assert.deepEqual(merged.notes.pages, ['a!', 'b!', ''])
  assert.deepEqual(merged.tasks.items, [row('1', 'updated'), row('3')])
  assert.deepEqual(merged.countdown, local.countdown)
  assert.deepEqual(merged.weather, remote.weather)
  assert.equal(base.tasks.items.length, 2)
})
test('explicit choices resolve only colliding fields and preserve additions and deletions', () => {
  const base = { version: 1, notes: notes('a'), tasks: tasks(row('1')) }
  const local = { ...base, notes: notes('left', '2'), tasks: tasks(row('2')) }
  const remote = { ...base, notes: notes('right', '', '3'), tasks: tasks(row('1', 'changed')) }
  const unresolved = mergeCards(base, local, remote)
  assert.deepEqual(unresolved.conflicts, ['便签第 1 页', '同一条待办'])
  for (const side of ['local', 'remote']) {
    const { merged } = mergeCards(base, local, remote, side)
    assert.deepEqual(merged.notes.pages, [side === 'local' ? 'left' : 'right', '2', '3'])
    assert.deepEqual(
      merged.tasks.items,
      side === 'local' ? [row('2')] : [row('2'), row('1', 'changed')],
    )
  }
})
test('anonymous or over-capacity task edits are never silently truncated', () => {
  const numbered = (offset) =>
    tasks(...Array.from({ length: 31 }, (_, i) => row(String(i + offset))))
  for (const [local, remote] of [
    [numbered(0), numbered(31)],
    [tasks({ title: 'one' }), tasks({ title: 'two' })],
  ]) {
    const { conflicts, merged } = mergeCards({}, { tasks: local }, { tasks: remote }, 'local')
    assert.equal(conflicts.length, 1)
    assert.deepEqual(merged.tasks, local)
  }
})
test('reject malformed or future data before cross-window writes', () => {
  for (const text of [
    '{}',
    '{"version":2}',
    '{"version":1,"tasks":false}',
    '{"version":1,"other":{}}',
    '{',
    ' '.repeat(66000),
  ]) {
    assert.throws(() => widgetDocument(text))
  }
})
