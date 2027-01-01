import * as activity from './modules.js'
activity.registerCalls?.('archive', 'sessions')
// The orbital illustration on the empty state is decorative. No example activity
// or estimated costs are included in any of the three session dashboards.
function flowIllustration(icon) {
  const satellite = (x, y, glyph, color) => `
    <g transform="translate(${x} ${y})" color="${color}">
      <circle r="29" fill="#0a1620" stroke="currentColor" stroke-opacity=".5"/>
      <circle r="23" fill="currentColor" opacity=".07"/>
      <g transform="translate(-12 -12)">${icon(glyph, 24, 1.7)}</g>
    </g>`
  return `<svg class="live-illustration" viewBox="0 0 500 410" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="live-light">
        <stop stop-color="#73fff1" stop-opacity=".25"/>
        <stop offset=".56" stop-color="#34bebe" stop-opacity=".1"/>
        <stop offset="1" stop-color="#51cce6" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="live-orbit" x1="0" x2="1" y1="0" y2="1">
        <stop stop-color="#92ffed"/><stop offset=".38" stop-color="#37dbc9"/>
        <stop offset=".68" stop-color="#72bfff"/><stop offset="1" stop-color="#8985ff"/>
      </linearGradient>
    </defs>
    <circle cx="250" cy="205" r="205" fill="url(#live-light)"/>
    <g transform="translate(250 205)" stroke="url(#live-orbit)">
      <circle r="168" stroke-opacity=".22"/>
      <circle r="145" stroke-width="4" pathLength="160" stroke-dasharray=".3 1.7" stroke-opacity=".42"/>
      <circle r="115" stroke-opacity=".28"/>
      <circle r="88" stroke-opacity=".52" stroke-dasharray="1 5"/>
      <ellipse rx="238" ry="67" transform="rotate(-22)" stroke-width="1.8"/>
      <ellipse rx="216" ry="84" transform="rotate(26)" stroke-width="1.4" stroke-opacity=".48"/>
      <circle r="60" stroke-width="2" fill="#081721"/>
      <circle r="54" fill="url(#live-light)" stroke-opacity=".2"/>
      <path d="M0-35Q4-3 35 0Q4 4 0 35Q-4 4-35 0Q-4-3 0-35Z" fill="url(#live-orbit)"/>
      <circle cx="0" cy="-168" r="3" fill="#86ebeb"/>
      <circle cx="0" cy="168" r="3" fill="#89b6ff"/>
    </g>
    ${satellite(61, 310, 'chat', '#67efdf')}
    ${satellite(125, 97, 'model', '#9fbfff')}
    ${satellite(439, 100, 'check', '#6eedd6')}
    ${satellite(375, 313, 'doc', '#9fbfff')}
  </svg>`
}

function welcome(icon, create) {
  const notes = [
    ['send', '手动发送', '发送消息时才会调用 DeepSeek 官方 API，可能产生费用。'],
    ['chat', '独立上下文', '每个项目都有独立的会话，追问时可沿用已有内容。'],
    ['shield', '仅限对话', '已禁用终端和本地文件工具。请在对话中提供所需信息。'],
  ]
  return `<section class="live-welcome">
    <div class="live-intro">
      <div><h2>开始第一个实时项目</h2>
      <p>选择模型，发出第一条消息。<br>在流程图中跟踪进度，在详情中查看对话和结论。</p>
      ${create}</div>
      ${flowIllustration(icon)}
    </div>
    <div class="live-notes">${notes
      .map(
        ([symbol, title, text]) =>
          `<div><h3 class="row">${icon(symbol, 23)}${title}</h3><p>${text}</p></div>`,
      )
      .join('')}
    </div>
  </section>`
}

const total = (p) => (p.usage ? p.usage.input + p.usage.output : 0)

// Bars share a common scale within a row. Missing reports differ from
// explicitly reported zeroes in the numeric labels and accessible text.
function tokenBar(usage, peak) {
  const width = (n) => (peak ? (100 * n) / peak : 0)
  if (!usage) return '<span class="live-bar" aria-hidden="true"></span>'
  return `<span class="live-bar" aria-hidden="true">
    <i style="width:${width(usage.input)}%"></i><i style="width:${width(usage.output)}%"></i>
  </span>`
}

function completion(done, rounds) {
  if (!rounds) return '—'
  const percent = (100 * done) / rounds
  if (done && percent < 1) return '&lt;1%'
  if (done < rounds && percent > 99) return '&gt;99%'
  return Math.round(percent) + '%'
}

