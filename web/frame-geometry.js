// All frame math uses the unscaled desktop (height 1000), never device pixels.
// The same constraints apply to the inspector, pointer, keyboard, rules and imports.
const clamp = (v, lo, hi) => Math.min(Math.max(lo, v), hi)
export const ratioCode = ([, , w, h]) => Math.round((w / h) * 10000)
export const squareOnly = (item, form) => item.dial || form?.shape === 'circle'
export function aspect(item, form, W) {
  if (squareOnly(item, form)) return 1
  return form?.ratio ? clamp(form.ratio / 10000, item.minW / 1000, W / item.minH) : 0
}

// Fit from one authoritative dimension, an available slot or equal area.
// Preserve the chosen anchor, including a right/centre alignment on monitor changes.
export function frameBounds(item, box, W, form, mode = 'inside', ax = 0, ay = 0) {
  const [x, y, w, h] = box
  const r = aspect(item, form, W)
  let width = clamp(w, item.minW, W),
    height = clamp(h, item.minH, 1000)
  if (r) {
    const target =
      mode === 'w'
        ? w / r
        : mode === 'h'
          ? h
          : mode === 'area'
            ? Math.sqrt((w * h) / r)
            : Math.min(w / r, h)
    height = clamp(target, Math.max(item.minH, item.minW / r), Math.min(W / r, 1000))
    width = height * r
  }
  return [
    clamp(x + (w - width) * ax, 0, Math.max(0, W - width)),
    clamp(y + (h - height) * ay, 0, Math.max(0, 1000 - height)),
    width,
    height,
  ]
}
export function restoreBox(item, box, W, form) {
  if (!aspect(item, form, W)) return frameBounds(item, box, W)
  const space = W - box[2]
  // When a display gets narrower, do not expand into a neighbouring panel.
  // Ignore subpixel differences caused by the fixed-point save format.
  const mode = box[2] + 0.25 < box[3] * aspect(item, form, W) ? 'inside' : 'h'
  const vertical = 1000 - box[3]
  return frameBounds(
    item,
    box,
    W,
    form,
    mode,
    space < 0.5 ? 0.5 : clamp(box[0] / space, 0, 1),
    vertical < 0.5 ? 0.5 : clamp(box[1] / vertical, 0, 1),
  )
}

export function dragBox(item, box, W, form, edge, dx, dy, proportional = false) {
  const [x, y, w, h] = box
  if (!edge)
    return [clamp(x + dx, 0, Math.max(0, W - w)), clamp(y + dy, 0, Math.max(0, 1000 - h)), w, h]
  const sx = edge.includes('e') ? 1 : edge.includes('w') ? -1 : 0
  const sy = edge.includes('s') ? 1 : edge.includes('n') ? -1 : 0
  const maxW = sx ? (sx > 0 ? W - x : x + w) : w + 2 * Math.min(x, W - x - w)
  const maxH = sy ? (sy > 0 ? 1000 - y : y + h) : h + 2 * Math.min(y, 1000 - y - h)
  let width = clamp(w + sx * dx, item.minW, maxW),
    height = clamp(h + sy * dy, item.minH, maxH)
  if (proportional || aspect(item, form, W)) {
    const u = (sx * dx) / w,
      v = (sy * dy) / h
    const factor = clamp(
      1 + (Math.abs(u) > Math.abs(v) ? u : v),
      Math.max(item.minW / w, item.minH / h),
      Math.min(maxW / w, maxH / h),
    )
    width = w * factor
    height = h * factor
  }
  return [
    Math.max(0, x + ((1 - sx) * (w - width)) / 2),
    Math.max(0, y + ((1 - sy) * (h - height)) / 2),
    width,
    height,
  ]
}
export function scaleBox(item, box, W, percent) {
  const [x, y, w, h] = box
  const k = clamp(percent / 100, Math.max(item.minW / w, item.minH / h), Math.min(W / w, 1000 / h))
  return [
    clamp(x + (w - w * k) / 2, 0, Math.max(0, W - w * k)),
    clamp(y + (h - h * k) / 2, 0, Math.max(0, 1000 - h * k)),
    w * k,
    h * k,
  ]
}
export function alignBox(box, W, position, margin = 0) {
  const [, , w, h] = box
  const start = (room, n) =>
    n === 1 ? room / 2 : n === 0 ? Math.min(room, margin) : Math.max(0, room - margin)
  return [
    start(Math.max(0, W - w), position % 3),
    start(Math.max(0, 1000 - h), Math.floor(position / 3)),
    w,
    h,
  ]
}
// Absence follows the material's own rim and elevation. Zero explicitly hides them.
export const finishDefaults = Object.freeze({
  material: 'auto',
  opacity: 100,
  stroke: null,
  strokeColor: '#72eadb',
  shadow: null,
  shadowColor: '#06101e',
  blur: 28,
  offsetX: 0,
  offsetY: 10,
})

