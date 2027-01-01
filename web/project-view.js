// The graph and the message directory share the same node order. A recorded
// conversation may only have graph nodes for its last four turns.
const palette = ['#ffbf7b', '#8ab6ff', '#68ead4', '#99aabf']

export function flowGraph(nodes, focus, fork, icon, esc) {
  const xy = fork
    ? [
        [50, 9],
        [50, 34],
        [26, 63],
        [74, 63],
        [50, 91],
      ]
    : nodes.map((_, i) => [50, nodes.length === 1 ? 50 : 10 + (80 * i) / (nodes.length - 1)])
  const routes = fork
    ? [
        [0, 1],
        [1, 2],
        [1, 3],
        [2, 4],
        [3, 4],
      ]
    : nodes.slice(1).map((_, i) => [i, i + 1])

  // Percent coordinates let the same cables meet the ports on widescreen
  // monitors and laptops. Card height is 15% of the diagram (75 SVG units
  // either side of center). Leave a little space in front of each arrow.
  const lines = routes
    .map(([from, to]) => {
      const x = xy[from][0] * 10,
        y = xy[from][1] * 10 + 75
      const a = xy[to][0] * 10,
        b = xy[to][1] * 10 - 85
      const mid = (b + y) / 2
      const r = Math.sign(a - x) * 26
      const path = r
        ? `M${x} ${y} V${mid - 26} q0 26 ${r} 26 H${a - r} q${r} 0 ${r} 26 V${b}`
        : `M${x} ${y} V${b}`
      const state = nodes[to][2]
      return `<g stroke="${palette[state]}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
      <path d="${path}" ${state === 3 ? 'stroke-dasharray="6 9"' : ''}/>
      ${state === 0 || state === 1 ? `<path class="moving" d="${path}" stroke="#f8fcff"/>` : ''}
      <path d="M${a - 8} ${b - 8}l8 8 8-8"/></g>`
    })
    .join('')
  const buttons = nodes
    .map(([title, symbol, state, note], j) => {
      const branch = fork && (j === 2 || j === 3)
      return `<button type="button" class="node flowStep${branch ? ' branch' : ''}"
       style="--n:${palette[state]};left:${xy[j][0]}%;top:${xy[j][1]}%" data-node="${j}" aria-pressed="${focus === j}">
      <span class="face">${icon(symbol, 23)}<span class="tick">${icon(['clock', 'wave', 'check', 'lock'][state], 13, 2.5)}</span></span>
      <span class="col"><strong>${esc(title)}</strong><small>${esc(note)}</small></span>
      <span class="stepIndex" aria-hidden="true">${String(j + 1).padStart(2, '0')}</span></button>`
    })
    .join('')
  return `<svg class="edges" viewBox="0 0 1000 1000" fill="none" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>${buttons}`
}

// Click a recent process event to open that exact event in the transcript.
// Use array indices, never a text search: repeated tool names are common.
export function activityPreview(rows, focus, types, icon, esc) {
  const buttons = []
  for (let i = rows.length - 1; i >= 0 && buttons.length < 3; i--) {
    const [time, kind, step, title] = rows[i]
    if (!types[kind] || (focus >= 0 && focus !== step)) continue
    const [symbol, , color] = types[kind]
    buttons.unshift(`<button class="row" data-jumpmark="${i}" style="--event:${color}">
      <time>${esc(time)}</time>${icon(symbol, 17)}<span>${esc(title)}</span>${icon('next', 15)}
    </button>`)
  }
  if (!buttons.length) return ''
  return `<section class="activityPreview">
    <div class="row sb"><h3>${focus >= 0 ? '关联过程' : '近期过程'}</h3>
      <button data-view="detail" class="textbtn">全部消息 ${icon('arrow2', 16)}</button></div>
    ${buttons.join('')}</section>`
}

export function stepDirectory(nodes, rows, recorded, esc, icon) {
  if (!nodes.length) return ''
  const first = new Map()
  for (let i = 0; i < rows.length; i++) {
    const step = rows[i][2]
    if (step >= 0 && !first.has(step)) first.set(step, i)
  }
  const steps = nodes
    .map(([title, symbol, state, note], i) => {
      const jump = first.has(i)
        ? `data-jumpmark="${first.get(i)}" title="定位至${esc(title)}"`
        : 'disabled title="还没有关联消息"'
      return `<button class="row" ${jump} style="--n:${palette[state]}">
      <span>${icon(symbol, 18)}</span><span class="col"><b>${esc(title)}</b><small>${esc(note)}</small></span>
      ${first.has(i) ? icon('next', 15) : ''}</button>`
    })
    .join('')
  return `<nav class="stepDirectory" aria-label="消息定位">
    <h3>${recorded ? '近期轮次' : '步骤定位'}</h3>${steps}</nav>`
}