// Both tracks start at noon and run clockwise. Every angle and endpoint
// is based on the underlying count rather than the rounded percentage.
function dial(done, rounds, reported, count) {
  const orbit = (r, fraction, color) => `
    <g transform="rotate(-90)">
      <circle r="${r}" stroke="#bbd5df" stroke-opacity=".12" stroke-width="8"/>
      <circle r="${r}" pathLength="1" stroke="${color}" stroke-width="8"
        stroke-dasharray="${fraction} 1"/>
      ${
        fraction
          ? `<g transform="rotate(${360 * fraction}) translate(${r} 0)">
         <circle r="10" fill="${color}" opacity=".18"/>
         <circle r="4" fill="#efffff" stroke="${color}" stroke-width="2"/>
       </g>`
          : ''
      }
    </g>`
  return `<div class="live-ring">
    <svg viewBox="-160 -160 320 320" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id="live-finish" x1="0" y1="0" x2="1" y2="1">
          <stop stop-color="#4cdbc7"/><stop offset=".6" stop-color="#60f4d8"/>
          <stop offset="1" stop-color="#b3ffea"/>
        </linearGradient>
      </defs>
      <g stroke="#b8e6ed">
        <circle r="156" stroke-opacity=".12"/>
        <circle r="145" stroke-width="6" stroke-opacity=".42" pathLength="120" stroke-dasharray=".2 .8"/>
        <circle r="143" stroke-width="10" stroke-opacity=".84" pathLength="120" stroke-dasharray=".28 9.72"/>
        <circle r="94" stroke-opacity=".19" stroke-dasharray="2 5"/>
      </g>
      ${orbit(128, rounds ? done / rounds : 0, 'url(#live-finish)')}
      ${orbit(111, count ? reported / count : 0, '#86b4ff')}
    </svg>
    <b class="number">${completion(done, rounds)}</b>
    <span class="muted">轮次完成率</span>
  </div>`
}

function statistics(projects, fmt, icon, mode) {
  const reported = projects.filter((p) => p.usage)
  const input = reported.reduce((n, p) => n + p.usage.input, 0)
  const output = reported.reduce((n, p) => n + p.usage.output, 0)
  const rounds = projects.reduce((n, p) => n + p.max, 0)
  const done = projects.reduce((n, p) => n + p.done, 0)
  const running = projects.filter((p) => p.busy).length
  const usage = (n) => (reported.length ? fmt(n) : '—')
  const split = (label, n) =>
    `<span><span class="row"><i class="dot"></i>${label}</span><b class="number">${usage(n)}</b></span>`
  const metric = (title, value, max) => `
    <div class="live-metric">
      <span class="row"><i></i>${title}</span>
      <span class="number"><b>${fmt(value)}</b>${max == null ? '' : ` / ${fmt(max)}`}</span>
    </div>`
  const activity =
    mode === 'archive'
      ? metric(
          '工具调用',
          projects.reduce((n, p) => n + p.calls, 0),
        )
      : metric(mode === 'sync' ? '近期未结束' : '运行中项目', running)
  const sum = usage(input + output)
  return `<div class="live-stats">
    <section class="live-usage">
      <h2 class="row">${icon('activity', 22)}Token 用量</h2>
      <div class="big number${sum.length > 12 ? ' long' : ''}">${sum}</div>
      ${tokenBar({ input, output }, input + output)}
      <div class="live-split">${split('输入 Token', input)}${split('输出 Token', output)}</div>
    </section>
    <section class="live-rounds" aria-label="执行概况">
      ${dial(done, rounds, reported.length, projects.length)}
      <div class="live-metrics">
        ${metric('已完成轮次', done, rounds)}
        ${metric(mode === 'live' ? '有用量的项目' : '有用量的会话', reported.length, projects.length)}
        ${activity}
      </div>
    </section>
  </div>`
}

function statusTone(p) {
  if (p.closed) return 'quiet'
  if (p.status === '执行失败') return 'error'
  if (/^待|^受阻$/.test(p.status)) return 'waiting'
  if (p.busy) return 'running'
  return p.state === 2 ? 'done' : 'quiet'
}

