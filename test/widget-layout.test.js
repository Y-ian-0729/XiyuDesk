import { arrange, freeSpace } from '../web/widget-layout.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
const items = [
  ['calendar', 320],
  ['tasks', 296],
  ['notes', 216],
  ['weather', 230],
  ['resources', 234],
  ['countdown', 216],
].map(([id, mh]) => ({ id, mh, extra: true }))
const mins = {
  side: [57, 189],
  focus: [55, 74],
  status: [177, 46],
  header: [728, 48],
  usage: [362, 210],
  dial: [208, 208],
  cards: [570, 173],
  graph: [377, 368],
  summary: [322, 244],
  composer: [308, 136],
  thread: [577, 235],
  index: [179, 190],
  welcome: [672, 380],
}
test('auto layout stays on the desktop without collisions after applying minimum sizes', () => {
  for (const W of [1540, 1600, 1778, 1860])
    for (const page of ['home', 'live', 'flow', 'detail', 'welcome']) {
      const main = {
        home: ['usage', 'dial', 'cards'],
        live: ['header', 'usage', 'dial', 'cards'],
        flow: ['header', 'graph', 'summary', 'composer'],
        detail: ['header', 'thread', 'composer', 'index'],
        welcome: ['header', 'welcome'],
      }[page]
      const ids = [...main, 'side', 'focus', 'status', ...items.map((x) => x.id)]
      for (let subset = 0; subset < 1 << ids.length; subset++) {
        const boxes = Object.fromEntries(ids.map((id, i) => [id, (subset >> i) & 1 ? true : 0]))
        const values = arrange(items, boxes, W, page, false)
        const visible = Object.entries(values).filter(([, v]) => v)
        for (const [i, [key, [x, y, w, h]]] of visible.entries()) {
          const min =
            key === 'composer' && page === 'detail'
              ? [652, 91]
              : key === 'dial' && page === 'live'
                ? [338, 176]
                : (mins[key] ?? [220, Math.round(items.find((x) => x.id === key).mh * 0.68)])
          const rect = visible[i][1]
          rect[2] = Math.max(min[0], w)
          rect[3] = Math.max(min[1], h)
          if (x < 0 || x + rect[2] > W || y < 0 || y + rect[3] > 1000)
            throw Error(JSON.stringify({ page, W, key, values }))
          for (let j = 0; j < i; j++) {
            const [a, b, c, d] = visible[j][1]
            if (
              Math.min(x + rect[2], a + c) - Math.max(x, a) > 0.1 &&
              Math.min(y + rect[3], b + d) - Math.max(y, b) > 0.1
            )
              throw Error(JSON.stringify({ page, W, key, values }))
          }
        }
        assert.equal(visible.length, Object.values(boxes).filter(Boolean).length)
      }
    }
})

test('placement reuses an empty slot, never mutates occupied boxes, and signals when to reflow', () => {
  const slot = [1160, 105, 320, 320]
  const boxes = { calendar: 0, side: [46, 105, 263, 566], usage: [325, 105, 800, 600] }
  const item = { mw: 320, mh: 320, minW: 220, minH: 218 }
  const before = structuredClone(boxes)
  assert.deepEqual(freeSpace(item, boxes, 1540, slot), slot)
  assert.deepEqual(boxes, before)
  assert.equal(freeSpace(item, { full: [0, 0, 1540, 1000] }, 1540, slot), null)
})
