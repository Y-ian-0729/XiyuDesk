import { presets, validateProfile, readCode } from './workspace.js'
import { examples, validateExtension } from './extensions.js'
import { arrange } from './widget-layout.js'

export const slots = Array.from({ length: 6 }, (_, i) => 'ext' + i)
export const limit = 2 * 1024 * 1024
export const codePrefix = 'XIYU-DESK-1 '
// Omit the optional styling map on disk and in exported themes when empty,
// so existing v1 readers can still import unstyled desktops.
export function encodeMarket(value) {
  return JSON.stringify(value, (key, v) =>
    key === 'forms' && !Object.keys(v).length ? undefined : v,
  )
}
const bytes = (text) => new TextEncoder().encode(text).length
const plain = (v) => v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype
function label(s, max, required = true) {
  return (
    typeof s === 'string' &&
    s.length <= max &&
    (!required || s.trim()) &&
    !/[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s)
  )
}
// Restrict embedded backgrounds to small, static JPEGs. Check dimensions before
// passing any preview to the browser decoder, including unsolicited imports.
export function validWall(value) {
  if (value === null) return true
  if (
    typeof value !== 'string' ||
    value.length > 1600000 ||
    !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
    return false
  try {
    const raw = atob(value.slice(23)),
      at = (i) => raw.charCodeAt(i),
      word = (i) => at(i) * 256 + at(i + 1)
    if (word(0) !== 0xffd8 || word(raw.length - 2) !== 0xffd9) return false
    let frame = false
    for (let i = 2; i + 9 < raw.length; ) {
      const mark = word(i),
        size = word(i + 2)
      if (at(i) !== 255 || size < 2 || i + 2 + size > raw.length) return false
      if (mark === 0xffda)
        return frame && size === 6 + 2 * at(i + 4) && at(i + 4) > 0 && i + size + 4 < raw.length
      if ([0xffc0, 0xffc1, 0xffc2].includes(mark)) {
        const h = word(i + 5),
          w = word(i + 7)
        if (
          frame ||
          size !== 8 + 3 * at(i + 9) ||
          ![1, 3, 4].includes(at(i + 9)) ||
          w < 1 ||
          h < 1 ||
          w > 2560 ||
          h > 2560 ||
          w * h > 4096000
        )
          return false
        frame = true
      }
      i += size + 2
    }
  } catch {}
  return false
}
const fields = [
  'format',
  'version',
  'name',
  'author',
  'description',
  'profile',
  'extensions',
  'wallpaper',
]
export function refs(profile) {
  const used = new Set()
  for (const boxes of Object.values(profile.frames))
    for (const key of slots) if (boxes[key]) used.add(key)
  return [...used]
}
export function validateTheme(v) {
  if (
    !plain(v) ||
    Object.keys(v).length !== fields.length ||
    !fields.every((k) => Object.hasOwn(v, k))
  )
    return null
  const { format, version, name, author, description, wallpaper } = v
  if (
    format !== 'xiyu-theme' ||
    version !== 1 ||
    !label(name, 30) ||
    !label(author, 22) ||
    !label(description, 100, false) ||
    !plain(v.extensions)
  )
    return null
  const profile = validateProfile(v.profile)
  if (!profile || !validWall(wallpaper)) return null
  const extensions = {},
    ids = new Set(),
    keys = refs(profile)
  if (keys.length !== Object.keys(v.extensions).length) return null
  for (const key of keys) {
    const manifest = validateExtension(v.extensions[key])
    if (!manifest || ids.has(manifest.id)) return null
    ids.add(manifest.id)
    extensions[key] = manifest
  }
  for (const boxes of Object.values(profile.frames))
    for (const key of slots) if (boxes[key] === 0) delete boxes[key]
  return {
    format,
    version,
    name: name.trim(),
    author: author.trim(),
    description: description.trim(),
    profile,
    extensions,
    wallpaper,
  }
}
export function makeTheme(profile, registry, meta = {}, wallpaper = null) {
  profile = validateProfile(profile)
  if (!profile || !plain(registry)) return null
  const extensions = {}
  for (const key of refs(profile)) extensions[key] = registry[key]
  return validateTheme({
    format: 'xiyu-theme',
    version: 1,
    name: meta.name || '我的桌面',
    author: meta.author || '本地创作',
    description: meta.description || '',
    profile,
    extensions,
    wallpaper,
  })
}
export function decodePackage(input) {
  if (typeof input !== 'string' || input.length > limit || bytes(input) > limit) return null
  const text = input.trim()
  if (text.startsWith('XIYU-1 ')) {
    const old = readCode(text)
    return old && makeTheme(old, {}, { name: '导入的旧版方案' })
  }
  try {
    const raw = JSON.parse(text.startsWith(codePrefix) ? text.slice(codePrefix.length) : text)
    if (raw?.format === 'xiyu-theme') return validateTheme(raw)
    return bytes(text) <= 4096 ? validateExtension(raw) : null
  } catch {
    return null
  }
}
// Theme slots travel with their definitions. Local slot numbers never select
// an unrelated installed widget, even when authors use the same identifiers.
export function resolveTheme(value, registry) {
  const theme = validateTheme(value)
  if (!theme) throw new Error('主题包不完整，未更改桌面。')
  const next = { ...registry },
    mapping = {}
  for (const [key, manifest] of Object.entries(theme.extensions)) {
    const target = installSlot(next, manifest)
    next[target] = manifest
    mapping[key] = target
  }
  // A swap between occupied slots has to move the frame and its styling
  // together. Build both permutations before overwriting any slot.
  for (const pages of [theme.profile.frames, theme.profile.forms])
    for (const boxes of Object.values(pages)) {
      const additions = {}
      for (const key of slots)
        if (boxes[key]) {
          additions[mapping[key]] = boxes[key]
          delete boxes[key]
        }
      Object.assign(boxes, additions)
    }
  return { registry: next, profile: theme.profile }
}
export function installSlot(registry, manifest) {
  const same = slots.find((key) => registry[key]?.id === manifest.id)
  if (same) {
    if (JSON.stringify(registry[same]) !== JSON.stringify(manifest))
      throw new Error('已安装同 ID 的不同版本，请先检查组件定义。')
    return same
  }
  const empty = slots.find((key) => !registry[key])
  if (!empty) throw new Error('已安装 6 个扩展，请先移除不用的扩展。')
  return empty
}
const extras = [
  'calendar',
  'tasks',
  'notes',
  'weather',
  'resources',
  'countdown',
  'moyiWrite',
  'moyiMood',
  'moyiReview',
  'kmpCards',
  'kmpReview',
  'kmpAsk',
  ...slots,
]
const heights = [320, 296, 216, 230, 234, 216, 254, 302, 258, 274, 260, 260]
const types = {
  home: ['usage', 'dial', 'cards'],
  live: ['header', 'usage', 'dial', 'cards'],
  welcome: ['header', 'welcome'],
  flow: ['header', 'graph', 'summary', 'composer'],
  detail: ['header', 'thread', 'index', 'composer'],
}
function layout(page, profile, ids, hide, flip) {
  const available = ['side', 'focus', 'status', ...types[page]]
  const shown = available.filter(
    (key) =>
      !hide.includes(key) &&
      !(profile.compact && key === 'status') &&
      !(key === 'focus' && !profile.timer),
  )
  const enabled = Object.fromEntries([...shown, ...ids].map((k) => [k, true]))
  const catalog = extras.map((id, i) => ({ id, extra: true, mh: heights[i] || 240 }))
  const W = 1600
  const rects = arrange(catalog, enabled, W, page, profile.compact)
  const result = Object.fromEntries(
    hide.filter((key) => available.includes(key)).map((key) => [key, 0]),
  )
  for (const [key, [x, y, w, h]] of Object.entries(rects)) {
    const left = flip ? W - x - w : x
    const nx = Math.round((10000 * left) / W),
      ny = Math.round(y * 10)
    result[key] = [nx, ny, Math.round((10000 * (left + w)) / W) - nx, Math.round((y + h) * 10) - ny]
  }
  return result
}
function builtin(name, description, palette, scene, widgets, options = {}) {
  const profile = { ...presets[0], palette, scene, ...options.prefs, frames: {} }
  for (const page of Object.keys(types)) {
    const home = ['home', 'live', 'welcome'].includes(page)
    profile.frames[page] = layout(
      page,
      profile,
      home ? widgets : options.work || [],
      options.hide || [],
      options.flip && home,
    )
  }
  return makeTheme(profile, options.ext || {}, { name, description, author: '汐屿设计组' })
}
export const featured = [
  builtin(
    '墨忆拾光',
    '随手记下一天，在心情月历与时光回顾中重读。',
    'rose',
    'planet',
    ['moyiWrite', 'moyiMood', 'moyiReview'],
    { work: ['moyiWrite', 'notes'], prefs: { shade: 10 } },
  ),
  builtin(
    '哪里不会点哪里',
    '划词提问、把回答做成卡片，再按到期日自测。',
    'blue',
    'grid',
    ['kmpAsk', 'kmpCards', 'kmpReview'],
    {
      work: ['kmpAsk', 'kmpCards'],
      prefs: { chart: 'bars', opening: 'detail' },
    },
  ),
  builtin(
    '晚间复盘',
    '把待办和学习心得整理成一篇日记。',
    'iris',
    'aurora',
    ['tasks', 'notes', 'moyiWrite', 'kmpReview'],
    {
      work: ['kmpCards', 'moyiWrite'],
      prefs: { compact: true, timer: false },
      hide: ['focus'],
    },
  ),
  builtin(
    '潮汐日程',
    '把项目、日历和下一步放在同一屏。',
    'tide',
    'planet',
    ['calendar', 'tasks', 'notes'],
    { work: ['tasks', 'notes'] },
  ),
  builtin('午夜专注', '收起项目栏，给计时与思考留出空间。', 'iris', 'ink', ['ext0', 'notes'], {
    work: ['ext0'],
    ext: { ext0: examples[1] },
    prefs: { compact: true, timer: false, player: false },
    hide: ['dial'],
  }),
  builtin(
    '跨时区协作',
    '把团队时钟放到左边，右侧切换项目。',
    'blue',
    'grid',
    ['ext0', 'calendar', 'tasks'],
    { flip: true, work: ['ext0'], ext: { ext0: examples[0] }, prefs: { chart: 'bars' } },
  ),
  builtin(
    '发布倒计时',
    '在内容上线前，逐项完成发布检查。',
    'gold',
    'aurora',
    ['countdown', 'ext0', 'tasks'],
    { work: ['ext0', 'notes'], ext: { ext0: examples[2] }, prefs: { period: 'week' } },
  ),
  builtin(
    '数据观测台',
    '资源趋势、用量和项目动态集中展示。',
    'leaf',
    'grid',
    ['resources', 'notes', 'countdown', 'calendar'],
    { work: ['resources'], prefs: { chart: 'bars', compact: true, dense: true } },
  ),
  builtin('玫瑰手记', '让便签与清单靠左，专注眼前的创作。', 'rose', 'ink', ['notes', 'tasks'], {
    flip: true,
    work: ['notes'],
    hide: ['dial', 'focus'],
    prefs: { timer: false, dockSize: 'small' },
  }),
]
