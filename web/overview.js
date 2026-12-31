// This report is exclusively for the sample workspace. Synced sessions and
// imported transcripts have their own renderers and never use demo estimates.
let chartType = 'line'
let cover
const fmt = (n) => n.toLocaleString('en-US')
const pct = (n) => Math.round(n * 1000) / 10 + '%'
const pad = (n) => String(n).padStart(2, '0')
function day(offset) {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return [d.getMonth() + 1, d.getDate()]
}
function dates(week) {
  const [m, d] = day(0),
    [start, first] = day(-6)
  return week ? `${start} 月 ${first} 日 – ${m} 月 ${d} 日` : `${m} 月 ${d} 日`
}

// The default illustration is independent of the optional local still.
function horizon() {
  const waves = Array.from({ length: 55 }, (_, i) => {
    const s = i / 54
    return `<path d="M-60 ${113 + 125 * s} C140 ${80 + 200 * s} 180 ${284 - 105 * s} 309 ${150 + 53 * s} S493 ${97 + 131 * s} 560 ${132 - 85 * s}" stroke="url(#seaLine)" opacity="${0.75 - 0.63 * s}" stroke-width="1.25" fill="none"/>`
  }).join('')
  return `<svg viewBox="0 0 500 280" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><linearGradient id="seaLine"><stop stop-color="#494cb4"/><stop offset=".54" stop-color="#9fa7ff"/><stop offset=".86" stop-color="#7be4fb"/><stop offset="1" stop-color="#9984f6"/></linearGradient>
    <radialGradient id="seaGlow"><stop stop-color="#a0c5ff" stop-opacity=".6"/><stop offset=".6" stop-color="#677dd9" stop-opacity=".18"/><stop offset="1" stop-color="#474db2" stop-opacity="0"/></radialGradient>
    <linearGradient id="moon" x2=".24" y2="1"><stop stop-color="#fff"/><stop offset=".5" stop-color="#cadcff"/><stop offset="1" stop-color="#7c9aff"/></linearGradient></defs>
    <circle cx="336" cy="104" r="186" fill="url(#seaGlow)"/>
    <circle cx="336" cy="104" r="38" fill="url(#moon)"/>
    <circle cx="336" cy="104" r="56" fill="none" stroke="#f2e9ff55" stroke-width=".7"/>
    <circle cx="336" cy="104" r="76" fill="none" stroke="#dff6ff33" stroke-width=".8"/>
    ${waves}</svg>`
}

