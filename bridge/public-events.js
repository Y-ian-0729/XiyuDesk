// The loopback API exposes a projection, never the provider's full session.event payload.
const REDACTED = '[已隐藏]'
const TRUNCATED = '…[已截断]'
const LIMIT = 64 * 1024
const endReasons = new Set([
  'completed',
  'aborted',
  'blocked',
  'error',
  'max-tokens',
  'interrupted',
  'forked',
])
const natural = (n) => Number.isSafeInteger(n) && n >= 0
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const sensitive =
  /password|passwd|passphrase|token|apikey|authorization|authkey|credential|privatekey|cookie|secret|accesskey|^auth$|^pwd$/i

// A new visibility flag or a non-public text block must not become public
// just because the same conversation was read through the log adapter.
export const hidden = (item) =>
  item?.private === true ||
  item?.hidden === true ||
  ['private', 'reasoning', 'system', 'developer'].includes(item?.role) ||
  (item?.visibility !== undefined && item.visibility !== 'public')

export function visible(event) {
  const { data } = event
  if (hidden(event) || hidden(data) || hidden(data?.message) || hidden(data?.source)) return false
  const blocks = data?.message?.content ?? data?.content
  return !Array.isArray(blocks) || !blocks.some(hidden)
}

function redactor(secrets) {
  const literals = [...new Set(secrets.filter((v) => typeof v === 'string' && v.length))].sort(
    (a, b) => b.length - a.length,
  )
  return (value, limit) => {
    // Redact before truncating so the start of a secret cannot survive the boundary.
    for (const secret of literals) value = value.replaceAll(secret, REDACTED)
    return value.length > limit ? value.slice(0, limit) + TRUNCATED : value
  }
}

function visibleBlocks(blocks, clean) {
  if (!Array.isArray(blocks)) return []
  let remaining = 8000
  const out = []
  for (const block of blocks) {
    if (block?.type !== 'text' || typeof block.text !== 'string' || !block.text) continue
    const text = clean(block.text, remaining)
    out.push({ type: 'text', text })
    remaining -= text.length
    if (remaining <= 0 || out.length >= 128) break
  }
  return out
}

// DSH supplies JSON text for tool arguments. Never fall back to echoing invalid JSON.
function toolArguments(value, clean) {
  let remaining = 256
  function walk(item, depth) {
    if (--remaining < 0 || depth > 8) throw new RangeError()
    if (typeof item === 'string') {
      if (/^\s*[\[{]/.test(item)) return JSON.stringify(walk(JSON.parse(item), depth + 1))
      return clean(item, 2048)
    }
    if (item == null || typeof item === 'boolean' || Number.isFinite(item)) return item
    if (Array.isArray(item)) return item.map((v) => walk(v, depth + 1))
    if (!record(item)) throw new TypeError()
    const out = Object.create(null)
    for (const key of Object.keys(item)) {
      if (--remaining < 0) throw new RangeError()
      out[clean(key, 128)] = sensitive.test(key.replace(/[^a-z0-9]/gi, ''))
        ? REDACTED
        : walk(item[key], depth + 1)
    }
    return out
  }
  try {
    const args = typeof value === 'string' ? JSON.parse(value) : value
    if (!record(args)) return REDACTED
    const result = JSON.stringify(walk(args, 0))
    return Buffer.byteLength(result) <= 16000 ? result : TRUNCATED
  } catch {
    return REDACTED
  }
}

function project(event, clean) {
  const { type, data, surfaceOp, time } = event
  if (!record(data) || surfaceOp === 'stream') return null
  if (['system', 'developer'].includes(data.message?.role)) return null
  const fields = {}
  const result = { type, data: fields }
  if (natural(time)) result.time = time
  if (natural(data.turn)) fields.turn = data.turn
  if (natural(data.step)) fields.step = data.step
  const id = (value) =>
    typeof value === 'string' ? clean(value, 256) : natural(value) ? value : undefined

  switch (type) {
    case 'session/title':
      if (typeof data.title !== 'string' || !data.title.trim()) return null
      fields.title = clean(data.title, 120)
      break
    case 'turn/start':
    case 'step/start':
    case 'step/end':
    case 'assistant/attempt':
      break
    case 'turn/end':
      fields.reason = { kind: endReasons.has(data.reason?.kind) ? data.reason.kind : 'unknown' }
      break
    case 'user/message':
      if (surfaceOp !== 'append' || data.source?.kind !== 'user') return null
      fields.content = visibleBlocks(data.content, clean)
      if (!fields.content.length) return null
      fields.source = { kind: 'user' }
      result.surfaceOp = 'append'
      break
    case 'assistant/message': {
      if (surfaceOp !== 'append' || !record(data.message)) return null
      fields.message = { content: visibleBlocks(data.message.content, clean) }
      const usage = data.usage
      if (natural(usage?.inputTokens) && natural(usage.outputTokens)) {
        fields.usage = { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }
      }
      if (!fields.message.content.length && !fields.usage) return null
      result.surfaceOp = 'append'
      break
    }
    // Audit markers only. A persisted row can never carry an actionable approval ID.
    case 'approval/asked':
      if (typeof data.toolName !== 'string' || !data.toolName) return null
      fields.toolName = clean(data.toolName, 100)
      break
    case 'approval/decided':
      fields.outcome = ['allowed-once', 'rejected', 'unavailable', 'cancelled'].includes(data.outcome)
        ? data.outcome
        : 'unknown'
      break
    case 'tool/call':
      if (typeof data.name !== 'string' || !data.name) return null
      fields.name = clean(data.name, 100)
      fields.callId = id(data.callId)
      fields.arguments = toolArguments(data.arguments ?? {}, clean)
      break
    case 'tool/result': {
      if (surfaceOp !== 'append' || !record(data.message)) return null
      const message = data.message
      fields.message = {
        toolCallId: id(message.toolCallId),
        content: visibleBlocks(message.content, clean),
        isError: message.isError === true,
      }
      result.surfaceOp = 'append'
      break
    }
    default:
      return null
  }
  return result
}

export function publicEvent(event, secrets = []) {
  try {
    if (!visible(event)) return null
    const safe = project(event, redactor(secrets))
    return safe && Buffer.byteLength(JSON.stringify(safe)) <= LIMIT ? safe : null
  } catch {
    return null
  }
}
