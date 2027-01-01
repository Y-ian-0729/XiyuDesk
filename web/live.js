import * as activity from './modules.js'
activity.registerCalls?.('sessions')
import * as sessions from './sessions.js'

const nonce = document.querySelector('meta[name="xiyu-live"]')?.content
export const live = nonce ? sessions.emptyLibrary() : null
const modelName = (model) => (model === 'deepseek-v4-pro' ? 'DeepSeek V4 Pro' : 'DeepSeek Flash')
export const setup = `<div class="live-form"><label>项目名称<input id="live-name" maxlength="40" placeholder="例如，下一季度的发布计划" autocomplete="off"></label><label>对话模型<select id="live-model"><option value="deepseek-flash">DeepSeek Flash</option><option value="deepseek-v4-pro">DeepSeek V4 Pro</option></select></label><p>每个项目使用独立的 DSH 会话。手动发送时会将消息交给 DeepSeek 官方 API，可能产生费用。终端与文件工具已关闭。</p><p>空闲 30 分钟后会话结束。刷新或关闭页面将清除本页记录。</p></div>`
// Current hosts retain one projected list. The same market component can
// run against an older host that only supplies the batch projector.
function createTimeline() {
  const projection = sessions.eventProjection?.(true, 5000)
  const legacy = projection ? null : []
  return {
    length: 0,
    ended: false,
    reason: undefined,
    push(...items) {
      for (const item of items) {
        if (projection) projection.push(item)
        else legacy.push(item)
        this.length++
        this.ended = item.type === 'turn/end'
        if (this.ended) this.reason = item.data?.reason?.kind
      }
    },
    read() {
      return projection ? projection.finish() : sessions.projectEvents(legacy, true)
    },
  }
}

export function createProject(name, model, color) {
  const p = {
    id: crypto.randomUUID(),
    name,
    model,
    ico: 'chat',
    c: color,
    live: true,
    recorded: true,
    title: '实时对话',
    status: '待发送',
    state: 0,
    max: 0,
    done: 0,
    seq: 0,
    usage: null,
    nodes: [],
    timeline: createTimeline(),
    draft: '',
    log: [],
    focus: -1,
    view: 'detail',
    category: 0,
    open: new Set(),
    threadTop: null,
    term: '',
    searching: false,
    jump: null,
    busy: false,
    closed: false,
    reason: '',
  }
  live.projects.push(p)
  live.content.push({ summary: '发送第一条消息后，这里将显示最新回复。', files: [] })
  live.sessions.push([])
}

export function liveComposer(p, compact, icon) {
  const hint = p.closed ? p.reason : p.busy ? '等待回复时可继续起草…' : '输入要求或继续追问…'
  const step = p.focus < 0 ? '' : p.nodes[p.focus][0]
  const controls = p.closed
    ? '<button class="btn cta" data-act="newLive">新建实时项目</button>'
    : `<button class="textbtn live-stop" data-act="stopLive">${p.busy ? '停止并结束会话' : '结束会话'}</button>`
  return `<section class="entry live-entry">
    ${compact ? '' : '<div class="row ref">' + icon('chat', 16) + (step ? '针对' + step + '补充要求' : '实时对话 · ' + (p.closed ? '已结束' : '上下文独立')) + '</div>'}
    <textarea rows="2" maxlength="3800" id="draft" aria-label="实时消息" ${p.closed ? 'disabled' : ''} placeholder="${hint}"></textarea>
    <div class="row"><span class="row small">${icon('model', 18)}${modelName(p.model)}</span>
    <span class="row small muted">${icon('shield', 17)}仅对话</span>
    ${step && compact ? '<button class="chip" data-act="backResult">' + step + icon('x', 14) + '</button>' : ''}
    <i class="grow"></i><span class="small muted">${p.closed ? '' : p.busy ? p.status : '按 API 用量计费'}</span>
    ${controls}<button class="btn cta" id="send" title="Ctrl + Enter" data-act="send" ${p.closed ? 'hidden' : ''}>发送 ${icon('send', 18)}</button></div></section>`
}

function post(action, body, keepalive = false) {
  return fetch('/api/live/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Xiyu-Live': nonce },
    body: JSON.stringify(body),
    keepalive,
    credentials: 'omit',
    redirect: 'error',
  })
}
function release(p) {
  if (p.seq) void post('stop', { id: p.id }, true).catch(() => {})
}
if (live)
  addEventListener('pagehide', () => {
    for (const p of live.projects) if (!p.closed) release(p)
  })

const issues = {
  DSH_PROFILE: '未通过 DSH 隔离配置检查，请确认桌面版安装位置和版本。',
  DSH_START: '无法启动 DSH，请检查桌面版安装目录。',
  DSH_TIMEOUT: 'DSH 响应超时，会话已结束。',
  DSH_LIMIT: '本次回复超出显示限制，会话已结束。',
  DSH_CLOSED: '会话已停止。',
  EXPIRED: '空闲超过 30 分钟，会话已结束。',
  CONFLICT: '会话状态已改变，请新建项目。',
  CAPACITY: '最多同时开启 4 个会话，请先结束闲置会话。',
  FAILED: '未能完成请求，请检查 API 密钥、额度和网络连接。',
}
function close(p, reason) {
  clearTimeout(p.timer)
  p.closed = true
  p.busy = false
  p.reason = reason
  p.state = 0
  p.status = '已结束'
}

