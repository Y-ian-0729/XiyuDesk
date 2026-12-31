// Extension v1 describes one of a fixed set of local views. Every field is
// validated, then copied to a fresh record in a stable order for sharing.
export const extensionLimit = 2048
const fields = ['version', 'id', 'name', 'description', 'author', 'type', 'accent', 'config']
const accents = ['tide', 'blue', 'iris', 'rose', 'gold', 'leaf']
const dataField = (obj, key) => {
  const descriptor = Object.getOwnPropertyDescriptor(obj, key)
  return descriptor?.enumerable && Object.hasOwn(descriptor, 'value')
}
function record(obj, keys) {
  return (
    !!obj &&
    Object.getPrototypeOf(obj) === Object.prototype &&
    Reflect.ownKeys(obj).length === keys.length &&
    keys.every((k) => dataField(obj, k))
  )
}
function list(items, max) {
  if (
    !Array.isArray(items) ||
    Object.getPrototypeOf(items) !== Array.prototype ||
    items.length < 1 ||
    items.length > max ||
    Reflect.ownKeys(items).length !== items.length + 1
  )
    return false
  for (let i = 0; i < items.length; i++) if (!dataField(items, i)) return false
  return true
}
function label(text, max) {
  return (
    typeof text === 'string' &&
    text.length > 0 &&
    text.length <= max &&
    text === text.trim() &&
    /[\p{L}\p{N}]/u.test(text) &&
    /^[\p{L}\p{M}\p{N} .,·_+\-!?，。、：；？！—…「」【】（）()％%]+$/u.test(text)
  )
}
function city(zone) {
  if (!record(zone, ['label', 'timeZone']) || !label(zone.label, 12)) return false
  const name = zone.timeZone
  if (
    typeof name !== 'string' ||
    name.length > 64 ||
    !/^(?:UTC|[A-Za-z][A-Za-z_-]*(?:\/[A-Za-z0-9_+-]+){1,2})$/.test(name)
  )
    return false
  // The runtime validates IANA names and handles daylight saving at display time.
  new Intl.DateTimeFormat('en', { timeZone: name })
  return true
}

function settings(type, config) {
  if (type === 'world-clock') {
    if (!record(config, ['zones']) || !list(config.zones, 3) || !config.zones.every(city))
      return null
    const zones = config.zones.map(({ label, timeZone }) => ({ label, timeZone }))
    if (new Set(zones.map((z) => z.label)).size !== zones.length) return null
    return { zones }
  }
  if (type === 'timer') {
    if (!record(config, ['minutes', 'breakMinutes'])) return null
    const { minutes, breakMinutes } = config
    if (
      !Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > 180 ||
      !Number.isInteger(breakMinutes) ||
      breakMinutes < 0 ||
      breakMinutes > 60
    )
      return null
    return { minutes, breakMinutes }
  }
  if (type === 'checklist') {
    if (
      !record(config, ['items']) ||
      !list(config.items, 12) ||
      !config.items.every((item) => label(item, 40))
    )
      return null
    if (new Set(config.items).size !== config.items.length) return null
    return { items: [...config.items] }
  }
  return null
}

export function validateExtension(value) {
  try {
    if (!record(value, fields)) return null
    const { version, id, name, description, author, type, accent } = value
    if (
      version !== 1 ||
      typeof id !== 'string' ||
      !/^[a-z][a-z0-9-]{2,31}$/.test(id) ||
      id === 'constructor' ||
      id === 'prototype' ||
      !label(name, 16) ||
      !label(description, 48) ||
      !label(author, 18) ||
      !accents.includes(accent)
    )
      return null
    const config = settings(type, value.config)
    if (!config) return null
    const result = { version, id, name, description, author, type, accent, config }
    return new TextEncoder().encode(JSON.stringify(result)).length <= extensionLimit ? result : null
  } catch {
    return null
  }
}

export const examples = [
  {
    version: 1,
    id: 'studio-clocks',
    name: '世界时钟',
    description: '上海、伦敦、纽约的当地日期和时间',
    author: '汐屿',
    type: 'world-clock',
    accent: 'blue',
    config: {
      zones: [
        { label: '上海', timeZone: 'Asia/Shanghai' },
        { label: '伦敦', timeZone: 'Europe/London' },
        { label: '纽约', timeZone: 'America/New_York' },
      ],
    },
  },
  {
    version: 1,
    id: 'studio-sprint',
    name: '深度工作',
    description: '专注 45 分钟，休息 10 分钟',
    author: '汐屿',
    type: 'timer',
    accent: 'iris',
    config: { minutes: 45, breakMinutes: 10 },
  },
  {
    version: 1,
    id: 'studio-checklist',
    name: '发布检查',
    description: '逐项核对内容发布前的准备工作',
    author: '汐屿',
    type: 'checklist',
    accent: 'tide',
    config: {
      items: ['检查标题与封面', '核对字幕及配音', '确认素材使用权限', '预览并安排发布时间'],
    },
  },
].map(validateExtension)
