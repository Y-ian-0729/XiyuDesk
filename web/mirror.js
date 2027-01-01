import * as activity from './modules.js'
activity.registerCalls?.('sessions')
import { publish } from './work-events.js'
import { emptyLibrary } from './sessions.js'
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
const state = {
  enabled: false,
  dual: false,
  issue: '',
  label: '准备同步',
  remaining: 0,
  skipped: 0,
  updated: 0,
}
export const following = () => state.enabled
export const controlling = () => state.enabled && state.dual
const pending = new Map()
let selection = 0,
  channel = null,
  expiry,
  confirmation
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
    draftRevision: 0,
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

// Invalidate old grants even when the user quickly returns to the same session.
export function syncSelectionChanged() {
  if (!state.enabled) return
  selection++
  setChannel(null)
}
function setChannel(value) {
  clearTimeout(expiry)
  const changed = JSON.stringify(value) !== JSON.stringify(channel)
  channel = value
  confirmation?.check()
  if (channel?.online) {
    expiry = setTimeout(() => {
      setChannel({ online: false, code: 'OFFLINE' })
      refresh(selected(), true)
      syncNow()
    }, 10000)
  }
  return changed
}
function bound(p) {
  return (
    controlling() &&
    p &&
    selected() === p &&
    channel?.online &&
    channel.selected === p.id &&
    channel.grant &&
    !channel.code &&
    !state.issue &&
    Date.now() - state.updated < 10000
  )
}
function ready(p) {
  return bound(p) && !pending.has(p)
}
export function controlBadge(p) {
  if (!bound(p)) return
  if (channel.approvals?.length) return { state: 0, status: '待审批' }
  if (channel.pendingInput) return { state: 0, status: '待处理' }
  if (channel.running) return { state: 1, status: '执行中' }
  if (channel.canContinue) return { state: 0, status: '可继续' }
}
export function pendingReviewProjects() {
  if (!controlling() || state.issue || !channel?.online) return []
  return mirror.projects.filter((p) => (controlBadge(p) ?? p).status === '待审批')
}
export function canSubmitSync(p) {
  return !controlling() || (!!ready(p) && supports('prompt'))
}

function supports(kind) {
  return channel?.info?.features?.[kind] === true
}
function update(...args) {
  return activity.measuring ? activity.measure('sessions', updateNow, args) : updateNow(...args)
}
function updateNow({ items, detail, skipped, remaining, control, source, fallback }) {
  const next = JSON.stringify([items, skipped, remaining, source, fallback])
  const reconnect = !!state.issue
  const changed = next !== stamp || reconnect || !state.updated
  const current = selected()
  stamp = next
  Object.assign(state, {
    skipped,
    remaining,
    source,
    fallback,
    issue: '',
    updated: Date.now(),
    label: remaining ? '同步中' : '已同步',
  })
  const controlChanged = setChannel(controlling() ? (control ?? { online: false }) : null)
  if (!changed && !detail) {
    if (controlChanged) refresh(current, true)
    return
  }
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
  refresh(current, controlChanged || reconnect || (detail?.id === current?.id && !!detail))
}

