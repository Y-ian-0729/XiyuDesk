import { sampleTasks } from './examples.js'
// This report is exclusively for the sample workspace. Synced sessions and
// imported transcripts have their own renderers and never use demo estimates.
let cover, plotObserver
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

// The illustrative sphere is vector geometry, independent of the local still.
function sphere() {
  const strands = Array.from({ length: 72 }, (_, i) => {
    const t = (i * Math.PI) / 36
    return `<ellipse cx="125" cy="125" rx="${(83 + 26 * Math.cos(t)).toFixed(1)}" ry="${(57 + 28 * Math.sin(t)).toFixed(1)}"
      transform="rotate(${i * 2.5 + 38} 125 125)" stroke="url(#fiber)" stroke-opacity=".74" fill="none" stroke-width="1.2" />`
  }).join('')
  return `<svg class="sphere" viewBox="0 0 250 250" aria-hidden="true">
    <defs>
    <linearGradient id="fiber" x2=".45" y2="1"><stop stop-color="#b6fff9"/><stop offset=".4" stop-color="#39eac8"/><stop offset="1" stop-color="#829aff"/></linearGradient>
    <radialGradient id="halo"><stop stop-color="#aaffed"/><stop offset=".15" stop-color="#5bf3ee" stop-opacity=".7"/><stop offset=".39" stop-color="#39eac8" stop-opacity=".11"/><stop offset="1" stop-color="#43b0ff" stop-opacity="0"/></radialGradient>
    </defs><circle cx="125" cy="125" r="125" fill="url(#halo)"/>${strands}
    <path d="M125 98Q127 124 159 125Q127 126 125 152Q123 126 91 125Q123 124 125 98" fill="#effffc"/>
  </svg>`
}

function dial(done, max, icon) {
  const progress = max ? done / max : 0
  const pct = Math.round(progress * 100)
  const ticks = Array.from({ length: 121 }, (_, i) => {
    const major = i % 10 === 0
    return `<path d="M200 34v${major ? 12 : 5}" stroke="${i < progress * 121 ? 'var(--accent)' : '#c2deff'}" opacity="${major ? 0.87 : 0.45}"
      stroke-width="${major ? 2 : 1}" transform="rotate(${-132 + 2.2 * i} 200 200)"/>`
  }).join('')
  return `<section class="orbits" aria-label="项目进度">
    <svg class="scale" viewBox="0 0 400 400" fill="none" aria-hidden="true">
      <defs><linearGradient id="arc" x2=".35" y2=".8"><stop stop-color="var(--secondary)"/><stop offset=".52" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent)"/></linearGradient></defs>
      <circle cx="200" cy="200" r="185" stroke="#adc9fb" stroke-opacity=".27" stroke-dasharray="2 6"/>
      <circle cx="200" cy="200" r="176" stroke="#c7e6ff33" pathLength="360" stroke-dasharray="264 96" transform="rotate(138 200 200)"/>
      ${ticks}
      <g stroke-linecap="round" stroke-width="6" transform="rotate(138 200 200)">
        <circle cx="200" cy="200" r="144" stroke="#d0eaff25" pathLength="360" stroke-dasharray="264 96"/>
        <circle cx="200" cy="200" r="144" stroke="url(#arc)" pathLength="360" stroke-dasharray="${264 * progress} 360"/>
      </g>
      <g transform="rotate(${-132 + 264 * progress} 200 200)"><circle cx="200" cy="56" r="13" fill="#78ffe355"/><circle cx="200" cy="56" r="5" fill="#edfffe"/></g>
      <circle cx="200" cy="200" r="130" stroke="#b1f3ff52"/>
      <path d="M17 200H3m7 -6v12M383 200h14m-7 -6v12M200 6v17" stroke="#bcf4ff" stroke-opacity=".8" stroke-width="1.6"/>
    </svg>
    <button type="button" class="showArt" data-act="backdrop" aria-label="查看壁纸" title="查看壁纸">
      ${sphere()}<span class="dialExpand">${icon('expand', 23)}</span>
    </button>
    <div class="completion"><b class="number">${pct}<small>%</small></b><span>已完成 ${done} / ${max} 步</span></div>
  </section>`
}

