// All sizes are in the logical desktop's units. Keep presets independent of
// the current frame so switching back and forth never multiplies a scale.
export function widgetSizes(item, width) {
  const { minW, minH, dial, base, mw, mh } = item
  const standardW = Math.max(minW, base?.[2] || mw)
  const standardH = Math.max(minH, base?.[3] || mh)
  const size = (key, name, horizontal, vertical) => {
    let w = Math.min(width, Math.max(minW, Math.round(standardW * horizontal)))
    let h = Math.min(1000, Math.max(minH, Math.round(standardH * vertical)))
    if (dial) w = h = Math.min(w, h)
    return { key, name, w, h }
  }
  return [
    size('compact', '紧凑', 0.76, 0.76),
    size('standard', '标准', 1, 1),
    dial ? size('wide', '舒展', 1.13, 1.13) : size('wide', '宽幅', 1.4, 1),
    size('large', '大号', 1.28, 1.28),
  ]
}

// Keep the closest free position, anchoring the outside edges of peripherals.
// The candidates are boundaries of the free rectangles between other panels.
// If a crowded page cannot fit the new size, keep it on-screen and let the
// editor's normal overlap feedback and save confirmation protect the layout.
export function fitWidgetSize(id, { w, h }, boxes, width) {
  const [left, top, oldW, oldH] = boxes[id]
  const anchorX = width - left - oldW <= 52 ? left + oldW - w : left
  const anchorY = 1000 - top - oldH <= 52 ? top + oldH - h : top
  const x = Math.max(0, Math.min(width - w, anchorX))
  const y = Math.max(0, Math.min(1000 - h, anchorY))
  const others = Object.entries(boxes)
    .filter(([key, box]) => key !== id && box)
    .map(([, [a, b, c, d]]) => [a, b, a + c, b + d])
  const fits = (u, v, gap) =>
    others.every(
      ([a, b, r, t]) => u + w + gap <= a || u >= r + gap || v + h + gap <= b || v >= t + gap,
    )
  if (fits(x, y, 0)) return [x, y, w, h]
  for (const gap of [10, 0]) {
    const xs = new Set([x, 0, width - w]),
      ys = new Set([y, 0, 1000 - h])
    for (const [a, b, r, t] of others) {
      xs.add(a - w - gap).add(r + gap)
      ys.add(b - h - gap).add(t + gap)
    }
    let best,
      distance = Infinity
    for (const u of xs) {
      if (u < 0 || u + w > width) continue
      for (const v of ys) {
        if (v < 0 || v + h > 1000) continue
        const delta = (u - x) ** 2 + (v - y) ** 2
        if (delta < distance && fits(u, v, gap)) {
          best = [u, v, w, h]
          distance = delta
        }
      }
    }
    if (best) return best
  }
  return [x, y, w, h]
}

export function sizePicker(host, select) {
  let current,
    currentWidth,
    choices = []
  host.setAttribute('role', 'group')
  host.setAttribute('aria-label', '组件尺寸预设')
  const buttons = Array.from({ length: 4 }, (_, i) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('aria-keyshortcuts', String(i + 1))
    button.onclick = () => select(choices[i])
    host.append(button)
    return button
  })
  return {
    pick(index) {
      if (choices[index]) select(choices[index])
    },
    update(item, width, w, h) {
      host.hidden = !item
      if (!item) return
      if (current !== item || currentWidth !== width) {
        current = item
        currentWidth = width
        choices = widgetSizes(item, width)
        choices.forEach(({ key, name, w, h }, i) => {
          const button = buttons[i]
          button.dataset.size = key
          button.textContent = name
          button.title = name + ' · ' + w + ' × ' + h + '  (' + (i + 1) + ')'
          button.setAttribute('aria-label', name + '，' + w + ' × ' + h)
        })
      }
      choices.forEach((size, i) => {
        const active = Math.abs(w - size.w) < 0.5 && Math.abs(h - size.h) < 0.5
        if (buttons[i].getAttribute('aria-pressed') !== String(active))
          buttons[i].setAttribute('aria-pressed', String(active))
      })
    },
  }
}
