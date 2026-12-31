import test from 'node:test'
import assert from 'node:assert/strict'
import {
  alignBox,
  aspect,
  dragBox,
  frameBounds,
  presentation,
  restoreBox,
  scaleBox,
  ratioCode,
} from '../web/frame-geometry.js'

const unit = { mw: 320, mh: 240, minW: 144, minH: 132, cap: 1.35, extra: true }
const rect = [500, 280, 400, 300]
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b)
function safe([x, y, w, h], W, ratio = 0) {
  assert.ok(
    x >= -1e-6 &&
      y >= -1e-6 &&
      x + w <= W + 1e-6 &&
      y + h <= 1000.000001 &&
      w >= unit.minW - 1e-6 &&
      h >= unit.minH - 1e-6,
    JSON.stringify([x, y, w, h, W]),
  )
  if (ratio) near(w / h, ratio)
}
test('fixed, temporary and circular resizing keep the opposite corner or edge midpoint stationary', () => {
  for (const edge of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
    for (const offset of [-2000, -79, 0, 51, 2000]) {
      for (const permanent of [true, false]) {
        const box = dragBox(
          unit,
          rect,
          1600,
          permanent ? { ratio: 13333 } : {},
          edge,
          offset,
          -offset,
          !permanent,
        )
        safe(box, 1600, 4 / 3)
        for (const [i, p, k] of [
          [0, 'w', 'e'],
          [1, 'n', 's'],
        ]) {
          const anchor = edge.includes(p) ? 1 : edge.includes(k) ? 0 : 0.5
          near(box[i] + box[i + 2] * anchor, rect[i] + rect[i + 2] * anchor)
        }
      }
    }
  }
  assert.deepEqual(dragBox(unit, rect, 1600, {}, 'e', 35, 120), [500, 280, 435, 300])
  assert.deepEqual(dragBox(unit, rect, 1600, {}, '', -999, 999), [0, 700, 400, 300])
})
test('all nine anchors, bounded percentages and locked ratios survive narrow and ultrawide desktops', () => {
  for (const W of [1540, 1600, 1860]) {
    for (const form of [
      {},
      { shape: 'circle' },
      { ratio: 17778 },
      { ratio: 5625 },
      { ratio: 100 },
      { ratio: 1000000 },
    ]) {
      const r = aspect(unit, form, W)
      for (const mode of ['area', 'w', 'h', 'inside']) {
        const target = frameBounds(unit, rect, W, form, mode, 0.5, 0.5)
        safe(target, W, r)
        for (let i = 0; i < 9; i++) {
          const box = alignBox(target, W, i)
          safe(box, W, r)
          near(box[0], ((W - box[2]) * (i % 3)) / 2)
          near(box[1], ((1000 - box[3]) * Math.floor(i / 3)) / 2)
          for (const k of [10, 70, 100, 120, 500])
            safe(scaleBox(unit, box, W, k), W, box[2] / box[3])
          const restored = restoreBox(unit, box, W, form)
          safe(restored, W, r)
        }
      }
    }
  }
  near(ratioCode(rect), 13333)
  const [x, y, w, h] = restoreBox(unit, [1300, 680, 240, 320], 1540, { shape: 'circle' })
  near(w, h)
  near(x + w, 1540)
  near(y + h, 1000)
})
test('rounded and circular shells inscribe content, including zoomed flow and original-proportion modes', () => {
  for (const shape of ['auto', 'round', 'square', 'pill', 'circle', 'custom']) {
    for (const fit of ['auto', 'flow', 'contain']) {
      for (const zoom of [60, 100, 160]) {
        const box = frameBounds(unit, rect, 1600, { shape })
        const {
          rect: [x, y, w, h],
          radius,
          z,
        } = presentation(unit, box, { shape, fit, zoom, radius: 37 })
        assert.ok(w >= unit.mw * 0.86 - 0.001 && h >= unit.mh * 0.9 - 0.001)
        if (fit === 'contain') near(w / h, unit.mw / unit.mh)
        near(2 * x + w * z, 2 * box[0] + box[2])
        near(2 * y + h * z, 2 * box[1] + box[3])
        assert.ok(
          Math.hypot(Math.max(0, radius + box[0] - x), Math.max(0, radius + box[1] - y)) <=
            radius + 0.00001,
        )
      }
    }
  }
})
