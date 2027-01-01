// DSH session.v4.jsonl. Keep a whitelist of visible events, never forward the raw log.
// Offline exports bypass the host. Keep these checks aligned with bridge/public-events.js.
const hidden = (item) =>
  item?.private === true ||
  item?.hidden === true ||
  ['private', 'reasoning', 'system', 'developer'].includes(item?.role) ||
  (item?.visibility !== undefined && item.visibility !== 'public')
const record = (item) => item !== null && typeof item === 'object' && !Array.isArray(item)
const sensitive =
  /password|passwd|passphrase|token|apikey|authorization|authkey|credential|privatekey|cookie|secret|accesskey|^auth$|^pwd$/i

export function emptyLibrary() {
  return { projects: [], content: [], sessions: [] }
}
function importedArguments(value) {
  const redacted = '[已隐藏]'
  const shorten = (text, limit) => (text.length > limit ? text.slice(0, limit) + '…[已截断]' : text)
  let remaining = 256
  function walk(item, depth) {
    if (--remaining < 0 || depth > 8) throw new RangeError()
    if (typeof item === 'string') {
      if (/^\s*[\[{]/.test(item)) return JSON.stringify(walk(JSON.parse(item), depth + 1))
      return shorten(item, 2048)
    }
    if (item === null || typeof item === 'boolean' || Number.isFinite(item)) return item
    if (Array.isArray(item)) return item.map((child) => walk(child, depth + 1))
    if (!record(item)) throw new TypeError()
    const safe = Object.create(null)
    for (const key of Object.keys(item)) {
      if (--remaining < 0) throw new RangeError()
      safe[shorten(key, 128)] = sensitive.test(key.replace(/[^a-z0-9]/gi, ''))
        ? redacted
        : walk(item[key], depth + 1)
    }
    return safe
  }
  try {
    const args = typeof value === 'string' ? JSON.parse(value) : value
    if (!record(args)) return redacted
    const result = JSON.stringify(walk(args, 0))
    return new TextEncoder().encode(result).length <= 16000 ? result : '…[已截断]'
  } catch {
    return redacted
  }
}

const messageText = (blocks) =>
  Array.isArray(blocks)
    ? blocks
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n')
        .trim()
    : ''
// All session clocks have the same 24-hour HH:mm format. Local Date handles
// timezone offsets and daylight saving. Reuse labels within the same minute.
const clockLabels = []
function clock(time) {
  if (!Number.isFinite(time)) return '—'
  const date = new Date(time)
  const h = date.getHours()
  if (!Number.isFinite(h)) return '—'
  const m = date.getMinutes()
  return (clockLabels[h * 60 + m] ??= (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m)
}
const endLabels = {
  completed: '已完成',
  aborted: '已中止',
  blocked: '受阻',
  error: '执行失败',
  'max-tokens': '达到上限',
  interrupted: '已中断',
  forked: '已分支',
}

export function parseSession(text) {
  const lines = text
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
  if (lines.length > 20000) throw new Error('单次导入最多 20,000 行。')
  function read(line, index) {
    try {
      return JSON.parse(line)
    } catch {
      throw new Error('第 ' + index + ' 行不是有效的 JSON。')
    }
  }
  const header = read(lines.shift(), 1)
  if (header?.type !== 'session')
    throw new Error('缺少 DSH 会话头。请选择 /export 导出的原始记录。')
  if (hidden(header)) throw new Error('该会话标记为非公开，无法导入。')
  function* records() {
    for (const [index, line] of lines.entries()) {
      if (!line.trim()) continue
      const event = read(line, index + 2)
      const data = event?.data
      if (!record(data) || event.surfaceOp === 'stream') continue
      if ([event, data, data.message, data.source].some(hidden)) continue
      if ([data.content, data.message?.content].some((b) => Array.isArray(b) && b.some(hidden)))
        continue
      if (event.type === 'tool/call') data.arguments = importedArguments(data.arguments ?? {})
      yield event
    }
  }
  return projectEvents(records())
}

export function projectEvents(records, live = false, limit = 5000) {
  const projection = eventProjection(live, limit)
  for (const row of records) projection.push(row)
  return projection.finish()
}

// The disk reader feeds one validated event at a time. A catalog scan needs
// just the counters and a title, never a second complete in-memory transcript.
export function eventProjection(live, limit, detail = true) {
  const events = [],
    turns = [],
    tools = new Map()
  let title = '',
    turn = null,
    usage = null,
    answer = '',
    calls = 0,
    visible = 0,
    total = 0,
    count = 0,
    base = 0,
    done = 0,
    firstPrompt = ''
  function start() {
    turn = { number: ++total, state: 'unknown', prompt: '', tools: 0, last: '' }
    if (detail) {
      if (turns.length === 4) turns.shift()
      turns.push(turn)
    }
  }
  function add(time, kind, body, hint = '', output = '') {
    if (!turn) start()
    if (++count > limit)
      throw new Error(
        '单次最多显示 ' + limit.toLocaleString('zh-CN') + ' 条消息。请导入较短的会话。',
      )
    if (detail) events.push([clock(time), kind, turn.number - 1 - base, body, hint, output])
  }
  function push(event) {
    if (!event || typeof event.type !== 'string') return
    const { type, time, surfaceOp } = event,
      data = event.data ?? {}
    switch (type) {
      case 'session/title':
        if (typeof data.title === 'string') title = data.title.trim().slice(0, 120)
        break
      case 'turn/start':
        start()
        add(time, 'plan', '开始第 ' + turn.number + ' 轮', '', '收到新一轮任务。')
        break
      case 'step/start':
        add(
          time,
          'plan',
          '开始模型步骤',
          '执行记录',
          live ? '模型正在处理这轮请求。' : '模型调用与工具执行已开始。',
        )
        break
      case 'step/end':
        add(time, 'ok', '模型步骤结束', '执行记录', '已收到步骤结束事件。')
        break
      case 'assistant/attempt':
        add(time, 'info', '模型调用未生成消息', '执行记录', '本次尝试没有产生可见回复。')
        break
      case 'user/message': {
        if (surfaceOp !== 'append' || data.source?.kind !== 'user') break
        const body = messageText(data.content)
        if (!body) break
        if (!turn || turn.state !== 'unknown') start()
        if (!firstPrompt) firstPrompt = body.slice(0, 48)
        if (detail && !turn.prompt) turn.prompt = body
        add(time, 'me', body)
        visible++
        break
      }
      case 'assistant/message': {
        if (surfaceOp !== 'append') break
        const body = messageText(data.message?.content)
        if (body) {
          add(time, 'ai', body)
          if (detail) answer = turn.last = body
          visible++
        }
        const u = data.usage
        if (u && [u.inputTokens, u.outputTokens].every((t) => Number.isSafeInteger(t) && t >= 0)) {
          usage ??= { input: 0, output: 0 }
          if (turn) turn.tokens = (turn.tokens ?? 0) + u.inputTokens + u.outputTokens
          usage.input += u.inputTokens
          usage.output += u.outputTokens
        }
        break
      }
      case 'approval/asked':
        if (typeof data.toolName === 'string')
          add(
            time,
            'info',
            '申请使用 ' + data.toolName.slice(0, 100),
            '权限审批',
            'DSH 已发起权限请求。只有仍有效的实时请求可以处理。',
          )
        break
      case 'approval/decided': {
        const outcomes = {
          'allowed-once': '已允许本次操作',
          rejected: '已拒绝',
          unavailable: '未能获取审批',
          cancelled: '已取消',
        }
        const result = Object.hasOwn(outcomes, data.outcome) ? outcomes[data.outcome] : '审批已结束'
        add(time, 'info', result, '审批结果', 'DSH 已记录本次审批结果。')
        break
      }
      case 'tool/call': {
        const name = typeof data.name === 'string' ? data.name.slice(0, 100) : '未命名工具'
        if (detail && data.callId != null) tools.set(String(data.callId), name)
        add(
          time,
          'read',
          '调用 ' + name,
          '工具请求',
          typeof data.arguments === 'string'
            ? data.arguments
            : JSON.stringify(data.arguments ?? {}),
        )
        calls++
        turn.tools++
        visible++
        break
      }
      case 'tool/result': {
        if (surfaceOp !== 'append') break
        const msg = data.message ?? {},
          name = tools.get(String(msg.toolCallId)) ?? '工具'
        add(
          time,
          msg.isError ? 'err' : 'ok',
          name + ' 返回',
          msg.isError ? '执行失败' : '已返回',
          messageText(msg.content) || '没有文本输出。',
        )
        visible++
        break
      }
      case 'turn/end': {
        const reason = data.reason?.kind
        const label = Object.hasOwn(endLabels, reason) ? endLabels[reason] : '状态未知'
        add(
          time,
          reason === 'completed' ? 'end' : 'info',
          '本轮结束',
          label,
          '本轮状态为「' + label + '」。',
        )
        if (turn.state === 'completed') done--
        turn.state = Object.hasOwn(endLabels, reason) ? reason : 'unknown'
        if (turn.state === 'completed') done++
        break
      }
    }
  }
  function finish() {
    if (!visible)
      throw new Error('未找到可显示的用户消息、助手回复或工具调用。当前支持 DSH v4 事件格式。')
    // Use the last four turns for the graph only. The detail view keeps every visible message.
    const offset = total - turns.length
    const nodes = turns.map((t) => [
      '第 ' + t.number + ' 轮',
      t.tools ? 'term' : 'chat',
      t.state === 'completed' ? 2 : t.state === 'unknown' ? 3 : 0,
      endLabels[t.state] ?? '未记录结束',
      [t.prompt, t.last, live && !t.tools ? '' : '工具调用 ' + t.tools + ' 次']
        .filter(Boolean)
        .join('\n'),
    ])
    // Live views call finish after each frame. Renumber only when another
    // turn enters the graph, and never revisit its already retired prefix.
    if (detail && offset > base) {
      for (let i = events.length - 1; i >= 0 && events[i][2] >= 0; i--)
        events[i][2] = Math.max(-1, events[i][2] - (offset - base))
      base = offset
    }
    const last = turn
    const state = last.state === 'completed' ? 2 : last.state === 'unknown' ? 1 : 0
    return {
      title: title || firstPrompt || '未命名会话',
      done,
      max: total,
      state,
      status: endLabels[last.state] ?? '未记录结束',
      calls,
      usage,
      events,
      nodes,
      rounds: turns.map(({ number, prompt, tokens }) => ({ number, prompt, tokens })),
      summary: answer || (live ? '' : '尚未收到可展示的助手回复。'),
    }
  }
  return { push, finish }
}
