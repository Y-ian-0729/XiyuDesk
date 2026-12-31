// Logical coordinates. First look for a gap, so additions preserve a hand-tuned layout.
export function freeSpace(item, boxes, W, previous) {
  const occupied = Object.values(boxes).filter(Boolean)
  const fits = ([x, y, w, h]) =>
    x >= 0 &&
    y >= 0 &&
    x + w <= W + 0.1 &&
    y + h <= 1000.1 &&
    occupied.every(
      ([a, b, c, d]) => x + w + 6 <= a || a + c + 6 <= x || y + h + 6 <= b || b + d + 6 <= y,
    )
  for (const box of [previous, item.base]) if (box && fits(box)) return box
  const [, , width, height] = item.base || [0, 0, item.mw, item.mh]
  for (const [w, h] of [
    [width, height],
    [Math.max(item.minW, width * 0.86), Math.max(item.minH, height * 0.86)],
  ]) {
    const xs = [W - 46 - w, 46],
      ys = [103, 879 - h]
    for (const [x, y, c, d] of occupied) {
      xs.push(x, x + c + 14, x - w - 14)
      ys.push(y, y + d + 14, y - h - 14)
    }
    for (const y of ys) for (const x of xs) if (fits([x, y, w, h])) return [x, y, w, h]
  }
  return null
}

// Keep edge controls anchored and reserve a flank or a bottom row for utility cards.
// All changes are recorded together as one undoable editor action.
export function arrange(catalog, boxes, W, page, compact) {
  const next = { ...boxes }
  const on = (id) => !!boxes[id]
  const put = (id, ...box) => {
    if (on(id)) next[id] = box
  }
  const extras = catalog.filter((p) => p.extra && on(p.id))
  const n = extras.length,
    gap = 16
  for (const p of catalog) if (!p.extra && on(p.id)) next[p.id] = p.base
  let x = 46,
    y = 105,
    w = W - 92,
    h = 774
  const hasContent = [
    'cards',
    'usage',
    'dial',
    'header',
    'graph',
    'summary',
    'composer',
    'thread',
    'index',
    'welcome',
  ].some(on)
  if (n > 6) {
    // Three compact sections: header/controls, main workspace, two utility rows.
    y = 88
    h = 812
    // Full installations may have 12 utilities, 6 extensions and 8 app
    // bindings. Keep 464 units for the active project and its input area.
    const cols = Math.min(10, Math.ceil(n / 2))
    const inset = cols === 10 ? 20 : x,
      spacing = cols === 10 ? 6 : gap
    const cell = (W - inset * 2 - (cols - 1) * spacing) / cols
    extras.slice(0, 20).forEach((p, i) => {
      const row = i >= cols
      put(
        p.id,
        inset + (i % cols) * (cell + spacing),
        y + h - (row ? 144 : 332),
        cell,
        row ? 144 : 176,
      )
    })
    h -= 348
    if (n > 20) {
      w -= Math.ceil((n - 20) / 3) * 160
      extras
        .slice(20)
        .forEach((p, i) =>
          put(p.id, x + w + gap + Math.floor(i / 3) * 160, y + (i % 3) * 160, 144, 144),
        )
    }
  } else if (n && (n >= 4 || !hasContent)) {
    const rows = hasContent || n <= 3 ? 1 : 2
    const rowHeight = hasContent ? 244 : Math.min(378, (h - gap * (rows - 1)) / rows)
    const cols = Math.ceil(n / rows)
    const cell = Math.min(460, (w - gap * (cols - 1)) / cols)
    const start = x + (w - cols * cell - (cols - 1) * gap) / 2
    extras.forEach((p, i) =>
      put(
        p.id,
        start + (i % cols) * (cell + gap),
        hasContent ? y + h - rowHeight : y + Math.floor(i / cols) * (rowHeight + gap),
        cell,
        rowHeight,
      ),
    )
    if (hasContent) h -= rowHeight + gap
  } else if (n) {
    const col = Math.min(372, Math.floor(w * 0.227))
    const sizes =
      n === 3
        ? extras.map((p) => p.mh)
        : extras.map((p) => (n === 1 ? Math.min(h, p.mh * 1.36) : (h - gap) / 2))
    const scale = n === 3 ? (h - 2 * gap) / sizes.reduce((a, b) => a + b) : 1
    let top = y
    extras.forEach((p, i) => {
      const size = sizes[i] * scale
      put(p.id, x + w - col, top, col, size)
      top += size + gap
    })
    w -= col + gap
  }
  if (['side', 'focus', 'status'].some(on)) {
    const width = compact && !on('status') ? 76 : 263
    let bottom = y + h
    for (const [id, height] of [
      ['status', 62],
      ['focus', 110],
    ])
      if (on(id)) {
        bottom -= height
        put(id, x, bottom, width, height)
        bottom -= gap
      }
    put('side', x, y, width, bottom - y)
    x += width + gap
    w -= width + gap
  }
  if (!hasContent && n && n <= 6) {
    // Centre an independent collection of utilities in the space beside the rail.
    const cols = Math.ceil(n / (n > 3 ? 2 : 1)),
      cell = Math.min(460, (w - (cols - 1) * gap) / cols)
    extras.forEach(({ id }, i) => {
      next[id][0] = x + (w - cols * cell - (cols - 1) * gap) / 2 + (i % cols) * (cell + gap)
      next[id][2] = cell
    })
    return next
  }
  if (on('header')) {
    const header = n > 6 ? 50 : 66
    put('header', x, y, w, header)
    y += header + gap
    h -= header + gap
  }
  if (page === 'flow') {
    const right = on('summary') || on('composer')
    const left = right ? Math.round(w * 0.535) : w
    if (on('graph')) {
      put('graph', x, y, left, h)
      x += left + gap
      w -= left + gap
    }
    const composer = on('summary') ? Math.min(202, h - 244 - gap, Math.round(h * 0.345)) : h
    put('composer', x, y + h - composer, w, composer)
    put('summary', x, y, w, on('composer') ? h - composer - gap : h)
  } else if (page === 'detail') {
    if (on('composer')) {
      const height = on('thread') || on('index') ? 120 : Math.min(h, 296)
      put('composer', x, y + h - height, w, height)
      h -= height + gap
    }
    const steps = on('thread') ? Math.min(260, w * 0.235) : w
    put('index', x + w - steps, y, steps, h)
    put('thread', x, y, on('index') ? w - steps - gap : w, h)
  } else if (page === 'welcome') put('welcome', x, y, w, h)
  else {
    if (on('cards')) {
      const height = on('dial') || on('usage') ? Math.max(173, Math.round(h * 0.39)) : h
      // With only one utility, extend project cards across the spare space below it.
      const fullWidth = n === 1 && (on('dial') || on('usage'))
      put('cards', x, y + h - height, fullWidth ? W - 46 - x : w, height)
      h -= height + gap
      if (fullWidth) next[extras[0].id][3] = h
    }
    if (on('dial')) {
      const size = on('usage') ? Math.min(w * 0.43, page === 'home' ? h : Infinity) : w
      if (page === 'home') {
        const d = Math.min(size, h)
        put('dial', on('usage') ? x + w - d : x + (w - d) / 2, y + (h - d) / 2, d, d)
      } else put('dial', x + w - size, y, size, h)
      w -= size + gap
    }
    put('usage', x, y, w, h)
  }
  return next
}
