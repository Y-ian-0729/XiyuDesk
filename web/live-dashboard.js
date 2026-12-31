// A schematic of a single conversation, independent of any sample project or usage data.
function flowIllustration(icon) {
  const node = (x, y, name, color, radius = 31) => {
    const size = radius - 4
    return (
      '<g transform="translate(' +
      x +
      ' ' +
      y +
      ')" color="' +
      color +
      '">' +
      '<rect x="-' +
      radius +
      '" y="-' +
      radius +
      '" width="' +
      2 * radius +
      '" height="' +
      2 * radius +
      '" rx="' +
      radius * 0.62 +
      '" fill="#1b2537" stroke="currentColor" stroke-opacity=".58"/>' +
      '<g transform="translate(-' +
      size / 2 +
      ' -' +
      size / 2 +
      ')">' +
      icon(name, size, 1.65) +
      '</g></g>'
    )
  }
  return (
    '<svg class="live-illustration" viewBox="0 0 480 380" fill="none" aria-hidden="true">' +
    '<defs><linearGradient id="live-link"><stop stop-color="#a4bcff"/>' +
    '<stop offset="1" stop-color="#96dddf"/></linearGradient></defs>' +
    '<g stroke="#9fb8f2" stroke-opacity=".18"><circle cx="236" cy="190" r="125" stroke-dasharray="3 8"/>' +
    '<circle cx="236" cy="190" r="165"/><circle cx="236" cy="190" r="76" fill="#afc0ff" fill-opacity=".06"/></g>' +
    '<path d="M49 190h372 M140 85h30c40 0 26 105 66 105s26 105 66 105h30" ' +
    'stroke="url(#live-link)" stroke-width="2.5" stroke-linecap="round"/>' +
    '<g fill="#a4bcff"><circle cx="128" cy="190" r="5"/><circle cx="199" cy="119" r="4"/></g>' +
    '<g fill="#96dddf"><circle cx="344" cy="190" r="5"/><circle cx="273" cy="261" r="4"/></g>' +
    node(49, 190, 'chat', '#a4bcff') +
    node(140, 85, 'model', '#6eddbd', 26) +
    node(332, 295, 'doc', '#96dddf', 26) +
    node(421, 190, 'check', '#96dddf') +
    node(236, 190, 'spark', '#cad7ff', 51) +
    '</svg>'
  )
}

function welcome(icon, create) {
  const notes = [
    ['send', '手动发送', '只有手动发送消息才会调用 DeepSeek 官方 API，可能产生费用。'],
    ['chat', '独立上下文', '每个项目有独立的对话上下文，后续提问可接着上轮展开。'],
    ['shield', '工具权限', '已禁用终端和本地文件工具。请直接在对话中提供所需信息。'],
  ]
  return (
    '<section class="surface live-welcome"><div class="live-intro"><div>' +
    '<h2>开始第一个实时项目</h2>' +
    '<p>新建项目，选择模型，发出第一条消息。<br>用流程图跟踪进度，在详情中查看对话和结论。</p>' +
    create +
    '</div>' +
    flowIllustration(icon) +
    '</div><div class="live-notes">' +
    notes
      .map(
        ([symbol, title, text]) =>
          '<div><h3 class="row">' + icon(symbol, 22) + title + '</h3><p>' + text + '</p></div>',
      )
      .join('') +
    '</div></section>'
  )
}

// The summary is the split of all reported tokens. Each project below is
// measured on the same scale, relative to the largest reported project.
function tokenBar(usage, peak) {
  const width = (n) => (peak ? (100 * n) / peak : 0)
  if (!usage) return '<span class="live-bar" aria-hidden="true"></span>'
  return `<span class="live-bar" aria-hidden="true">
    <i style="width:${width(usage.input)}%"></i><i style="width:${width(usage.output)}%"></i>
  </span>`
}