// Sort only the presentation. data-proj remains the original index for every
// action, including after DSH inserts a session during an automatic refresh.
export function overviewOrder(projects, order) {
  const rank = (p) =>
    p.status === '待审批'
      ? 0
      : { waiting: 1, error: 2, running: 3, quiet: 4, done: 5 }[statusTone(p)]
  const tokens = (p) => (p.usage ? total(p) : -1)
  const indexes = projects.map((_, index) => index)
  if (order === 'tokens') indexes.sort((a, b) => tokens(projects[b]) - tokens(projects[a]))
  if (order === 'attention') indexes.sort((a, b) => rank(projects[a]) - rank(projects[b]))
  return indexes
}
function projectCard(p, i, { esc, fmt, icon, peak, archive, count }) {
  const model = archive
    ? `${fmt(p.calls)} 次工具调用`
    : p.synced
      ? esc(p.title)
      : p.model === 'deepseek-v4-pro'
        ? 'DeepSeek V4 Pro'
        : 'DeepSeek Flash'
  const name = esc(p.name)
  const detail = p.usage
    ? `输入 ${fmt(p.usage.input)}  ·  输出 ${fmt(p.usage.output)}`
    : '用量未报告'
  const tone = statusTone(p)
  const label = count > 4 && p.synced ? esc(p.model || 'DSH') : model
  const description = `<span class="muted small" title="${model}">${label}</span>`
  return `<button class="live-card${archive ? ' archive-row' : ''}" data-proj="${i}">
    <span class="row sb live-card-head">
      <span class="row small live-state ${tone}"><i class="dot"></i>${esc(p.status)}</span>
      ${count > 4 ? description : ''}
      ${count === 1 ? '' : icon('arrow2', 20)}
    </span>
    <span class="live-title">
      <b title="${name}">${name}</b>
      ${count <= 4 ? description : ''}
    </span>
    <span class="live-card-stat row sb small">
      <span class="muted" title="已完成 ${fmt(p.done)} / ${fmt(p.max)} 轮">${fmt(p.done)} / ${fmt(p.max)} 轮</span>
      <span title="${detail}"><strong class="number">${p.usage ? fmt(total(p)) : '—'}</strong> Token</span>
    </span>
    <span class="live-track" title="${detail}">${tokenBar(p.usage, peak)}</span>
    ${count <= 2 ? `<span class="live-detail muted small">${detail}</span>` : ''}
    ${count === 1 ? `<span class="row live-open">查看会话${icon('arrow2', 19)}</span>` : ''}
  </button>`
}

export function sessionOverview(...args) {
  return activity.measuring
    ? activity.measure(args[4] === 'archive' ? 'archive' : 'sessions', sessionOverviewNow, args)
    : sessionOverviewNow(...args)
}
function sessionOverviewNow(projects, esc, fmt, icon, mode) {
  const count = projects.length
  const peak = Math.max(...projects.map(total))
  const archive = mode === 'archive'
  const pending = mode === 'sync' ? projects.findIndex((p) => p.status === '待审批') : -1
  const label = { archive: '导入会话', sync: '本机会话', live: '全部项目' }[mode]
  const comparison = archive
    ? '工具调用含失败记录，缺失用量显示为 —，不估算费用。'
    : !projects.some((p) => p.usage)
      ? '尚未收到用量记录'
      : peak && count > 1
        ? (mode === 'sync' ? '单个会话最高' : '单个项目最高') + ' ' + fmt(peak) + ' Token'
        : '选择项目查看流程图和详情'
  const cards = projects
    .map((p, i) => projectCard(p, i, { esc, fmt, icon, peak, archive, count }))
    .join('')
  return `${statistics(projects, fmt, icon, mode)}
    <section class="live-projects" data-sessions="${mode}">
      <div class="row sb live-heading">
        <h2 class="row">${label}<span class="number">${count}</span></h2>
        ${
          pending >= 0
            ? `<button class="row live-review" data-proj="${pending}" title="查看 ${esc(projects[pending].name)} 的待审批请求">
          ${icon('bell', 18)}查看待审批会话${icon('arrow', 17)}</button>`
            : ''
        }
        ${
          count > 1
            ? `<div class="session-sort row" role="group" aria-label="会话卡片排序">
          <button data-order="source" title="按来源顺序排列" aria-pressed="true">默认</button>
          <button data-order="attention" title="待审批、待处理和失败的会话优先" aria-pressed="false">待处理优先</button>
          <button data-order="tokens" title="按 Token 总量从高到低，未报告的排在最后" aria-pressed="false">用量 ↓</button>
        </div>`
            : ''
        }
        <span class="muted small">${comparison}</span>
      </div>
      <div class="live-cards${count > 4 ? ' compact' : ''}" style="--columns:${Math.min(count || 1, 4)}">${cards}</div>
    </section>`
}

export function liveDashboard(projects, esc, fmt, icon, syncHeader = '') {
  const create = `<button class="btn cta" data-act="newLive">${icon('plus', 19)}新建实时项目</button>`
  const header = `<div class="hdr sb"><div class="heading"><h1>实时项目</h1>
    <span class="muted">DeepSeek API</span></div>${projects.length ? create : ''}</div>`
  if (!projects.length) return header + welcome(icon, create)
  return (
    (syncHeader || header) + sessionOverview(projects, esc, fmt, icon, syncHeader ? 'sync' : 'live')
  )
}
