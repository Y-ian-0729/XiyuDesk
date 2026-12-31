import { ensure, validateCards } from './protocol.js'

// KMP owns its card array. Never set keys for settings, chats or translations.
const cardKey = (workspace) => 'kmp-study:v1:cards:' + workspace
const reviewKey = (workspace) => 'xiyu-kmp:v1:reviews:' + workspace
export function snapshot(storage, workspace) {
  return {
    workspace,
    raw: storage.getItem(cardKey(workspace)),
    meta: storage.getItem(reviewKey(workspace)),
  }
}
export function unchanged(storage, previous) {
  const actual = snapshot(storage, previous.workspace)
  return previous.raw === actual.raw && previous.meta === actual.meta
}
export function decode({ raw, meta }) {
  const list = raw === null ? [] : JSON.parse(raw)
  const reviews = meta === null ? [] : JSON.parse(meta)
  ensure(
    Array.isArray(reviews) && Array.isArray(list) && list.length <= 240 && reviews.length <= 240,
  )
  const schedule = new Map(
    reviews.map(({ id, due, last, interval }) => [id, { due, last, interval }]),
  )
  ensure(reviews.length === schedule.size)
  return validateCards(
    list.map(({ id, q, a, source }) => ({
      id,
      question: q,
      answer: a,
      source,
      ...(schedule.get(id) ?? { due: '', last: '', interval: 0 }),
    })),
  )
}
export function replaceCards(storage, before, cards) {
  validateCards(cards)
  const { workspace, raw, meta } = before
  const original = new Map((raw === null ? [] : JSON.parse(raw)).map((item) => [item.id, item]))
  // Leave native fields not managed by the connector, including creation time, intact.
  const native = JSON.stringify(
    cards.map(({ id, question: q, answer: a, source }) => ({
      ...(original.get(id) ?? { created: Date.now() }),
      id,
      q,
      a,
      source,
    })),
  )
  const reviews = JSON.stringify(
    cards
      .filter((c) => c.interval || c.due || c.last)
      .map(({ id, due, last, interval }) => ({ id, due, last, interval })),
  )
  const key = reviewKey(workspace)
  const wroteMeta = reviews !== (meta ?? '[]')
  ensure(unchanged(storage, before))
  if (wroteMeta) storage.setItem(key, reviews)
  try {
    if (native !== raw) storage.setItem(cardKey(workspace), native)
  } catch (error) {
    if (wroteMeta) {
      if (meta === null) storage.removeItem(key)
      else storage.setItem(key, meta)
    }
    throw error
  }
  // Real storage events only go to other documents. Refresh KMP in this document too.
  if (native !== raw && typeof StorageEvent === 'function') {
    globalThis.dispatchEvent(
      new StorageEvent('storage', { key: cardKey(workspace), oldValue: raw, newValue: native }),
    )
  }
}
function dateString(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
}
export function gradeCard(card, days, today = new Date()) {
  ensure([1, 3, 7].includes(days))
  const interval =
    days === 1 ? 1 : Math.min(90, Math.max(days, card.interval * (days === 3 ? 2 : 3)))
  const next = new Date(today)
  next.setDate(today.getDate() + interval)
  return { ...card, interval, last: dateString(today), due: dateString(next) }
}
