import { aspect, dragBox, squareOnly } from './frame-geometry.js'
import { unitKey } from './layers.js'

const EPS = 1e-7
const alignments = {
  left: [0, 0],
  centerX: [0, 0.5],
  right: [0, 1],
  top: [1, 0],
  centerY: [1, 0.5],
  bottom: [1, 1],
}

export function selectionBounds(ids, boxes) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const id of ids) {
    const box = boxes[id]
    if (!Array.isArray(box)) continue
    const [x, y, w, h] = box
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + w)
    bottom = Math.max(bottom, y + h)
  }
  return left === Infinity ? [0, 0, 0, 0] : [left, top, right - left, bottom - top]
}

// Apply deltas relative to the original pointer-down snapshot. A single
// constrained scale preserves every card's aspect and all inter-card gaps.
function transformBlock(ids, boxes, byId, W, bounds, edge, dx, dy, next) {
  const [a, b, w, h] = bounds
  let minScale = 0
  if (edge)
    for (const id of ids) {
      const item = byId.get(id)
      minScale = Math.max(minScale, item.minW / boxes[id][2], item.minH / boxes[id][3])
    }
  const [left, top, width] = dragBox(
    { minW: w * minScale, minH: h * minScale },
    bounds,
    W,
    null,
    edge,
    dx,
    dy,
    true,
  )
  const k = width / w
  for (const id of ids) {
    const [x, y, c, d] = boxes[id]
    next[id] = [left + (x - a) * k, top + (y - b) * k, c * k, d * k]
  }
}

function matchSize(action, ids, boxes, byId, forms, W, primary, next) {
  if (ids.length < 2 || !ids.includes(primary)) return '请指定主组件，再选择要匹配的组件。'
  const [, , targetW, targetH] = boxes[primary]
  for (const id of ids) {
    if (id === primary) continue
    const [x, y, oldW, oldH] = boxes[id]
    const item = byId.get(id)
    const r = aspect(item, forms[id], W)
    let w = targetW,
      h = targetH
    if (action === 'width') h = r ? w / r : oldH
    else if (action === 'height') w = r ? h * r : oldW
    else if (r) {
      // Stored ratios use four decimals. Circular frames still need an exact square.
      const tolerance = squareOnly(item, forms[id]) ? EPS : 0.00005 + EPS
      if (Math.abs(w / h - r) > tolerance) return '组件比例与主组件不兼容，请改用等宽或等高。'
    }
    if (w < item.minW - EPS || h < item.minH - EPS)
      return '主组件尺寸过小，无法满足其他组件的最小尺寸。'
    if (x + w > W + EPS || y + h > 1000 + EPS)
      return '统一尺寸会超出画布，请先将靠边的组件向内移动。'
    next[id] = [x, y, w, h]
  }
}

function positionUnits(action, units, boxes, bounds, next) {
  const distribute = action === 'distributeX' || action === 'distributeY'
  if (!distribute && !Object.hasOwn(alignments, action)) return '不支持此布局操作。'
  if (distribute && units.length < 3) return '等距分布至少需要三个组件或组合。'
  if (units.length < 2) return '对齐至少需要两个组件或组合。'
  const [axis, anchor] = distribute ? [action === 'distributeX' ? 0 : 1, 0] : alignments[action]
  const size = axis + 2
  let gap = 0,
    cursor = bounds[axis]
  if (distribute) {
    units.sort(
      (a, b) =>
        a.rect[axis] - b.rect[axis] ||
        a.rect[1 - axis] - b.rect[1 - axis] ||
        a.rect[size] - b.rect[size],
    )
    const space = bounds[size] - units.reduce((sum, u) => sum + u.rect[size], 0)
    if (space < -EPS) return '选区空间不足，请先拉开两端的组件或缩小尺寸。'
    gap = Math.max(0, space) / (units.length - 1)
  }
  for (const { members, rect } of units) {
    const delta = cursor + (bounds[size] - rect[size]) * anchor - rect[axis]
    for (const id of members) {
      const box = boxes[id].slice()
      box[axis] += delta
      next[id] = box
    }
    if (distribute) cursor += rect[size] + gap
  }
}