async function poll() {
  if (!state.enabled || active) return
  const run = epoch,
    revision = selection,
    controller = new AbortController()
  active = controller
  const timeout = setTimeout(() => controller.abort(), 30000)
  try {
    const p = selected()
    const key = token ?? (await sessionKey())
    if (run !== epoch || revision !== selection) return
    token = key
    if (!token) throw new Error('DENIED')
    const result = await post(
      'sync',
      {
        selected: p?.id ?? null,
        version: p?.detailVersion ?? null,
        ...(controlling() ? { control: true } : {}),
      },
      token,
      controller.signal,
    )
    if (run === epoch && revision === selection) {
      update(result)
      if (!state.remaining)
        publish(
          'projects',
          mirror.projects.map((p) => ({
            id: p.id,
            title: p.name,
            done: p.state === 2 && !p.busy,
            approval: (controlBadge(p) ?? p).status === '待审批',
          })),
        )
    }
  } catch (err) {
    if (run !== epoch || revision !== selection) return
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
      publish('projects', null)
      Object.assign(state, { issue, label: '等待重连' })
      setChannel(null)
      refresh(selected(), true)
    }
  } finally {
    clearTimeout(timeout)
    if (run === epoch) {
      if (selection !== revision) immediate = true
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
export function connectSessions(palette, getSelected, changed, dual) {
  syncSelectionChanged()
  publish('projects', null)
  state.dual = dual
  selected = getSelected
  refresh = changed
  colors = palette
  state.enabled = true
  refresh(selected(), true)
  syncNow()
}
export function disconnectSessions() {
  if (!state.enabled) return
  syncSelectionChanged()
  publish('projects', null)
  epoch++
  for (const request of pending.values()) request.abort()
  pending.clear()
  clearTimeout(timer)
  active?.abort()
  active = null
  if (token) void post('end', { selected: null, version: null }, token).catch(() => {})
  token = null
  stamp = ''
  immediate = false
  Object.assign(state, {
    enabled: false,
    dual: false,
    updated: 0,
    source: null,
    fallback: null,
    label: '准备同步',
    issue: '',
    skipped: 0,
    remaining: 0,
  })
  mirror.projects.length = mirror.content.length = mirror.sessions.length = 0
}
if (mirror) addEventListener('pagehide', disconnectSessions)

export function syncStatus(...args) {
  return activity.measuring
    ? activity.measure('sessions', syncStatusNow, args)
    : syncStatusNow(...args)
}
function syncStatusNow() {
  const pending = state.remaining ? ' · 剩余 ' + state.remaining + ' 份' : ''
  return state.label + pending + (state.skipped ? ' · 跳过 ' + state.skipped + ' 份' : '')
}

function modeButton(cls) {
  return controlling()
    ? `<button class="${cls}" data-act="readOnlySync">切回只读</button>`
    : `<button class="${cls}" data-act="controlMode">双向交互</button>`
}
function controlStatus(p) {
  if (pending.has(p)) return '正在提交…'
  if (state.issue) return '等待重连'
  if (!channel) return '连接 DSH 中'
  if (channel.code === 'INCOMPATIBLE') return '桥接版本不兼容'
  if (channel.code === 'MISMATCH') return '会话目录不一致'
  if (channel.code === 'DENIED') return 'DSH 未授权'
  if (channel.code === 'UNSUPPORTED') return '当前仅可读取'
  if (!p) return channel.online ? '双向在线' : '交互离线'
  if (channel.code === 'BUSY') return 'DSH 正忙'
  if (channel.code === 'NOT_FOUND') return '请在 DSH 中打开此会话'
  if (!channel.online || channel.code === 'OFFLINE') return '交互离线'
  if (!ready(p)) return '请在 DSH 中打开此会话'
  if (channel.pendingInput && !channel.approvals?.length) return '有请求需在 DSH 中处理'
  if (!supports('prompt') && !channel.running) return '当前无法发送'
  const label = channel.running ? '执行中' : channel.canContinue ? '可继续' : '双向在线'
  return label + (channel.queued ? ' · 排队 ' + Number(channel.queued) : '')
}
export function connectionDialog(modal, esc) {
  const info = channel?.info
  const code = channel?.code || (state.fallback !== 'UNSUPPORTED' && state.fallback)
  const source =
    state.source === 'host' ? 'DSH 会话接口' : state.source === 'disk' ? '本机日志' : '尚未读取'
  const linked = controlling() && channel?.online && info
  const version = linked
    ? 'v' + esc(info.version) + ' · 协议 ' + Number(info.protocol)
    : controlling()
      ? '未连接'
      : '未启用'
  const capabilities = [
    ['prompt', '追问'],
    ['continue', '继续执行'],
    ['resumeQueue', '恢复队列'],
    ['stop', '停止本轮'],
    ['approval', '单次审批'],
    ['catalog', '会话接口'],
  ]
  const note =
    state.issue ||
    (controlling() && failure[code]) ||
    (!controlling()
      ? '只读模式下可以查看记录和复制草稿。开启双向交互后可检查操作权限。'
      : !linked
        ? '正在检查本机桥接。请确认 DSH 已启动并加载汐屿插件。'
        : info.legacy
          ? '旧版桥接依赖本机日志。请运行 install-bridge.cmd 更新，然后重启 DSH。'
          : capabilities.some(([key]) => !supports(key))
            ? '当前 DSH 未提供部分功能。可继续使用其余操作，缺少的功能请在 DSH 中处理。'
            : '操作是否可用还取决于会话状态和 DSH 授权。断线后自动恢复读取，已提交的请求不会自动重发。')
  const updated = state.updated ? dateFormat.format(state.updated) : '等待首次同步'
  const count =
    mirror.projects.length +
    ' 个会话' +
    (state.remaining ? ' · 待读取 ' + state.remaining : '') +
    (state.skipped ? ' · 跳过 ' + state.skipped : '')
  modal(
    '连接检查',
    `<div class="sync-diagnosis">
    <div class="row sb">读取来源<strong>${source}</strong></div>
    <div class="row sb">桥接插件<strong>${version}</strong></div>
    <div class="row sb">最近同步<strong>${updated}</strong></div>
    <div class="row sb">本次读取<strong>${count}</strong></div>
    ${linked ? `<div class="sync-features">${capabilities.map(([key, label]) => `<div>${label}<span class="${supports(key) ? 'ok' : ''}">${supports(key) ? (info.legacy ? '旧版' : '支持') : '不可用'}</span></div>`).join('')}</div>` : ''}
    <p>${esc(note)}</p></div>`,
    '<div class="row sync-actions"><button class="btn" data-act="refreshConnection">重新检查</button><i class="grow"></i><button class="btn cta" data-act="close">完成</button></div>',
  )
}
export function mirrorDashboard(esc, fmt, icon) {
  const offline = controlling() && channel && !channel.online
  const pendingCount = controlling()
    ? mirror.projects.filter((p) => p.status === '待审批').length
    : 0
  const label =
    syncStatus() +
    (controlling() ? ' · ' + controlStatus() : '') +
    (pendingCount ? ' · ' + pendingCount + ' 个会话待审批' : '')
  const header = `<div class="hdr sb"><div class="heading"><h1>DSH 会话</h1>
    <span class="sync-light ${state.issue || offline ? 'offline' : ''}" role="status">${label}</span></div>
    <div class="row"><button class="chip" data-act="checkConnection">连接检查</button>${modeButton('chip')}<button class="chip" data-act="syncNow" title="${offline ? bridgeHelp : '刷新'}">${icon('reset', 16)}${offline ? '重试' : '刷新'}</button>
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

function controlComposer(p, compact, icon, step) {
  const online = ready(p)
  const queued = online && (channel.running || channel.queued > 0)
  const approvals = online && supports('approval') && channel.approvals?.length
  const resume = online && !channel.running && !!channel.queueId && supports('resumeQueue')
  const proceed =
    online &&
    !channel.running &&
    (resume || (channel.canContinue ? supports('continue') : !queued && supports('prompt')))
  const retry = !online && !pending.has(p) && !!(state.issue || channel)
  const status = controlStatus(p) + (p.truncated ? ' · 记录已截取' : '')
  const placeholder =
    online && !supports('prompt')
      ? '当前版本不支持追问，可保留草稿或切回只读复制…'
      : retry
        ? channel?.code === 'OFFLINE'
          ? bridgeHelp
          : '可以先写草稿，连接此会话后再发送…'
        : queued
          ? '补充要求，加入原会话的执行队列…'
          : '向原会话发送消息…'
  return `<section class="entry sync-entry sync-control">
    ${compact ? '' : '<div class="row ref">' + icon('chat', 16) + (step ? '针对' + step + '追问' : '向原会话追问') + ' · Ctrl + Enter 发送</div>'}
    <textarea id="draft" aria-label="向 DSH 发送消息" placeholder="${placeholder}" maxlength="4000" rows="2"></textarea>
    <div class="row">
    <button class="sync-light ${retry ? 'offline' : ''}" title="连接检查" data-act="checkConnection">${status}</button>
    ${compact && step ? '<button class="chip" data-act="backResult" title="取消引用">' + step + icon('x', 14) + '</button>' : ''}
    ${approvals ? `<button class="chip sync-review" data-act="reviewApproval">待审批 · ${approvals}</button>` : ''}
    <i class="grow"></i>
    <button class="textbtn" data-act="syncNow" title="${retry ? '重试' : '刷新'}">${icon('reset', 16)}${retry ? '重试' : ''}</button>
    ${modeButton('textbtn')}
    <button class="textbtn" data-act="stopSync">断开同步</button>
    ${online && supports('stop') && channel.running && channel.runId ? '<button class="chip sync-stop" data-act="stopTurn">停止本轮</button>' : ''}
    ${proceed ? '<button class="chip" data-act="continueSync">' + icon('play', 15) + (resume ? '恢复队列' : '继续执行') + '</button>' : ''}
    <button class="btn cta" data-act="send" id="send" ${online && supports('prompt') ? '' : 'disabled'}>${queued ? '加入队列' : '发送'}${icon('send', 17)}</button>
    </div></section>`
}
export function mirrorComposer(p, compact, icon, esc) {
  const status = state.issue
    ? '等待重连 · 显示上次记录'
    : p.truncated
      ? '长会话 · 记录已截取'
      : p.partial
        ? '等待 DSH 完成写入'
        : p.detailVersion
          ? '跟随 DSH 更新'
          : '正在读取记录'
  const step = esc(p.nodes[p.focus]?.[0] ?? '')
  if (controlling()) return controlComposer(p, compact, icon, step)
  return `<section class="entry sync-entry">
    ${compact ? '' : '<div class="row ref">' + icon('chat', 16) + (step ? '针对' + step + '起草 · 复制后可粘贴到原会话' : '本地草稿 · 复制后可粘贴到原会话') + '</div>'}
    <textarea id="draft" aria-label="本地草稿" placeholder="写下后续问题，复制到 DSH 继续对话…" maxlength="4000" rows="2"></textarea>
    <div class="row"><button data-act="checkConnection" title="连接检查" class="sync-light ${state.issue ? 'offline' : ''}">${status}</button><span class="muted small">只读同步</span>
    ${compact && step ? '<button class="chip" data-act="backResult">' + step + icon('x', 14) + '</button>' : ''}
    <i class="grow"></i>${modeButton('textbtn')}<button class="textbtn" data-act="syncNow">${icon('reset', 16)}刷新</button>
    <button class="textbtn" data-act="stopSync">断开同步</button>
    <button class="btn cta" data-act="send" id="send">复制草稿${icon('copy', 17)}</button></div>
  </section>`
}

const bridgeHelp = '首次使用请运行一次 install-bridge.cmd，然后重启 DSH。'
const failure = {
  INCOMPATIBLE: '当前桥接协议不兼容，已关闭双向操作。请使用同一发行包重新安装插件并重启 DSH。',
  MISMATCH: '工作台与 DSH 的会话目录不一致。请检查 DSH_HOME 和 XIYU_DSH_SESSIONS 设置。',
  OFFLINE: '交互桥接离线，请启动 DSH 后重试，或切回只读。',
  NOT_FOUND: '未连接此会话，请在 DSH 中打开它。',
  UNSUPPORTED: '当前 DSH 不支持此操作，请在 DSH 中处理。',
  BUSY: 'DSH 正忙，请等当前操作完成。',
  DENIED: 'DSH 拒绝了此操作，请检查权限。',
  INVALID: '操作无效，请检查内容和会话状态。',
  STALE: '会话状态已变化，请核对最新消息后再操作。',
}
export function syncDialog(modal) {
  const connected = following()
  modal(
    connected ? '开启双向交互？' : '同步本机 DSH 会话',
    `<div class="sync-options">${connected ? '' : '<p>自动同步已有对话、工具记录与用量。固定到桌面后请留意屏幕隐私。断开或刷新页面会清空本页记录与草稿。</p><h3>只读同步</h3><p>仅在本机查看记录、起草和复制问题，无需安装桥接。</p><h3>双向交互</h3>'}<p>可以向原会话发送消息、继续或停止任务、处理审批。操作会沿用 DSH 的权限，可能修改文件并产生费用。</p><p class="sync-guide">${bridgeHelp}</p></div>`,
    `<div class="row sync-actions">${connected ? '' : '<button class="btn cta" data-act="connectSync">开启只读同步</button>'}<button class="btn ${connected ? 'cta' : ''}" data-act="connectControl">开启双向交互</button><i class="grow"></i><button class="btn" data-act="close">取消</button></div>`,
  )
}

async function submit(p, command, notify) {
  if (!ready(p)) return
  const request = new AbortController()
  const run = epoch,
    revision = selection,
    draftRevision = p.draftRevision
  const grant = channel.grant
  const queued = channel.running || channel.queued > 0
  pending.set(p, request)
  refresh(p, true)
  const current = () =>
    run === epoch && revision === selection && selected() === p && grant === channel?.grant
  const timeout = setTimeout(() => request.abort(), 22000)
  try {
    const result = await post('act', { selected: p.id, grant, command }, token, request.signal)
    if (!current()) return
    if (result.accepted !== true) throw new Error('UNKNOWN')
    if (command.kind === 'prompt' && p.draftRevision === draftRevision) p.draft = ''
    const success = {
      prompt: queued ? '已提交至 DSH 队列' : '已发送至 DSH',
      continue: '已请求 DSH 继续任务',
      resumeQueue: '已请求 DSH 恢复队列',
      stop: '已请求停止本轮，队列保留',
      approval: command.decision === 'allow-once' ? '已允许本次请求' : '已拒绝本次请求',
    }
    notify(success[command.kind])
  } catch (error) {
    if (current())
      notify(failure[error.message] ?? '提交结果未知，请先在 DSH 核实。工作台不会自动重发。')
  } finally {
    clearTimeout(timeout)
    pending.delete(p)
    if (run === epoch) {
      if (current()) syncSelectionChanged()
      if (selected() === p) refresh(p, true)
      syncNow()
    }
  }
}

// Never take an approval id or run id from the DOM. Close over the exact request shown,
// and invalidate its buttons if any relevant part changes while the dialog is open.
export function controlAction(action, p, { modal, esc, dismiss, notify }) {
  if (!ready(p)) {
    syncNow()
    return notify('正在核对会话状态，请稍后再试。')
  }
  const { grant, runId, running, canContinue, approvals } = channel
  if (action === 'send') {
    if (!supports('prompt')) return notify(failure.UNSUPPORTED)
    if (!p.draft.trim()) return
    const step = p.nodes[p.focus]?.[0]
    const text = (step ? '关于' + step + '，' : '') + p.draft.trim()
    return submit(p, { kind: 'prompt', text, requestId: crypto.randomUUID() }, notify)
  }
  const approval = approvals?.[0]
  const session = `<div class="sync-target">${esc(p.name)}</div>`
  let matches, title, body, options
  if (action === 'continueSync' && !running && channel.queueId && supports('resumeQueue')) {
    const { queueId, queued } = channel
    title = '恢复执行队列？'
    body = 'DSH 将按顺序处理排队中的 ' + Number(queued) + ' 条消息。请先核对原会话中的任务和权限。'
    matches = (c) => !c.running && c.queueId === queueId && c.queued === queued
    options = [['confirmQueue', '恢复队列', { kind: 'resumeQueue', queueId }]]
  } else if (action === 'continueSync' && !running) {
    if (channel.queued || !supports(canContinue ? 'continue' : 'prompt'))
      return notify(failure.UNSUPPORTED)
    if (!canContinue) {
      const draft = document.getElementById('draft')
      if (!p.draft.trim()) {
        draft.value = '请继续执行当前任务，沿用之前的要求。'
        draft.dispatchEvent(new Event('input', { bubbles: true }))
      } else notify('已保留你的草稿，编辑后即可发送。')
      draft.focus()
      return
    }
    title = '继续执行任务？'
    body = 'DSH 将从上次暂停的位置继续执行。输入框里的草稿会保留。'
    matches = (c) => !c.running && c.canContinue
    options = [
      ['confirmContinue', '继续执行', { kind: 'continue', requestId: crypto.randomUUID() }],
    ]
  } else if (action === 'stopTurn' && supports('stop') && running && runId) {
    title = '停止本轮执行？'
    body = '仅停止当前一轮，保留队列中的消息。后续排队任务仍可能执行。'
    matches = (c) => c.running && c.runId === runId
    options = [['confirmStopTurn', '停止本轮', { kind: 'stop', runId }]]
  } else if (action === 'reviewApproval' && supports('approval') && approval?.id) {
    title = '审核 DSH 请求'
    body = `<strong>${esc(approval.title)}</strong><pre class="sync-request">${esc(approval.detail)}</pre>只对上面的这一次请求生效。`
    matches = (c) =>
      c.runId === runId && JSON.stringify(c.approvals?.[0]) === JSON.stringify(approval)
    const command = { kind: 'approval', approvalId: approval.id }
    options = [
      ['rejectApproval', '拒绝', { ...command, decision: 'reject' }],
      ['allowOnce', '仅允许本次', { ...command, decision: 'allow-once' }],
    ]
  } else return syncNow()
  modal(
    title,
    session + body,
    `<div class="row sync-actions"><button class="btn" data-act="close">取消</button><i class="grow"></i>${options.map(([id, label], i) => `<button class="btn ${i === options.length - 1 ? 'cta' : ''}" data-act="${id}">${label}</button>`).join('')}</div>`,
  )
  const bar = document.querySelector('#pop .sync-actions')
  function check() {
    if (!bar.isConnected) {
      confirmation = null
      return false
    }
    if (ready(p) && channel.grant === grant && matches(channel)) return true
    confirmation = null
    bar.innerHTML =
      '<span class="sync-expired" role="status">请求已过期，请核对会话最新状态。</span><button class="btn" data-act="close">关闭</button>'
    return false
  }
  confirmation = { check }
  for (const [id, , command] of options) {
    bar.querySelector(`[data-act="${id}"]`).onclick = (event) => {
      event.stopPropagation()
      if (!check()) return
      confirmation = null
      dismiss()
      void submit(p, command, notify)
    }
  }
}