// A project remembers one logical reading position, never a DOM tree. Average
// heights are used only for unmounted rows. At each window boundary re-anchor
// to the measured row so expanded output, wrapping and translations can differ.
const logs = new WeakMap()
const locations = new WeakMap()
export const sameThread = (log, project) => logs.get(log)?.project === project
export function scrollHistory(log) {
  logs.get(log)?.scroll()
}

export function windowHistory(log, project, ids, rows, render, changed, reset, focus) {
  const previous = logs.get(log)
  if (ids.length <= 80) {
    logs.delete(log)
    locations.delete(project)
    log.removeAttribute('role')
    return false
  }
  const size = Math.max(44, Math.ceil(log.clientHeight / 32) + 24)
  const overscan = 12
  // The scrollbar covers the complete filtered transcript. Limit estimates
  // for exceptionally large outputs, which are measured when actually shown.
  const offsets = new Uint32Array(ids.length + 1)
  for (let j = 0; j < ids.length; j++) {
    const k = ids[j]
    const row = rows[k]
    const message = row[1] === 'me' || row[1] === 'ai' || row[1] === 'answer'
    const length = message ? row[3].length : project.open.has(k) ? row[5].length : 0
    const lines = Math.min(24, Math.ceil(length / 54))
    offsets[j + 1] = offsets[j] + (message ? 78 : 44) + lines * 26
  }
  const spacer = () => {
    const el = document.createElement('div')
    el.setAttribute('aria-hidden', 'true')
    return el
  }
  const above = previous?.above ?? spacer()
  const below = previous?.below ?? spacer()
  const mounted = previous?.mounted ?? new Map()
  if (!previous) log.replaceChildren(above, below)
  log.setAttribute('role', 'feed')
  let first = -1,
    end = -1

  function fill(index, offset, bottom, moved) {
    first = Math.max(0, Math.min(index - overscan, ids.length - size))
    end = Math.min(ids.length, first + size)
    above.style.height = offsets[first] + 'px'
    below.style.height = offsets[ids.length] - offsets[end] + 'px'
    const keep = new Set(ids.slice(first, end))
    for (const [key, item] of mounted) {
      if (keep.has(key)) continue
      item.node.remove()
      mounted.delete(key)
    }
    let cursor = above.nextElementSibling
    for (let j = first; j < end; j++) {
      const key = ids[j]
      const row = rows[key]
      const open = project.open.has(key)
      const label = project.nodes?.[row[2]]?.[0]
      const item = mounted.get(key)
      let node = item?.node
      if (
        !item ||
        (!moved &&
          (item.open !== open ||
            item.label !== label ||
            item.rev !== project.rev ||
            item.row.length !== row.length ||
            item.row.some((v, n) => v !== row[n])))
      ) {
        cursor.insertAdjacentHTML('beforebegin', render(key))
        node = cursor.previousElementSibling
        if (item) {
          if (cursor === item.node) cursor = cursor.nextElementSibling
          item.node.remove()
        }
        mounted.set(key, { node, row: row.slice(), open, label, rev: project.rev })
      } else if (node !== cursor) log.insertBefore(node, cursor)
      else cursor = cursor.nextElementSibling
      node.setAttribute('aria-posinset', j + 1)
      node.setAttribute('aria-setsize', ids.length)
    }
    changed(moved)
    const anchor = mounted.get(ids[index]).node
    log.scrollTop = bottom
      ? log.scrollHeight
      : index === 0 && offset === 0
        ? 0
        : anchor.offsetTop - offset
  }
  // A large scrollbar drag can completely skip the current DOM window.
  function locate(top) {
    let low = 0,
      high = ids.length
    while (low + 1 < high) {
      const mid = (low + high) >>> 1
      if (offsets[mid] > top) high = mid
      else low = mid
    }
    return low
  }
  function scroll() {
    const top = log.scrollTop
    const bottom = top + log.clientHeight >= log.scrollHeight - 2
    let j = first,
      offset = 0
    if (bottom) j = ids.length - 1
    else if (top < above.offsetHeight) j = locate(top)
    else if (top >= below.offsetTop) j = locate(offsets[end] + top - below.offsetTop)
    else {
      while (j + 1 < end && mounted.get(ids[j + 1]).node.offsetTop <= top) j++
      offset = top < 2 ? 0 : mounted.get(ids[j]).node.offsetTop - top
    }
    if ((first > 0 && j - first < 4) || (end < ids.length && end - j < size - 2 * overscan + 4))
      fill(j, offset, bottom, true)
    if (bottom) locations.delete(project)
    else locations.set(project, { key: ids[j], offset })
  }
  logs.set(log, { project, above, below, mounted, scroll })
  const saved = !reset && project.threadTop !== null && locations.get(project)
  const key = project.jump ?? focus ?? saved?.key
  const bottom = !reset && key == null && project.threadTop === null
  const index = bottom ? ids.length - 1 : key == null ? 0 : Math.max(0, ids.indexOf(key))
  fill(index, saved?.offset ?? 0, bottom, false)
  return true
}