// Reject the whole operation on a constraint failure. Unselected rectangles
// are shared with the source, while changed rectangles are always new arrays.
export function transformSelection({
  ids,
  boxes,
  forms = {},
  items = [],
  W,
  primary,
  scope,
  action,
  dx = 0,
  dy = 0,
  edge,
}) {
  const fail = (error) => ({ boxes, error })
  const selected = [...new Set(ids)]
  if (!selected.length) return fail('请先选择组件。')
  if (!Number.isFinite(W) || W <= 0 || !Number.isFinite(dx) || !Number.isFinite(dy))
    return fail('画布尺寸或移动距离无效。')
  if (selected.some((id) => forms[id]?.locked)) return fail('选区内有位置锁定的组件，请先解锁。')
  const byId = new Map(items.map((item) => [item.id, item]))
  const groups = new Map()
  const sizing = ['width', 'height', 'size'].includes(action)
  for (const id of selected) {
    const box = boxes[id],
      item = byId.get(id)
    if (
      !Array.isArray(box) ||
      box.length !== 4 ||
      !box.every(Number.isFinite) ||
      box[2] <= 0 ||
      box[3] <= 0
    )
      return fail('选中的组件已变化，请重新选择。')
    if (
      (sizing || action === 'resize') &&
      (!Number.isFinite(item?.minW) ||
        !Number.isFinite(item?.minH) ||
        item.minW <= 0 ||
        item.minH <= 0)
    )
      return fail('无法读取所选组件的尺寸限制。')
    const key = unitKey(forms[id], scope) ?? id
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(id)
  }
  if (
    Object.keys(boxes).some(
      (id) => boxes[id] && groups.has(unitKey(forms[id], scope)) && !selected.includes(id),
    )
  )
    return fail('请先选中整个组合。')
  const next = { ...boxes }
  const bounds = selectionBounds(selected, boxes)
  let error
  if (action === 'move' || action === 'resize') {
    if (action === 'resize' && !['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].includes(edge))
      return fail('请选择缩放手柄。')
    transformBlock(selected, boxes, byId, W, bounds, action === 'move' ? '' : edge, dx, dy, next)
  } else if (sizing) {
    if (groups.size < selected.length) return fail('请先解组，再统一各组件的尺寸。')
    error = matchSize(action, selected, boxes, byId, forms, W, primary, next)
  } else {
    const units = Array.from(groups.values(), (members) => ({
      members,
      rect: selectionBounds(members, boxes),
    }))
    error = positionUnits(action, units, boxes, bounds, next)
  }
  if (error) return fail(error)
  for (const id of selected) {
    const rect = next[id],
      [x, y, w, h] = rect
    if (
      !rect.every(Number.isFinite) ||
      x < -EPS ||
      y < -EPS ||
      x + w > W + EPS ||
      y + h > 1000 + EPS
    )
      return fail('调整后超出画布，请检查组件位置。')
    // Preserve fixed anchors and skip sub-pixel noise in undo snapshots.
    const clean = rect.map((v, i) => (Math.abs(v - boxes[id][i]) < EPS ? boxes[id][i] : v))
    if (sizing || action === 'resize') {
      const { minW, minH } = byId.get(id)
      if (w < minW - EPS || h < minH - EPS) return fail('此操作无法保留组件的最小尺寸。')
      clean[2] = Math.min(W, Math.max(minW, clean[2]))
      clean[3] = Math.min(1000, Math.max(minH, clean[3]))
    }
    // Floating point round-off at a clamped limit can otherwise make a
    // subsequent frame appear one ULP outside its min size or screen edge.
    clean[0] = Math.max(0, clean[0] - Math.max(0, clean[0] + clean[2] - W))
    clean[1] = Math.max(0, clean[1] - Math.max(0, clean[1] + clean[3] - 1000))
    next[id] = clean
  }
  return { boxes: next }
}

// Freeze only the other units at pointer-down. Alignment uses the active
// nesting level, and never compares a moving group to its own children.
export function guideTargets(ids, boxes, forms, scope) {
  const omit = new Set(ids),
    groups = new Map()
  for (const [id, box] of Object.entries(boxes)) {
    if (!box || omit.has(id)) continue
    const unit = unitKey(forms[id], scope) ?? id
    if (!groups.has(unit)) groups.set(unit, [])
    groups.get(unit).push(id)
  }
  const units = Array.from(groups.values(), (ids) => selectionBounds(ids, boxes))
  return [0, 1].map((axis) =>
    units.map((r) => ({
      from: r[axis],
      to: r[axis] + r[axis + 2],
      start: r[1 - axis],
      end: r[1 - axis] + r[3 - axis],
    })),
  )
}

// Use actual, edge-to-edge whitespace, not centre distances. Only neighbours
// in the same row/column participate. Centre a card between two neighbours,
// or repeat an existing gap at either end of a row.
export function snapAxis(targets, axis, limit, rect, edge, dx, dy, tolerance = 6) {
  const moving = !edge
  const low = edge.includes(axis ? 'n' : 'w'),
    high = edge.includes(axis ? 's' : 'e')
  if (!moving && !low && !high) return null
  const delta = axis ? dy : dx
  const from = rect[axis] + (moving || low ? delta : 0),
    to = rect[axis] + rect[axis + 2] + (moving || high ? delta : 0)
  const start = rect[1 - axis] + (moving ? (axis ? dx : dy) : 0),
    end = start + rect[3 - axis]
  const shared = (a, b, c, d) => Math.min(b, d) - Math.max(a, c) > Math.min(b - a, d - c) * 0.2
  const axisNames = axis ? ['顶边', '水平中线', '底边'] : ['左边', '垂直中线', '右边']
  const span = to - from
  let best = null
  function offer(at, anchor, kind, label, priority = 0, segments = []) {
    const offset = at - (from + anchor * span),
      distance = Math.abs(offset)
    if (
      distance > tolerance ||
      from + (moving || low ? offset : 0) < -EPS ||
      to + (moving || high ? offset : 0) > limit + EPS
    )
      return
    const score = distance - priority
    if (!best || score < best.score) best = { at, anchor, kind, label, offset, score, segments }
  }
  const before = [],
    after = []
  const anchors = moving ? [0, 0.5, 1] : low ? [0] : [1]
  for (const anchor of anchors)
    offer(anchor * limit, anchor, 'canvas', '画布' + axisNames[anchor * 2], 1)
  for (const target of targets) {
    const { from: a, to: b, start: c, end: d } = target
    const aligned = shared(start, end, c, d)
    if (aligned) {
      if (b <= from + tolerance) before.push(target)
      if (a >= to - tolerance) after.push(target)
    }
    for (const k of anchors) {
      offer(a + (b - a) * k, k, 'align', axisNames[k * 2] + '对齐', aligned ? 0.5 : 0)
      if (k === 0.5) continue
      offer(k ? a : b, k, 'adjacent', '边缘对齐')
      if (aligned) offer(k ? a - 12 : b + 12, k, 'gutter', '间距 12')
      if (!moving)
        offer(
          k ? from + (b - a) : to - (b - a),
          k,
          'size',
          (axis ? '同高 ' : '同宽 ') + Math.round(b - a),
          0.8,
        )
    }
  }
  if (moving) {
    before.sort((a, b) => b.to - a.to)
    after.sort((a, b) => a.from - b.from)
    const [l, ll] = before,
      [r, rr] = after
    const equal = (a, b, at, gap, first, second) => {
      if (gap < 1 || Math.abs(at - from) > tolerance) return
      const lo = Math.max(start, a.start, b.start),
        hi = Math.min(end, a.end, b.end)
      if (hi <= lo) return
      const marks = [first, second].map((x) => ({ from: x, to: x + gap, cross: (lo + hi) / 2 }))
      offer(at, 0, 'equal', '等距 ' + Math.round(gap), 2, marks)
    }
    if (l && r) {
      const gap = (r.from - l.to - span) / 2
      equal(l, r, l.to + gap, gap, l.to, r.from - gap)
    }
    if (l && ll) {
      const gap = l.from - ll.to
      equal(l, ll, l.to + gap, gap, ll.to, l.to)
    }
    if (r && rr) {
      const gap = rr.from - r.to
      equal(r, rr, r.from - gap - span, gap, r.from - gap, r.to)
    }
  }
  return best
}