function statistics(projects, fmt, synced) {
  const reported = projects.filter((p) => p.usage)
  const input = reported.reduce((n, p) => n + p.usage.input, 0)
  const output = reported.reduce((n, p) => n + p.usage.output, 0)
  const rounds = projects.reduce((n, p) => n + p.max, 0)
  const done = projects.reduce((n, p) => n + p.done, 0)
  const running = projects.filter((p) => p.busy).length
  const percent = rounds ? (100 * done) / rounds : 0
  const percentText = !rounds
    ? '—'
    : done && percent < 1
      ? '&lt;1%'
      : done < rounds && percent > 99
        ? '&gt;99%'
        : Math.round(percent) + '%'
  const usage = (n) => (reported.length ? fmt(n) : '—')
  const coverage = reported.length
    ? `${reported.length} / ${projects.length} ${synced ? '个会话' : '个项目'}有用量记录`
    : '尚未收到用量记录'
  const split = (label, n) =>
    `<span class="row"><i class="dot"></i>${label}<b class="number">${usage(n)}</b></span>`
  const metric = (label, n) => `<div class="row sb">${label}<b class="number">${fmt(n)}</b></div>`
  return `<div class="live-stats${projects.length <= 2 ? ' live-few' : ''}">
    <section class="surface panel live-usage">
      <div class="row sb"><h2>Token 用量</h2><span class="muted small">${coverage}</span></div>
      <div class="big number">${usage(input + output)}</div>
      ${tokenBar({ input, output }, input + output)}
      <div class="live-split row sb">${split('输入', input)}${split('输出', output)}</div>
    </section>
    <section class="surface panel live-rounds">
      <div class="live-ring">
        <svg viewBox="0 0 140 140" aria-hidden="true" fill="none">
          <circle cx="70" cy="70" r="65" stroke="currentColor" stroke-opacity=".32" stroke-width="4" pathLength="120" stroke-dasharray=".32 1.68"/>
          <circle cx="70" cy="70" r="55" stroke="var(--hair)" stroke-width="8"/>
          <circle cx="70" cy="70" r="55" stroke="var(--mint)" stroke-width="8" pathLength="100" stroke-dasharray="${percent} 100" transform="rotate(-90 70 70)"/>
        </svg>
        <b class="number">${percentText}</b>
        <span class="muted small">轮次完成率</span>
      </div>
      <div class="grow"><h2>执行概况</h2>
        ${metric(synced ? '近期未结束' : '运行中项目', running)}
        ${metric('已完成轮次', done)}
        ${metric('总轮次', rounds)}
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

export function liveDashboard(projects, esc, fmt, icon, syncHeader = '') {
  const create =
    '<button class="btn cta" data-act="newLive">' + icon('plus', 19) + '新建实时项目</button>'
  const header =
    '<div class="hdr sb"><div class="heading"><h1>实时项目</h1>' +
    '<span class="muted">DeepSeek API</span></div>' +
    (projects.length ? create : '') +
    '</div>'
  if (!projects.length) return header + welcome(icon, create)

  const total = (p) => (p.usage ? p.usage.input + p.usage.output : 0)
  const peak = Math.max(...projects.map(total))
  const comparison =
    peak && projects.length > 1
      ? (syncHeader ? '单个会话最高' : '单个项目最高') + ' ' + fmt(peak) + ' Token'
      : '选择项目查看流程图和详情'
  const cards = projects
    .map((p, i) => {
      const model = p.synced
        ? esc(p.title)
        : p.model === 'deepseek-v4-pro'
          ? 'DeepSeek V4 Pro'
          : 'DeepSeek Flash'
      const color = /^#[a-f0-9]{6}$/i.test(p.c) ? p.c : 'var(--blue)'
      const name = esc(p.name)
      const detail = p.usage
        ? `输入 ${fmt(p.usage.input)}  ·  输出 ${fmt(p.usage.output)}`
        : '用量未报告'
      return `<button class="surface live-card" data-proj="${i}" style="--p:${color}">
        <span class="row live-title">
          <span class="projIcon">${icon('chat', 22)}</span>
          <span class="grow">
            <b title="${name}">${name}</b>
            <span class="muted small" title="${model}">${model}</span>
          </span>
          <span class="row small live-state ${statusTone(p)}"><i class="dot"></i>${esc(p.status)}</span>
          ${icon('next', 17)}
        </span>
        <span class="live-card-stat row sb small">
          <span class="muted">已完成 ${fmt(p.done)} / ${fmt(p.max)} 轮</span>
          <span title="${detail}"><strong class="number">${p.usage ? fmt(total(p)) : '—'}</strong> Token</span>
        </span>
        <span class="live-track" title="${detail}">${tokenBar(p.usage, peak)}</span>
        ${projects.length <= 2 ? `<span class="muted small">${detail}</span>` : ''}
      </button>`
    })
    .join('')
  return `${syncHeader || header}${statistics(projects, fmt, !!syncHeader)}
    <section class="live-projects">
      <div class="row sb live-heading">
        <h2 class="row">${syncHeader ? '本机会话' : '全部项目'}<span class="number">${projects.length}</span></h2>
        <span class="muted small">${comparison}</span>
      </div>
      <div class="live-cards">${cards}</div>
    </section>`
}
