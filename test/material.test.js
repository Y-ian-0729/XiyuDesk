import assert from 'node:assert/strict'
import test from 'node:test'
import { presentation } from '../web/frame-geometry.js'

const item = { mw: 320, mh: 240, cap: 1.35, extra: true }
const rect = [150, 100, 360, 360]

test('native components need no extra surface for opacity alone', () => {
  const clean = presentation(item, rect)
  assert.equal(clean.opacity, 1)
  assert.equal(clean.material, 'auto')
  assert.equal(clean.surface, false)
  for (const [opacity, value] of [
    [-1, 0.1],
    [10, 0.1],
    [37, 0.37],
    [98, 0.98],
    [100, 1],
    [110, 1],
  ]) {
    const model = presentation(item, rect, { opacity })
    assert.equal(model.opacity, value)
    assert.equal(model.surface, false)
    assert.deepEqual(model.rect, clean.rect)
  }
})

test('material changes keep the content rectangle, scale, radius, and fit unchanged', () => {
  for (const shape of ['auto', 'square', 'round', 'circle', 'pill', 'custom']) {
    for (const fit of ['auto', 'contain', 'flow']) {
      const form = { shape, fit, radius: 17, zoom: 92 }
      const original = presentation(item, rect, form)
      for (const material of ['glass', 'mist', 'solid', 'ink', 'clear']) {
        const model = presentation(item, rect, { ...form, material, opacity: 71 })
        assert.deepEqual(model, { ...original, material, opacity: 0.71, surface: true })
      }
    }
  }
})
