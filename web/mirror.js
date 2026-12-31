import { emptyLibrary } from './library.js'
import { canSync, sessionKey } from './desktop.js'
import { liveDashboard } from './live-dashboard.js'

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
export const mirror = canSync ? emptyLibrary() : null
const state = { enabled: false, issue: '', label: '准备同步', remaining: 0, skipped: 0, updated: 0 }
export const following = () => state.enabled
let token,
  epoch = 0,
  timer,
  active,
  immediate = false,
  stamp = '',
  selected,
  refresh,
  colors

function fresh(c) {
  return {
    synced: true,
    recorded: true,
    ico: 'chat',
    c,
    log: [],
    draft: '',
    category: 0,
    view: 'detail',
    focus: -1,
    threadTop: null,
    jump: null,
    open: new Set(),
    term: '',
    searching: false,
    nodes: [],
    rounds: [],
    rows: [],
    summary: '',
    detailVersion: null,
  }
}
async function post(action, params, key, signal) {
  const response = await fetch('/api/sessions/' + action, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    keepalive: action === 'end',
    signal,
    headers: { 'Content-Type': 'application/json', 'X-Xiyu-Sessions': key },
    body: JSON.stringify(params),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.code)
  return result
}

function update({ items, detail, skipped, remaining }) {
  const next = JSON.stringify([items, skipped, remaining])
  const reconnect = !!state.issue
  const changed = next !== stamp || reconnect || !state.updated
  const current = selected()
  stamp = next
  Object.assign(state, {
    skipped,
    remaining,
    issue: '',
    updated: Date.now(),
    label: remaining ? '同步中' : '已同步',
  })
  if (!changed && !detail) return
  const old = new Map(mirror.projects.map((p) => [p.id, p]))
  const projects = items.map((item, i) => {
    const p = old.get(item.id) ?? fresh(colors[i % colors.length])
    Object.assign(p, item)
    const model = item.model || 'DSH'
    p.title = (item.pinned ? '已置顶 · ' : '') + model + ' · ' + dateFormat.format(item.modified)
    if (detail?.id === p.id && detail.version === item.version) {
      const focused = p.rounds[p.focus]?.number
      p.rows = detail.events
      p.summary = detail.summary
      p.nodes = detail.nodes
      p.rounds = detail.rounds
      p.focus = focused ? p.rounds.findIndex((r) => r.number === focused) : -1
      p.detailVersion = item.version
      if (p.busy && p.nodes.length) {
        p.nodes.at(-1)[2] = 1
        p.nodes.at(-1)[3] = '未结束'
      }
    } else if (current !== p) {
      // Keep drafts and filters, release message bodies for unselected sessions.
      p.detailVersion = null
      p.focus = -1
      p.rows = []
      p.summary = ''
      p.nodes = []
      p.rounds = []
    }
    return p
  })
  mirror.projects.splice(0, mirror.projects.length, ...projects)
  mirror.sessions.splice(0, mirror.sessions.length, ...projects.map((p) => p.rows))
  mirror.content.splice(
    0,
    mirror.content.length,
    ...projects.map((p) => ({ summary: p.summary, files: [] })),
  )
  refresh(current, reconnect || (detail?.id === current?.id && !!detail))
}