function gauge(used) {
  const n = 55
  let ticks = ''
  for (let i = 0; i < n; i++) {
    const color = i < Math.round(used * n) ? `hsl(${204 + i * 1.65} 95% 76%)` : '#384356'
    ticks += `<path d="M100 4v20" stroke="${color}" stroke-linecap="round" stroke-width="3.4" transform="rotate(${(i * 180) / (n - 1) - 90} 100 100)"/>`
  }
  return `<div class="budgetGauge"><svg viewBox="0 0 200 106" aria-hidden="true">${ticks}</svg><b>${Math.round(used * 100)}<small>%</small></b></div>`
}
export function sampleOverview(main, { projects, week, filter, states, colorState, esc, icon }) {
  const key = week ? 'days' : 'day',
    total = projects.reduce((sum, p) => sum + p[key], 0)
  const amount = week ? 14.76 : 2.36,
    limit = week ? 35 : 5
  const input = total * 0.75,
    output = total - input
  const segments = states
    .map((s, i) => {
      const count = projects.filter((p) => p.state === i).length
      return `<button class="seg" data-filter="${i}" aria-pressed="${filter === i}" title="筛选${s}项目" style="--tone:${colorState[i]}">
      <b>${count}</b><span><i class="dot"></i>${s}</span></button>`
    })
    .join('')
  const rows = projects
    .map((p, i) => ({ p, i }))
    .sort((a, b) => b.p[key] - a.p[key])
    .filter(({ p }) => filter === -1 || p.state === filter)
    .map(
      ({ p, i }) => `
    <button class="barrow" data-proj="${i}" style="--p:${p.c}">
      <span class="row">${icon(p.ico, 19)}${esc(p.name)}</span>
      <div class="track"><div class="fill" style="width:${pct(p[key] / total)}"></div></div>
      <span class="number">${fmt(p[key])}</span><span class="number muted">${pct(p[key] / total)}</span>${icon('next', 16)}
    </button>`,
    )
    .join('')
  main.innerHTML = `<div class="hdr sb overviewHeader">
      <div class="heading"><h1>项目总览</h1></div>
      <div class="row"><span class="rangeLabel row">${icon('calendar', 18)} ${dates(week)}</span>
        <div class="period" role="group" aria-label="统计范围">
        <button aria-pressed="${!week}" data-time="0">今日</button>
        <button aria-pressed="${week}" data-time="1">近 7 天</button></div>
      </div></div>
    <div id="dash">
      <section class="surface panel trend usage">
        <div class="row sb"><h2>Token 消耗</h2>
          <div class="chartModes row" role="group" aria-label="图表类型">
          <button data-chart="line" title="折线图" aria-label="折线图">${icon('activity', 20)}</button>
          <button data-chart="bars" title="柱状图" aria-label="柱状图">${icon('chart', 20)}</button>
          </div></div>
        <div class="topnums">
          <div class="big number">${fmt(total)}</div>
          <div class="keys row">
            <span class="key"><i class="dot"></i>输入 <b>${fmt(input)}</b></span>
            <span class="key"><i class="dot"></i>输出 <b>${fmt(output)}</b></span>
          </div>
        </div>
        <div id="plot" role="slider" tabindex="0" aria-label="分时 Token 消耗" aria-valuemin="1"></div>
      </section>
      <section class="surface statusCard">
        <div class="stateArt">${horizon()}</div>
        <div class="statusTitle"><h2>项目状态</h2><strong class="number">${projects.length}</strong><span>个项目</span></div>
        <button type="button" class="showArt" data-act="backdrop" aria-label="查看壁纸" title="查看壁纸">${icon('expand', 19)}</button>
        <div class="statRow">${segments}</div>
      </section>
      <section class="surface panel distribution">
        <div class="row sb"><h2>各项目用量</h2>
          ${filter === -1 ? '<span class="caption">Token / 占比</span>' : `<button class="chip" data-filter="${filter}">${states[filter]} ${icon('x', 16)}</button>`}
        </div>
        <div class="barrows">${rows || '<p class="muted small">该状态下没有项目</p>'}</div>
      </section>
      <section class="surface panel cost">
        <h2>预估费用</h2>
        <div class="budgetMain row sb">
          <div class="big number"><small>¥</small> ${amount.toFixed(2)}</div>
          ${gauge(amount / limit)}
        </div>
        <div class="budgetInfo row sb">
          <span>${week ? '7 天预算' : '当日预算'} <b>¥ ${limit.toFixed(2)}</b></span>
          <span>剩余 <b>¥ ${(limit - amount).toFixed(2)}</b></span>
        </div>
      </section>
    </div>`
  const art = document.getElementById('mo-art')
  if (art) {
    // Retain a single element when changing periods or resizing the desktop.
    if (!cover) {
      cover = document.createElement('img')
      cover.alt = ''
      cover.draggable = false
      cover.src = art.src
    }
    main.querySelector('.stateArt').append(cover)
  }
  const plot = main.querySelector('#plot')
  const controls = main.querySelectorAll('[data-chart]')
  function draw() {
    for (const button of controls)
      button.setAttribute('aria-pressed', String(button.dataset.chart === chartType))
    renderPlot(plot, input, output, week)
  }
  for (const button of controls)
    button.onclick = () => {
      chartType = button.dataset.chart
      draw()
    }
  draw()
}