function update(p, changed) {
  const i = live.projects.indexOf(p)
  const { events, summary, nodes, rounds, max, done, state, status, usage } = p.timeline.read()
  Object.assign(p, { nodes, rounds, max, done, usage })
  if (p.busy) {
    nodes.at(-1)[2] = 1
    nodes.at(-1)[3] = p.status
    p.state = 1
  } else if (!p.closed) Object.assign(p, { state, status })
  // Temporary notices must never be appended to the shared transcript.
  live.sessions[i] = p.reason
    ? events.concat([
        ['', 'info', nodes.length - 1, p.reason, '会话状态', '本页保留已收到的消息。'],
      ])
    : events
  live.content[i].summary =
    summary || p.reason || (p.busy ? '正在等待模型回复…' : '本轮没有可展示的助手文本。')
  changed(p)
}
export function endProject(p, changed, reason = '会话已结束，可新建项目开始对话。') {
  if (p.closed) return
  release(p)
  if (p.busy && !p.timeline.ended) {
    p.timeline.push({ type: 'turn/end', time: Date.now(), data: { reason: { kind: 'aborted' } } })
  }
  close(p, reason)
  if (p.timeline.length) update(p, changed)
  else changed(p)
}

async function* frames(res) {
  if (!res.ok) throw (await res.json()).code
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      const parts = buffer.split('\n')
      buffer = parts.pop()
      for (const part of parts) if (part) yield JSON.parse(part)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

// Render the local prompt immediately. Skip the SDK echoes so each round appears once.
export async function sendLive(p, changed, notify) {
  if (p.busy || p.closed || !p.draft.trim()) return
  if (!p.seq && live.projects.filter((x) => !x.closed && x.seq).length >= 4)
    return notify(issues.CAPACITY)
  if (p.timeline.length > 4000) return endProject(p, changed, '达到本页会话长度限制，请新建项目。')
  const text = (p.focus < 0 ? '' : '关于' + p.nodes[p.focus][0] + '，') + p.draft.trim()
  clearTimeout(p.timer)
  Object.assign(p, {
    draft: '',
    busy: true,
    reason: '',
    status: '连接中',
    focus: -1,
    category: 0,
    threadTop: null,
    searching: false,
    term: '',
  })
  const time = Date.now()
  p.timeline.push(
    { type: 'turn/start', time, data: {} },
    {
      type: 'user/message',
      surfaceOp: 'append',
      time,
      data: { source: { kind: 'user' }, content: [{ type: 'text', text }] },
    },
  )
  update(p, changed)
  try {
    const response = await post('turn', { id: p.id, model: p.model, seq: ++p.seq, text })
    for await (const frame of frames(response)) {
      if (p.closed) return
      if (frame.type === 'error') throw frame.code
      if (frame.type === 'done') {
        const reason = p.timeline.reason
        p.busy = false
        if (reason === 'error') {
          p.reason = issues.FAILED
          notify(p.reason)
        }
        p.timer = setTimeout(
          () => endProject(p, changed, issues.EXPIRED),
          Math.max(0, frame.expires - Date.now()),
        )
        update(p, changed)
        return
      }
      if (frame.type === 'status') {
        p.status = frame.status === 'running' ? '执行中' : '连接中'
      }
      if (frame.type === 'event') {
        if (['turn/start', 'user/message', 'session/title'].includes(frame.event.type)) continue
        p.timeline.push(frame.event)
      }
      update(p, changed)
    }
    throw 'DSH_DISCONNECTED'
  } catch (code) {
    if (p.closed) return
    const reason =
      typeof code === 'string' && Object.hasOwn(issues, code)
        ? issues[code]
        : '无法继续连接 DSH，会话已结束。'
    if (!p.timeline.ended)
      p.timeline.push({ type: 'turn/end', time: Date.now(), data: { reason: { kind: 'error' } } })
    if (code === 'CAPACITY') {
      p.timeline = createTimeline()
      Object.assign(p, {
        seq: 0,
        busy: false,
        reason: '',
        draft: text,
        state: 0,
        status: '待发送',
        nodes: [],
        rounds: [],
        max: 0,
      })
      const i = live.projects.indexOf(p)
      live.sessions[i] = []
      live.content[i].summary = '发送第一条消息后，这里将显示最新回复。'
      changed(p)
      return notify(reason)
    }
    release(p)
    close(p, reason)
    notify(reason)
    update(p, changed)
  }
}

export function liveGraph(...args) {
  return activity.measuring
    ? activity.measure('sessions', liveGraphNow, args)
    : liveGraphNow(...args)
}
function liveGraphNow(p, icon, esc, fmt, colors) {
  const cards = p.nodes.map(([label, , state, status], i) => {
    const { prompt, tokens } = p.rounds[i]
    const text = prompt.replace(/^关于第 \d+ 轮，/, '') || prompt
    const mark = icon(state === 2 ? 'check' : state === 1 ? 'wave' : 'alert', 16)
    return `<button type="button" class="node live-node" style="--n:${colors[state] ?? '#91a8c7'}" data-node="${i}" aria-pressed="${p.focus === i}">
      <span class="row sb"><strong>${label}</strong><small class="row">${mark}${esc(status)}</small></span>
      <span class="live-prompt">${esc(text)}</span>
      <span class="row small muted">${icon('model', 16)}${tokens == null ? '用量未报告' : fmt(tokens) + ' Token'}<i class="grow"></i>${icon('next', 15)}</span>
    </button>`
  })
  return (
    '<div class="live-chain">' +
    cards.join('<span aria-hidden="true" class="live-link">' + icon('next', 19) + '</span>') +
    '</div>'
  )
}
