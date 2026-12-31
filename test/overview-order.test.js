import test from 'node:test'
import assert from 'node:assert/strict'
import { overviewOrder } from '../web/live-dashboard.js'

test('session order prioritizes approval, preserves ties and keeps missing usage distinct from zero', () => {
  const rows = [
    { busy: true, usage: { input: 2, output: 1 } },
    { status: '执行失败', usage: { input: 0, output: 0 } },
    { status: '待审批', usage: null },
    { status: '待确认', usage: { input: 1, output: 2 } },
    { state: 2, usage: { input: 8, output: 9 } },
  ]
  const original = structuredClone(rows)
  assert.deepEqual(overviewOrder(rows, 'attention'), [2, 3, 1, 0, 4])
  assert.deepEqual(overviewOrder(rows, 'tokens'), [4, 0, 3, 1, 2])
  assert.deepEqual(overviewOrder(rows, 'source'), [0, 1, 2, 3, 4])
  assert.deepEqual(rows, original)
})
