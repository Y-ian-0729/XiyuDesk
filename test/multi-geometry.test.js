import assert from 'node:assert/strict'
import test from 'node:test'
import { selectionBounds, transformSelection } from '../web/multi-geometry.js'

const ids = Object.freeze(['tasks', 'calendar', 'notes'])
const boxes = Object.freeze({
  tasks: Object.freeze([65, 10, 270, 200]),
  calendar: Object.freeze([560, 295, 320, 280]),
  notes: Object.freeze([1210, 630, 170, 180]),
  weather: Object.freeze([20, 690, 340, 214]),
  dock: 0,
})
const items = Object.freeze(
  Object.keys(boxes).map((id) => Object.freeze({ id, minW: 140, minH: 110 })),
)
const grouped = Object.freeze({
  tasks: Object.freeze({ group: 1 }),
  calendar: Object.freeze({ group: 1 }),
})
const run = (action, options = {}) =>
  transformSelection({ action, ids, boxes, items, W: 1600, primary: 'tasks', ...options })
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b)
function safe({ boxes: next, error }, W = 1600) {
  assert.equal(error, undefined)
  for (const id of ids) {
    const [x, y, w, h] = next[id]
    assert.ok(
      x >= 0 &&
        y >= 0 &&
        w >= 140 - 1e-7 &&
        h >= 110 - 1e-7 &&
        x + w <= W + 1e-7 &&
        y + h <= 1000 + 1e-7,
      JSON.stringify(next),
    )
  }
  assert.equal(next.weather, boxes.weather)
  assert.equal(next.dock, 0)
  return next
}

test('selection union ignores hidden and absent cards and movement stops all members at one boundary', () => {
  assert.deepEqual(selectionBounds([], boxes), [0, 0, 0, 0])
  assert.deepEqual(selectionBounds([...ids, 'clock', 'dock'], boxes), [65, 10, 1315, 800])
  for (const [dx, dy, mx, my] of [
    [1e6, 1e6, 220, 190],
    [-1e6, -1e6, -65, -10],
    [10.5, 4.125, 10.5, 4.125],
    [0, 0, 0, 0],
  ]) {
    const moved = safe(run('move', { forms: grouped, dx, dy }))
    for (const id of ids) {
      const [x, y, w, h] = boxes[id]
      assert.deepEqual(moved[id], [x + mx, y + my, w, h])
    }
  }
})

test('all eight handles scale the complete selection, retaining the opposite anchor, relative positions and gaps', () => {
  for (const W of [1540, 1600, 1860]) {
    for (const edge of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
      for (const amount of [-20000, -71.1234567, 0, 20.25, 30000]) {
        const dx = edge.includes('w') ? -amount : amount,
          dy = edge.includes('n') ? -amount : amount
        const result = safe(run('resize', { edge, dx, dy, W, forms: grouped }), W)
        const before = selectionBounds(ids, boxes),
          after = selectionBounds(ids, result)
        const scale = after[2] / before[2]
        near(after[3] / before[3], scale)
        if (amount === 0) assert.deepEqual(result, boxes)
        if (amount < 0) assert.ok(scale < 1)
        if (amount > 0) assert.ok(scale > 1)
        if (amount === -20000) near(result.notes[2], 140)
        for (const [axis, negative, positive] of [
          [0, 'w', 'e'],
          [1, 'n', 's'],
        ]) {
          const anchor = edge.includes(negative) ? 1 : edge.includes(positive) ? 0 : 0.5
          near(before[axis] + before[2 + axis] * anchor, after[axis] + after[2 + axis] * anchor)
          for (const id of ids) {
            near(result[id][axis] - after[axis], (boxes[id][axis] - before[axis]) * scale)
            near(result[id][2 + axis], boxes[id][2 + axis] * scale)
          }
        }
      }
    }
  }
})

test('a card against a perpendicular edge or at the minimum size stops the whole selection', () => {
  const atEdge = { ...boxes, tasks: [65, 0, 270, 200], notes: [1210, 630, 140, 180] }
  for (const [edge, dx] of [
    ['e', 150],
    ['se', -35],
  ]) {
    const result = safe(run('resize', { boxes: atEdge, dx, edge }))
    assert.deepEqual(result, atEdge)
  }
})

test('alignment positions group envelopes along either axis without altering internal offsets', () => {
  const members = ['tasks', 'calendar']
  for (const [action, axis, k] of [
    ['left', 0, 0],
    ['centerX', 0, 0.5],
    ['right', 0, 1],
    ['top', 1, 0],
    ['centerY', 1, 0.5],
    ['bottom', 1, 1],
  ]) {
    const next = safe(run(action, { forms: grouped }))
    const bounds = selectionBounds(ids, boxes)
    for (const block of [members, ['notes']]) {
      const rect = selectionBounds(block, next)
      near(rect[axis] + rect[axis + 2] * k, bounds[axis] + bounds[axis + 2] * k)
    }
    for (const id of ids) {
      assert.equal(next[id][1 - axis], boxes[id][1 - axis])
      assert.deepEqual(next[id].slice(2), boxes[id].slice(2))
    }
    near(next.tasks[axis] - next.calendar[axis], boxes.tasks[axis] - boxes.calendar[axis])
  }
})

