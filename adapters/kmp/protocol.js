// Shared, dependency-free validation and DSH Typert invocation metadata.
export const packageId = 'dsh-plugin-xiyu-kmp-link'
export const namespace = 'xiyuCards'
export const maxBytes = 6 * 1024 * 1024
export const pauses = [
  '卡片数据异常或超出限制，已暂停',
  '原卡片存储已移除，已暂停',
  '无法写入卡片，已暂停',
]
export function ensure(ok) {
  if (!ok) throw new Error('汐屿卡片数据无效')
}
export const uuid = (x) =>
  typeof x === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x)
const day = (v) =>
  v === '' ||
  (typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().startsWith(v))
const field = (x, max) => typeof x === 'string' && x.length <= max && !x.includes('\0')
export function exact(obj, names) {
  ensure(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).length === names.length &&
      names.every((k) => Object.hasOwn(obj, k)),
  )
}
export function validateCards(items) {
  ensure(Array.isArray(items) && items.length <= 240)
  const ids = new Set()
  for (const card of items) {
    exact(card, ['id', 'question', 'answer', 'source', 'due', 'last', 'interval'])
    const { id, question, answer, source, due, last, interval } = card
    ensure(
      typeof id === 'string' &&
        id.length <= 160 &&
        /^[^\s\x00-\x1f\x7f]{1,160}$/u.test(id) &&
        !ids.has(id),
    )
    ids.add(id)
    ensure(
      field(question, 512) &&
        question.trim() &&
        field(answer, 32000) &&
        answer.trim() &&
        field(source, 4000),
    )
    ensure(day(due) && day(last) && Number.isInteger(interval) && interval >= 0 && interval <= 90)
  }
  return items
}
export function validatePeer(peer) {
  const fields = ['version', 'scope', 'rev', 'ack', 'cards']
  if (peer?.blocked !== undefined) {
    fields.push('blocked')
    ensure(pauses.includes(peer.blocked))
  }
  exact(peer, fields)
  ensure(
    peer.version === 1 &&
      uuid(peer.scope) &&
      uuid(peer.rev) &&
      (!peer.ack ? peer.ack === '' : uuid(peer.ack)),
  )
  validateCards(peer.cards)
  return peer
}
export function validateDesk(desk) {
  exact(desk, ['version', 'scope', 'base', 'op', 'cards'])
  ensure(desk.version === 1 && uuid(desk.scope) && uuid(desk.base) && uuid(desk.op))
  validateCards(desk.cards)
  return desk
}

// Each call carries one JSON string. Neither side accepts a path from the other.
const textCodec = {
  mode: 'strict',
  typeSymbol: packageId + '#json',
  jsonSchema: { type: 'string', maxLength: maxBytes + 128 },
  create: () => ({
    parse(payload) {
      ensure(typeof payload === 'string' && payload.length <= maxBytes + 128)
      return payload
    },
  }),
}
textCodec.schema = textCodec.create()
export const contract = {
  package: packageId,
  descriptors: ['sync', 'check', 'close', 'restore'].map((method) => ({
    id: packageId + '#' + namespace + '/' + method,
    service: namespace,
    namespace,
    method,
    invocation: { kind: 'direct' },
    parameters: [
      {
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: textCodec,
        strictCodec: textCodec,
      },
    ],
    result: textCodec,
  })),
}