// Round each bucket while retaining the total displayed above the plot.
function distribute(weights, total) {
  const sum = weights.reduce((a, b) => a + b, 0)
  const values = weights.map((x) => Math.round((x * total) / sum))
  values[values.length - 1] += total - values.reduce((a, b) => a + b, 0)
  return values
}
function renderPlot(chart, input, output, week) {
  const a = distribute(
    week
      ? [51, 76, 60, 114, 72, 98, 96]
      : [1.5, 0.9, 0.8, 1.1, 1, 1.3, 3, 6, 11, 8, 6, 10, 7, 14, 9, 6, 11, 8],
    input,
  )
  const b = distribute(
    week
      ? [14, 22, 17, 34, 27, 43, 32]
      : [0.5, 0.6, 0.1, 0.4, 0.4, 0.5, 1, 2, 3, 2, 3.8, 2, 3.5, 4.7, 2.3, 2.1, 3.8, 2.4],
    output,
  )
  const n = a.length,
    w = chart.clientWidth,
    h = chart.clientHeight,
    base = h - 34,
    limit = week ? 150000 : 15000
  const left = 52,
    right = w - 20,
    step = (right - left) / n
  const x = (i) => left + (i + 0.5) * step,
    y = (v) => base - ((base - 12) * v) / limit
  const color = ['#8faeff', '#65d7cb']
  let grid = ''
  for (let k = 0; k <= 3; k++) {
    const value = (k * limit) / 3
    grid += `<path d="M${left} ${y(value)}H${right}" stroke="#b6c9ed" stroke-opacity="${k ? 0.13 : 0.18}" stroke-dasharray="${k ? '3 5' : 'none'}"/>
      <text x="39" y="${y(value) + 5}" text-anchor="end">${k ? value / 1000 + 'k' : 0}</text>`
  }
  for (let k = 0; k <= (week ? 6 : 18); k += week ? 1 : 3) {
    grid += `<text x="${week ? x(k) : x(k - 0.5)}" y="${h - 5}" text-anchor="middle">${week ? day(k - 6).join('/') : pad(k) + ':00'}</text>`
  }
  function trace(data, j) {
    const c = color[j],
      id = 'area' + j
    if (chartType === 'bars') {
      const width = Math.min(23, step * 0.3)
      return data
        .map(
          (value, i) =>
            `<rect x="${x(i) + (j ? 1.7 : -width - 1.7)}" y="${y(value)}" width="${width}" height="${base - y(value)}" rx="3" fill="${c}" opacity=".9"/>`,
        )
        .join('')
    }
    let path = `M${x(0)} ${y(data[0])}`
    for (let i = 1; i < n; i++) {
      const mid = x(i - 0.5)
      path += ` C${mid} ${y(data[i - 1])} ${mid} ${y(data[i])} ${x(i)} ${y(data[i])}`
    }
    const end = x(n - 1),
      last = y(data[n - 1])
    return `<defs><linearGradient id="${id}" x2="0" y2="1">
      <stop stop-color="${c}" stop-opacity=".28"/><stop offset="1" stop-color="${c}" stop-opacity=".012"/></linearGradient></defs>
      <path d="${path}L${end} ${base}H${x(0)}Z" fill="url(#${id})"/>
      <path d="${path}" stroke="${c}" stroke-width="2.9" stroke-linecap="round" fill="none"/>
      <circle cx="${end}" cy="${last}" r="9" fill="${c}" opacity=".16"/>
      <circle cx="${end}" cy="${last}" r="4" fill="${c}"/>`
  }
  chart.innerHTML = `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true">
     ${grid}${trace(a, 0)}${trace(b, 1)}
     <g class="cursor" opacity="0"><path d="M0 8V${base}" stroke="#c3ddff" stroke-dasharray="4 4" opacity=".7"/>
     <circle r="5" stroke="#121a27" stroke-width="2" fill="${color[0]}"/>
     <circle r="5" stroke="#121a27" stroke-width="2" fill="${color[1]}"/></g></svg>
     <div class="tip" hidden></div>`
  const tip = chart.querySelector('.tip'),
    cursor = chart.querySelector('.cursor'),
    circles = cursor.querySelectorAll('circle')
  chart.setAttribute('aria-valuemax', String(n))
  chart.setAttribute('aria-label', week ? '每日 Token 消耗' : '每小时 Token 消耗')
  let index
  function show(i, visible = true) {
    i = Math.min(n - 1, Math.max(0, i))
    if (index !== i) {
      index = i
      const date = week ? day(i - 6).join(' 月 ') + ' 日' : pad(i) + ':00 – ' + pad(i + 1) + ':00'
      tip.style.left = Math.max(0, Math.min(w - 184, x(i) + (i < n / 2 ? 21 : -205))) + 'px'
      tip.innerHTML = `<strong>${date}</strong><div class="row sb">输入 <b>${fmt(a[i])}</b></div><div class="row sb">输出 <b>${fmt(b[i])}</b></div>`
      chart.setAttribute('aria-valuenow', String(i + 1))
      chart.setAttribute('aria-valuetext', `${date}，输入 ${fmt(a[i])}，输出 ${fmt(b[i])}`)
      cursor.setAttribute('transform', `translate(${x(i)} 0)`)
      for (let j = 0; j < 2; j++) {
        circles[j].setAttribute(
          'cx',
          chartType === 'bars' ? (j ? 1 : -1) * (Math.min(23, step * 0.3) / 2 + 1.7) : 0,
        )
        circles[j].setAttribute('cy', y((j ? b : a)[i]))
      }
    }
    tip.hidden = !visible
    cursor.setAttribute('opacity', visible ? '1' : '0')
  }
  chart.onpointerdown = chart.onpointermove = (e) => {
    const r = chart.getBoundingClientRect()
    show(Math.floor((((e.clientX - r.left) * w) / r.width - left) / step))
  }
  chart.onfocus = () => show(index)
  chart.onpointerleave = chart.onblur = () => show(index, false)
  chart.onkeydown = (e) => {
    const move = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowDown: index - 1,
      ArrowUp: index + 1,
      Home: 0,
      End: n - 1,
    }
    if (!Object.hasOwn(move, e.key)) return
    e.preventDefault()
    show(move[e.key])
  }
  show(n - 1, false)
}