test('distribution uses true gaps between mixed-size units and ignores selection order', () => {
  for (const [axis, action] of [
    [0, 'distributeX'],
    [1, 'distributeY'],
  ]) {
    const next = safe(run(action, { ids: ['calendar', 'notes', 'tasks', 'calendar'] }))
    assert.deepEqual(next.tasks, boxes.tasks)
    assert.deepEqual(next.notes, boxes.notes)
    near(
      next.calendar[axis] - next.tasks[axis] - next.tasks[axis + 2],
      next.notes[axis] - next.calendar[axis] - next.calendar[axis + 2],
    )
    const extra = { ...boxes, clock: [350, 172, 145, 140] }
    const forms = { tasks: { group: 7 }, clock: { group: 7 } }
    const withGroup = safe(run(action, { ids: [...ids, 'clock'], boxes: extra, forms }))
    const first = selectionBounds(['tasks', 'clock'], withGroup)
    assert.deepEqual(withGroup.clock, extra.clock)
    near(
      withGroup.calendar[axis] - first[axis] - first[axis + 2],
      withGroup.notes[axis] - withGroup.calendar[axis] - withGroup.calendar[axis + 2],
    )
  }
  const touching = {
    ...boxes,
    tasks: [0, 0, 200.3, 120],
    calendar: [220, 20, 300.2, 140],
    notes: [500.5, 10, 151.8, 137],
  }
  const adjusted = safe(run('distributeX', { boxes: touching }))
  near(adjusted.calendar[0], 200.3)
})

test('matching width, height and size honors the primary anchor, locks, circles and four-decimal ratios', () => {
  const source = { ...boxes, calendar: [560, 295, 320, 320], notes: [1000, 365, 300, 150] }
  const forms = { calendar: { shape: 'circle' }, notes: { ratio: 20000 } }
  const width = safe(run('width', { boxes: source, forms }))
  assert.deepEqual(width.calendar, [560, 295, 270, 270])
  assert.deepEqual(width.notes, [1000, 365, 270, 135])
  const height = safe(run('height', { boxes: source, forms }))
  assert.deepEqual(height.calendar, [560, 295, 200, 200])
  assert.deepEqual(height.notes, [1000, 365, 400, 200])
  const size = safe(run('size', { primary: 'calendar' }))
  for (const id of ids) assert.deepEqual(size[id], [...boxes[id].slice(0, 2), 320, 280])
  const precise = safe(
    run('size', {
      boxes: { ...boxes, tasks: [65, 10, 320, 180] },
      forms: { notes: { ratio: 17778 } },
    }),
  )
  assert.deepEqual(precise.notes, [1210, 630, 320, 180])
  const dial = safe(
    run('height', { items: items.map((row) => ({ ...row, dial: row.id === 'calendar' })) }),
  )
  assert.deepEqual(dial.calendar, [560, 295, 200, 200])
})

test('locked selections and impossible operations reject atomically and leave the input intact', () => {
  const invalid = [
    ['width', { forms: grouped }],
    ['size', { forms: { notes: { shape: 'circle' } } }],
    ['size', { forms: { notes: { ratio: 20000 } } }],
    ['width', { primary: 'notes', items: [...items, { id: 'calendar', minW: 200, minH: 110 }] }],
    ['height', { boxes: { ...boxes, notes: [1210, 820, 170, 180] } }],
    ['height', { primary: 'weather' }],
    ['distributeX', { forms: grouped }],
    [
      'distributeY',
      { boxes: { ...boxes, notes: [420, 500, 170, 180], calendar: [150, 20, 340, 400] } },
    ],
    ['move', { dx: NaN }],
    ['resize', { edge: 'invalid' }],
    ['resize', { edge: 'se', dy: Infinity }],
    ['top', { ids: ['tasks', 'clock'] }],
    ['top', { ids: ['tasks', 'dock'] }],
    ['move', { ids: [] }],
    ['left', { ids: ['notes', 'calendar'], forms: grouped }],
    ['toString', {}],
  ]
  for (const action of [
    'move',
    'resize',
    'distributeX',
    'distributeY',
    'size',
    'width',
    'height',
    'left',
    'centerX',
    'bottom',
  ]) {
    invalid.push([action, { edge: 'se', dx: 30, forms: { notes: { locked: true } } }])
  }
  for (const [action, options] of invalid) {
    const result = run(action, options)
    assert.match(result.error || '', /[\u4e00-\u9fa5]/, action)
    assert.equal(result.boxes, options.boxes || boxes)
  }
})

test('fractional monitor widths and item minima never spill past a hard boundary', () => {
  let seed = 192001209
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let i = 0; i < 256; i++) {
    const W = 1540 + random() * 320
    const items = ids.map((id) => ({ id, minW: 47 + random() * 67, minH: 29 + random() * 61 }))
    const boxes = Object.fromEntries(
      items.map(({ id, minW, minH }) => {
        const w = minW + random() * 140,
          h = minH + random() * 100
        return [id, [random() * (W - w), random() * (1000 - h), w, h]]
      }),
    )
    const result = run('resize', {
      items,
      boxes,
      W,
      edge: ['s', 'e', 'w', 'n', 'nw', 'ne', 'sw', 'se'][i % 8],
      dx: (random() - 0.5) * 20000,
      dy: (random() - 0.5) * 20000,
    })
    assert.equal(result.error, undefined)
    for (const { id, minW, minH } of items) {
      const [x, y, w, h] = result.boxes[id]
      assert.ok(w >= minW && h >= minH && x >= 0 && y >= 0 && x + w <= W && y + h <= 1000)
      near(w / h, boxes[id][2] / boxes[id][3])
    }
  }
})
