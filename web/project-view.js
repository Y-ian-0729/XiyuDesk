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