function nextTask(p, i) {
  if (p.draft) return '继续编辑草稿'
  if (p.rev && i < 2) return i === 0 ? '查看短片预览方案' : '查看素材归档方案'
  return sampleTasks[i]
}

export function sampleOverview(
  main,
  { projects, week, filter, states, colorState, esc, icon, prefs },
) {
  let { chart: chartType, order } = prefs.current()
  const key = week ? 'days' : 'day',
    total = projects.reduce((sum, p) => sum + p[key], 0)
  const amount = week ? 14.76 : 2.36,
    limit = week ? 35 : 5
  const input = total * 0.75,
    output = total - input
  const done = projects.reduce((n, p) => n + p.done, 0)
  const max = projects.reduce((n, p) => n + p.max, 0)
  const segments = states
    .map((s, i) => {
      const count = projects.filter((p) => p.state === i).length
      return `<button class="seg row" data-filter="${i}" aria-pressed="${filter === i}" title="筛选${s}项目" style="--tone:${colorState[i]}">
      <i class="dot"></i>${s}<b class="number">${count}</b></button>`
    })
    .join('')

  function rows() {
    return (
      projects
        .map((p, i) => ({ p, i }))
        .filter(({ p }) => filter === -1 || p.state === filter)
        .sort(({ p: a }, { p: b }) => (order === 'usage' ? b[key] - a[key] : a.state - b.state))
        .map(
          ({
            p,
            i,
          }) => `<button class="barrow" data-proj="${i}" style="--p:${p.c};--tone:${colorState[p.state]}">
        <span class="row tileTop"><span class="projIcon">${icon(p.ico, 22)}</span><b>${esc(p.name)}</b>${icon('arrow2', 19)}</span>
        <span class="tileFocus">${esc(nextTask(p, i))}</span>
        <span class="row tileState"><i class="dot"></i>${states[p.state]}</span>
        <span class="tileUsage row sb"><span><b class="number">${fmt(p[key])}</b> Token</span><span class="number">${pct(p[key] / total)}</span></span>
        <span class="usageTrack"><i style="width:${pct(p[key] / total)}"></i></span>
      </button>`,
        )
        .join('') || '<p class="muted">该状态下没有项目</p>'
    )
  }

  main.innerHTML = `<div id="dash">
    <section class="usage">
      <div class="row sb usageHead">
        <h1 class="row">${icon('pulse', 25)}Token 消耗</h1>
        <div class="row">
          <div class="period" role="group" aria-label="统计范围" title="${dates(week)}">
            <button aria-pressed="${!week}" data-time="0">今日</button>
            <button aria-pressed="${week}" data-time="1">近 7 天</button></div>
          <div class="chartModes row" role="group" aria-label="图表类型">
            <button data-chart="line" title="折线图" aria-label="折线图">${icon('activity', 20)}</button>
            <button data-chart="bars" title="柱状图" aria-label="柱状图">${icon('chart', 20)}</button>
          </div>
        </div>
      </div>
      <div class="topnums row">
        <div class="big number">${fmt(total)}</div>
        <div class="budget" title="${week ? '7 天' : '当日'}预算 ¥ ${limit.toFixed(2)}，剩余 ¥ ${(limit - amount).toFixed(2)}">
          <div class="row">预估费用 <b class="number">¥ ${amount.toFixed(2)}</b></div>
          <div class="row"><span class="budgetMeter"><i style="width:${pct(amount / limit)}"></i></span>预算 ${Math.round((100 * amount) / limit)}%</div>
        </div>
      </div>
      <div class="keys row">
        <span class="key"><i></i>输入 <b>${fmt(input)}</b></span>
        <span class="key"><i></i>输出 <b>${fmt(output)}</b></span>
      </div>
      <div id="plot" role="slider" tabindex="0" aria-label="分时 Token 消耗" aria-valuemin="1"></div>
    </section>
    ${dial(done, max, icon)}
    <section class="distribution">
      <div class="row sb">
        <div class="row"><h2>项目动态</h2>
          <div class="row statusFilters" role="group" aria-label="按项目状态筛选">
            <button data-filter="-1" class="row" aria-pressed="${filter === -1}">全部 <b class="number">${projects.length}</b></button>${segments}
          </div>
        </div>
        <button type="button" id="sortUsage" class="row" title="切换项目排序" aria-pressed="${order === 'usage'}"></button>
      </div>
      <div class="barrows">${rows()}</div>
    </section>
  </div>`
  const sort = main.querySelector('#sortUsage')
  function reportSort() {
    sort.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-linecap="round" stroke-width="1.8" aria-hidden="true"><path d="M3 5h18M3 12h12M3 19h6"/></svg>${order === 'usage' ? '按用量排序' : '按状态排序'}`
    sort.setAttribute('aria-pressed', String(order === 'usage'))
  }
  sort.onclick = () => {
    order = order === 'usage' ? 'state' : 'usage'
    prefs.edit({ order })
    reportSort()
    main.querySelector('.barrows').innerHTML = rows()
  }
  reportSort()
  const art = document.getElementById('mo-art')
  if (art) {
    // Retain a single element when changing periods or resizing the desktop.
    if (!cover) {
      cover = document.createElement('img')
      cover.alt = ''
      cover.draggable = false
      cover.src = art.src
    }
    main.querySelector('.showArt').prepend(cover)
  }
  const plot = main.querySelector('#plot')
  const controls = main.querySelectorAll('[data-chart]')
  function draw() {
    for (const button of controls)
      button.setAttribute('aria-pressed', String(button.dataset.chart === chartType))
    renderPlot(plot, input, output, week, chartType)
  }
  for (const button of controls)
    button.onclick = () => {
      chartType = button.dataset.chart
      prefs.edit({ chart: chartType })
      draw()
    }
  draw()
  plotObserver?.disconnect()
  plotObserver = new ResizeObserver(() => {
    if (!plot.isConnected) return plotObserver.disconnect()
    const current = plot.querySelector('svg')?.viewBox.baseVal
    if (current?.width !== plot.clientWidth || current.height !== plot.clientHeight) draw()
  })
  plotObserver.observe(plot)
}

// Round each bucket while retaining the total displayed above the plot.
function distribute(weights, total) {
  const sum = weights.reduce((a, b) => a + b, 0)
  const values = weights.map((x) => Math.round((x * total) / sum))
  values[values.length - 1] += total - values.reduce((a, b) => a + b, 0)
  return values
}
function renderPlot(chart, input, output, week, chartType) {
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
  if (w < 100 || h < 50) return
  const left = 52,
    right = w - 20,
    step = (right - left) / n
  const x = (i) => left + (i + 0.5) * step,
    y = (v) => base - ((base - 12) * v) / limit
  const color = ['var(--accent)', 'var(--secondary)']
  let grid = ''
  for (let k = 0; k <= 3; k++) {
    const value = (k * limit) / 3
    grid += `<path d="M${left} ${y(value)}H${right}" stroke="#b6c9ed" stroke-opacity="${k ? 0.15 : 0.21}" stroke-dasharray="${k ? '3 5' : 'none'}"/>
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
      <stop stop-color="${c}" stop-opacity=".32"/><stop offset="1" stop-color="${c}" stop-opacity=".008"/></linearGradient></defs>
      <path d="${path}L${end} ${base}H${x(0)}Z" fill="url(#${id})"/>
      <path d="${path}" stroke="${c}" stroke-width="10" opacity=".055" fill="none"/>
      <path d="${path}" stroke="${c}" stroke-width="3" stroke-linecap="round" fill="none"/>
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