export function applyFinish(node, model) {
  const { style } = node
  node.toggleAttribute('data-rotated', !!model.rotate)
  if (model.rotate) style.setProperty('--frame-angle', model.rotate + 'deg')
  else style.removeProperty('--frame-angle')
  if (!node.hasAttribute('data-surface')) return
  Object.assign(style, finishEffects(model))
}

// Miniatures and live components share the same accent colours and alpha.
// The miniatures derive pixel distances from their own container height.
export function finishEffects(model, unit = (n) => n + 'px') {
  const { stroke, shadow, blur, offsetX, offsetY } = model
  const colour = (key) => (/^#[\da-f]{6}$/i.test(model[key]) ? model[key] : finishDefaults[key])
  const alpha = Math.round((shadow * 255) / 100)
    .toString(16)
    .padStart(2, '0')
  return {
    border:
      stroke == null
        ? ''
        : stroke === 0
          ? 'none'
          : unit(stroke) + ' solid ' + colour('strokeColor'),
    boxShadow:
      shadow == null
        ? ''
        : shadow === 0
          ? 'none'
          : [unit(offsetX), unit(offsetY), unit(blur), colour('shadowColor') + alpha].join(' '),
  }
}

// Keep the allocated slot stable while controls and backing rotate together.
// Smoothly exchange its dimensions over a quarter turn so even long bars can
// use the full frame at ±90°. A circle needs no extra space at any angle.
export function rotatedBox(box, angle, circle) {
  if (angle % 180 === 0 || circle) return box
  const [x, y, w, h] = box
  if (Math.abs(angle) === 90) return [x + (w - h) / 2, y + (h - w) / 2, h, w]
  const a = (angle * Math.PI) / 180
  const c = Math.abs(Math.cos(a)),
    s = Math.abs(Math.sin(a))
  const width = w * c * c + h * s * s,
    height = h * c * c + w * s * s
  const limit = Math.min(w / (width * c + height * s), h / (height * c + width * s))
  const u = width * limit,
    v = height * limit
  return [x + (w - u) / 2, y + (h - v) / 2, u, v]
}

// A rounded shell has an inscribed rectangular safe area. Keep the original
// component (including all inputs) intact and centred inside it. No mask may
// cut off a control, no wrapper may change its event or container ancestry.
export function presentation(item, box, form = {}) {
  const { shape = 'auto', fit = 'auto', zoom = 100, rotate = 0 } = form
  const { material, opacity, stroke, strokeColor, shadow, shadowColor, blur, offsetX, offsetY } = {
    ...finishDefaults,
    ...form,
  }
  const faceBox = rotatedBox(box, rotate, shape === 'circle')
  const [x, y, w, h] = faceBox
  const radius =
    Math.min(w, h) *
    { auto: 0, square: 0, round: 0.116, pill: 0.5, circle: 0.5, custom: (form.radius ?? 0) / 100 }[
      shape
    ]
  const rim = Math.min(stroke ?? 0, Math.min(w, h) * 0.24)
  const pad = rim + Math.max(0, radius - rim) * (1 - Math.SQRT1_2)
  const iw = w - 2 * pad,
    ih = h - 2 * pad
  const { mw, mh, cap } = item
  const limit = Math.min(iw / mw, ih / mh)
  let z = (Math.min(cap, limit) * zoom) / 100
  if (fit === 'contain') z = limit * Math.min(1, zoom / 100)
  else if (fit === 'flow' && item.extra) z = Math.min(iw / (mw * 0.86), ih / (mh * 0.9), zoom / 100)
  else if (fit === 'flow') z = Math.min(limit, zoom / 100)
  else z = Math.min(z, limit)
  const width = fit === 'contain' ? mw * z : iw
  const height = fit === 'contain' ? mh * z : ih
  return {
    shape,
    fit,
    radius,
    z,
    format: w / h >= 1.65 ? 'wide' : w / h <= 0.92 ? 'tall' : 'balanced',
    material,
    opacity: clamp(opacity, 10, 100) / 100,
    faceBox,
    rotate,
    stroke: stroke === null ? null : rim,
    strokeColor,
    shadow,
    shadowColor,
    blur,
    offsetX,
    offsetY,
    surface:
      shape !== 'auto' ||
      fit === 'contain' ||
      material !== 'auto' ||
      stroke !== null ||
      shadow !== null,
    rect: [x + (w - width) / 2, y + (h - height) / 2, width / z, height / z],
  }
}
