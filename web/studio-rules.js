const fixed = new Set([
  'calendar',
  'tasks',
  'notes',
  'resources',
  'weather',
  'countdown',
  'moyiWrite',
  'moyiMood',
  'moyiReview',
  'kmpCards',
  'kmpReview',
  'kmpAsk',
  'netease',
  'qq',
  'baidu',
])
const slot = (id) => typeof id === 'string' && /^(?:app[0-4]|ext[0-5])$/.test(id)

export function isUtility(id, items) {
  return (
    typeof id === 'string' &&
    (fixed.has(id) || (slot(id) && Array.isArray(items) && items.some((i) => i?.id === id)))
  )
}
// Both the visual editor and local language parser use this closed vocabulary.
// No shell, URL, session, approval or general command dispatch is representable.
export const triggers = new Set([
  'task.add',
  'task.done',
  'focus.start',
  'focus.end',
  'calendar.select',
  'daily',
  'project.done',
  'project.approval',
  'download.new',
  'music.end',
  'diary.saved',
  'card.saved',
])
const limits = new Map([
  ['notify', 160],
  ['task', 100],
  ['note', 500],
])
const allowed = new Set(['trigger', 'action', 'value', 'at'])
const saved = new Set([...allowed, 'id', 'enabled'])

function record(data, fields) {
  if (!data || Object.getPrototypeOf(data) !== Object.prototype) return false
  return Reflect.ownKeys(data).every((key) => {
    if (!fields.has(key)) return false
    const d = Object.getOwnPropertyDescriptor(data, key)
    return d.enumerable && Object.hasOwn(d, 'value')
  })
}

export function validate(data, items, isSaved) {
  if (!record(data, isSaved ? saved : allowed)) return null
  const { trigger, action, value, at } = data
  if (!triggers.has(trigger)) return null
  const rule = { trigger, action }
  if (trigger === 'daily') {
    if (typeof at !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(at)) return null
    rule.at = at
  } else if (Object.hasOwn(data, 'at')) return null
  if (action === 'play' || action === 'pause') {
    if (Object.hasOwn(data, 'value')) return null
  } else {
    if (typeof value !== 'string' || !value.length || value.trim() !== value) return null
    if (action === 'open') {
      if (!isUtility(value, items)) return null
    } else if (action === 'preset') {
      if (!['0', '1', '2'].includes(value)) return null
    } else {
      const limit = limits.get(action)
      if (!limit || value.length > limit || /[\u0000-\u001f\u007f]/u.test(value)) return null
      if (action === 'task' && trigger === 'task.add') return null
    }
    rule.value = value
  }
  if (isSaved) {
    if (
      data.enabled !== true ||
      !(
        (typeof data.id === 'string' && data.id.length > 0 && data.id.length <= 128) ||
        Number.isSafeInteger(data.id)
      )
    )
      return null
    rule.id = data.id
    rule.enabled = true
  }
  return rule
}

export function validateRule(rule, items = []) {
  return validate(rule, items, false)
}