async function poll() {
  if (!state.enabled || active) return
  const run = epoch,
    controller = new AbortController()
  active = controller
  const timeout = setTimeout(() => controller.abort(), 30000)
  try {
    const p = selected()
    const key = token ?? (await sessionKey())
    if (run !== epoch) return
    token = key
    if (!token) throw new Error('DENIED')
    const result = await post(
      'sync',
      { selected: p?.id ?? null, version: p?.detailVersion ?? null },
      token,
      controller.signal,
    )
    if (run === epoch) update(result)
  } catch (err) {
    if (run !== epoch) return
    if (err.message === 'BUSY') {
      immediate = true
      return
    }
    if (err.message === 'DENIED') token = null
    const issue =
      err.message === 'MISSING'
        ? '未找到 DSH 会话目录。请先在 DSH 中创建会话，或检查 DSH_HOME。'
        : '暂时无法读取 DSH 会话。请检查目录与权限，工作台会自动重试。'
    if (state.issue !== issue) {
      Object.assign(state, { issue, label: '等待重连' })
      refresh(selected(), true)
    }
  } finally {
    clearTimeout(timeout)
    if (run === epoch) {
      active = null
      const delay = immediate ? 40 : state.issue ? 4000 : state.remaining ? 180 : 1500
      immediate = false
      timer = setTimeout(poll, delay)
    }
  }
}
export function syncNow() {
  if (!state.enabled) return
  if (active) {
    immediate = true
    return
  }
  clearTimeout(timer)
  void poll()
}
export function connectSessions(palette, getSelected, changed) {
  if (state.enabled) return
  selected = getSelected
  refresh = changed
  colors = palette
  state.enabled = true
  syncNow()
}
export function disconnectSessions() {
  if (!state.enabled) return
  epoch++
  clearTimeout(timer)
  active?.abort()
  active = null
  if (token) void post('end', { selected: null, version: null }, token).catch(() => {})
  token = null
  stamp = ''
  immediate = false
  Object.assign(state, {
    enabled: false,
    updated: 0,
    label: '准备同步',
    issue: '',
    skipped: 0,
    remaining: 0,
  })
  mirror.projects.length = mirror.content.length = mirror.sessions.length = 0
}
if (mirror) addEventListener('pagehide', disconnectSessions)

export function syncStatus() {
  const pending = state.remaining ? ' · 剩余 ' + state.remaining + ' 份' : ''
  return state.label + pending + (state.skipped ? ' · 跳过 ' + state.skipped + ' 份' : '')
}
export function mirrorDashboard(esc, fmt, icon) {
  const label = syncStatus()
  const header = `<div class="hdr sb"><div class="heading"><h1>DSH 会话</h1>
    <span class="sync-light ${state.issue ? 'offline' : ''}" role="status">${label}</span></div>
    <div class="row"><button class="chip" data-act="syncNow">${icon('reset', 16)}刷新</button>
    <button class="chip" data-act="stopSync">断开同步</button></div></div>`
  if (mirror.projects.length) {
    return liveDashboard(mirror.projects, esc, fmt, icon, header)
  }
  const title = state.issue
    ? '正在等待 DSH'
    : state.updated
      ? '暂时没有可显示的会话'
      : '正在读取本机会话'
  const note =
    state.issue ||
    (state.updated ? '新的 DSH 会话写入后会自动出现在这里。' : '仅在本机读取对话、执行事件和用量。')
  return (
    header +
    `<section class="surface sync-empty">${icon('thread', 46)}<h2>${title}</h2>
    <p>${note}</p><button class="btn" data-act="syncNow">重新检查</button></section>`
  )
}
export function mirrorComposer(p, compact, icon) {
  const status = state.issue
    ? '等待重连 · 显示上次记录'
    : p.partial
      ? '等待 DSH 完成写入'
      : p.detailVersion
        ? '跟随 DSH 更新'
        : '正在读取记录'
  const step = p.focus >= 0 ? p.nodes[p.focus]?.[0] : ''
  return `<section class="entry sync-entry">
    ${compact ? '' : '<div class="row ref">' + icon('chat', 16) + (step ? '针对' + step + '起草 · 复制后可粘贴到原会话' : '本地草稿 · 复制后可粘贴到原会话') + '</div>'}
    <textarea id="draft" aria-label="本地草稿" placeholder="写下后续问题，复制到 DSH 继续对话…" maxlength="4000" rows="2"></textarea>
    <div class="row"><span class="sync-light ${state.issue ? 'offline' : ''}">${status}</span><span class="muted small">只读同步</span>
    ${compact && step ? '<button class="chip" data-act="backResult">' + step + icon('x', 14) + '</button>' : ''}
    <i class="grow"></i><button class="textbtn" data-act="syncNow">${icon('reset', 16)}刷新</button>
    <button class="textbtn" data-act="stopSync">断开同步</button>
    <button class="btn cta" data-act="send" id="send">复制草稿${icon('copy', 17)}</button></div>
  </section>`
}
