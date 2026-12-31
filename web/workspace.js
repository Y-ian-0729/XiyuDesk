// Personal preferences contain no session text, file paths, tokens or permissions.
export const palettes = {
  tide: ['潮汐青', '#65efd3', '#8daaff', 0],
  blue: ['冰川蓝', '#7dccff', '#af9fff', 34],
  iris: ['星云紫', '#c1a7ff', '#79d6ff', 94],
  rose: ['暮樱粉', '#ffa7c6', '#9dbaff', 159],
  gold: ['琥珀金', '#ffd08c', '#91ccff', 241],
  leaf: ['青柠绿', '#b1ee97', '#75c3ec', -43],
}
const standard = {
  palette: 'tide',
  scene: 'planet',
  shade: 0,
  layout: 'overview',
  compact: false,
  player: true,
  timer: true,
  cost: true,
  dockSize: 'normal',
  dense: false,
  largeText: false,
  period: 'day',
  chart: 'line',
  order: 'state',
  opening: 'last',
  frames: Object.freeze({}),
}
export const presets = [
  standard,
  {
    ...standard,
    palette: 'blue',
    scene: 'ink',
    shade: 20,
    compact: true,
    cost: false,
    player: false,
    largeText: true,
    dockSize: 'small',
    opening: 'detail',
  },
  {
    ...standard,
    palette: 'iris',
    scene: 'aurora',
    layout: 'projects',
    chart: 'bars',
    dense: true,
    opening: 'flow',
  },
]
export const slots = ['日常', '专注', '项目']
const oneOf =
  (...list) =>
  (v) =>
    list.includes(v)
const int = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max
const rules = {
  palette: oneOf(...Object.keys(palettes)),
  scene: oneOf('planet', 'aurora', 'grid', 'ink'),
  shade: (v) => int(v, 0, 80),
  layout: oneOf('overview', 'reverse', 'projects'),
  dockSize: oneOf('normal', 'small', 'large'),
  period: oneOf('day', 'week'),
  chart: oneOf('bars', 'line'),
  order: oneOf('state', 'usage'),
  opening: oneOf('last', 'flow', 'detail'),
}
function validFields(data) {
  return !!data && typeof data === 'object' && !Array.isArray(data)
}
const pages = ['home', 'live', 'flow', 'detail', 'welcome']
// Indices are used only by the compact local representation. Append new names at the end.
const widgets = [
  'side',
  'focus',
  'status',
  'dock',
  'music',
  'usage',
  'dial',
  'cards',
  'header',
  'graph',
  'summary',
  'composer',
  'thread',
  'index',
  'welcome',
  'footer',
  'search',
  'brand',
  'clock',
  'tools',
  'controls',
  'weather',
  'calendar',
  'tasks',
  'notes',
  'resources',
  'countdown',
  'ext0',
  'ext1',
  'ext2',
  'ext3',
  'ext4',
  'ext5',
  'moyiWrite',
  'moyiMood',
  'moyiReview',
  'kmpCards',
  'kmpReview',
  'kmpAsk',
  'netease',
  'qq',
  'baidu',
  'app0',
  'app1',
  'app2',
  'app3',
  'app4',
]
function copyFrames(value) {
  if (!validFields(value)) return null
  const frames = {}
  for (const [page, boxes] of Object.entries(value)) {
    if (!pages.includes(page) || !validFields(boxes)) return null
    frames[page] = {}
    for (const [name, rect] of Object.entries(boxes)) {
      if (!widgets.includes(name)) return null
      if (rect === 0) {
        frames[page][name] = 0
        continue
      }
      if (!Array.isArray(rect) || rect.length !== 4) return null
      const [x, y, w, h] = rect
      if (
        !int(x, 0, 10000) ||
        !int(y, 0, 10000) ||
        !int(w, 100, 10000 - x) ||
        !int(h, 100, 10000 - y)
      )
        return null
      frames[page][name] = [x, y, w, h]
    }
  }
  return frames
}
function profile(value, index, strict = false) {
  const result = { ...presets[index], frames: {} }
  if (!validFields(value)) return strict ? null : result
  if (strict && Object.keys(value).some((key) => !Object.hasOwn(result, key))) return null
  for (const key of Object.keys(result)) {
    if (key === 'frames') {
      if (!Object.hasOwn(value, key)) continue // XIYU-1 codes from 0.10
      const frames = copyFrames(value.frames)
      if (!frames && strict) return null
      result.frames = frames ?? {}
    } else if (
      Object.hasOwn(value, key) &&
      (rules[key] ? rules[key](value[key]) : typeof value[key] === 'boolean')
    )
      result[key] = value[key]
    else if (strict) return null
  }
  return result
}

export const localComponent = (id) =>
  typeof id === 'string' && /^(?:netease|qq|baidu|app[0-4])$/.test(id)
function publicAppearance(settings) {
  if (settings)
    for (const boxes of Object.values(settings.frames))
      for (const key of Object.keys(boxes)) if (localComponent(key)) delete boxes[key]
  return settings
}
export const validateProfile = (value) => publicAppearance(profile(value, 0, true))
const withoutExtensions = (settings) => {
  if (settings)
    for (const boxes of Object.values(settings.frames)) {
      for (const key of Object.keys(boxes)) if (key.startsWith('ext')) delete boxes[key]
    }
  return settings
}
// A shared appearance is intentionally much smaller in scope than the persisted workspace.
export function shareCode(settings) {
  const safe = withoutExtensions(publicAppearance(profile(settings, 0)))
  if (!Object.keys(safe.frames).length) delete safe.frames
  return 'XIYU-1 ' + JSON.stringify(safe)
}
export function readCode(text) {
  if (typeof text !== 'string' || text.length > 6000 || !text.trim().startsWith('XIYU-1 '))
    return null
  try {
    return withoutExtensions(validateProfile(JSON.parse(text.trim().slice(7))))
  } catch {}
  return null
}

// Fixed field order for the last-resort payload. Never derive this from
// object insertion order or a localized settings form.
const optionKeys = [
  'palette',
  'scene',
  'shade',
  'layout',
  'compact',
  'player',
  'timer',
  'cost',
  'dockSize',
  'dense',
  'largeText',
  'period',
  'chart',
  'order',
  'opening',
]

// Keep the usual JSON readable. Only a full workspace needs a denser representation
// to fit the 16 KiB host limit alongside 64 bookmarks and eight long Chinese snippets.
// Each page holds one dot-separated slot per widget, with four 3-digit base-36 numbers.
function encodeSettings(state) {
  const json = JSON.stringify(state)
  if (fits(json)) return json
  const profiles = state.profiles.map(({ frames, ...options }) => {
    const frames36 = {}
    for (const [page, boxes] of Object.entries(frames)) {
      frames36[page] = widgets
        .map((key) =>
          boxes[key] === 0 ? '-' : boxes[key]?.map((n) => n.toString(36).padStart(3, '0')).join(''),
        )
        .join('.')
        .replace(/\.+$/, '')
    }
    return { ...options, frames36 }
  })
  const compact = JSON.stringify({ ...state, profiles })
  if (fits(compact)) return compact
  // Full layouts in all three slots can overflow alongside 64 hex bookmarks.
  // Encode only that final case, leaving regular workspaces human-readable.
  const { bookmarks, ...rest } = state
  const bookmarks64 = bookmarks.map((key) =>
    key.length === 64
      ? btoa(String.fromCharCode(...key.match(/../g).map((part) => Number.parseInt(part, 16))))
      : key,
  )
  const short = JSON.stringify({ ...rest, profiles, bookmarks64 })
  if (fits(short)) return short
  // Four coordinates in [0, 10000] take 14 bits each. Only use this last
  // representation when every workspace is full of widgets and long snippets.
  const packed = state.profiles.map(({ frames, ...options }, i) => ({
    ...Object.fromEntries(Object.entries(options).filter(([key, val]) => presets[i][key] !== val)),
    frames64: Object.fromEntries(
      Object.entries(frames).map(([page, boxes]) => [page, encodeBoxes(boxes)]),
    ),
  }))
  const binary = JSON.stringify({ ...rest, profiles: packed, bookmarks64 })
  if (fits(binary)) return binary
  // Only reached when all slots and long templates coexist with customized
  // preferences. Drop repeated JSON field names, preserving every user value.
  const { snippets, ...general } = rest
  return JSON.stringify({
    ...general,
    profiles: packed.map(({ frames64 }, i) => ({
      frames64,
      options: optionKeys.map((key) => state.profiles[i][key]),
    })),
    snippetPairs: snippets.map(({ title, text }) => [title, text]),
    bookmarks64,
  })
}
function encodeBoxes(boxes) {
  const count = Object.keys(boxes).some(localComponent) ? widgets.length : 39
  const bytes = new Uint8Array(count * 7)
  for (const [i, name] of widgets.entries()) {
    const rect = boxes[name]
    if (!rect) {
      if (rect === 0) bytes[7 * i] = 1
      continue
    }
    // Store the low six bytes first, then the remaining two nibbles.
    const [x, y, w, h] = rect
    const pos = x | (y << 14),
      size = w | (h << 14)
    bytes.set(
      [
        pos,
        pos >>> 8,
        pos >>> 16,
        size,
        size >>> 8,
        size >>> 16,
        (pos >>> 24) | ((size >>> 24) << 4),
      ],
      i * 7,
    )
  }
  return btoa(String.fromCharCode(...bytes))
}
function decodeFrames64(input) {
  if (!validFields(input)) return null
  const result = {}
  for (const [page, text] of Object.entries(input)) {
    if (!pages.includes(page) || typeof text !== 'string' || text.length > widgets.length * 10)
      return null
    let bytes
    try {
      bytes = Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0))
    } catch {
      return null
    }
    if (bytes.length !== 39 * 7 && bytes.length !== widgets.length * 7) return null
    const read = (i) => bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16)
    const boxes = {}
    for (let i = 0; i < bytes.length; i += 7) {
      const pos = read(i) | ((bytes[i + 6] & 15) << 24)
      const size = read(i + 3) | ((bytes[i + 6] >> 4) << 24)
      const id = widgets[i / 7]
      if (size) boxes[id] = [pos & 16383, pos >>> 14, size & 16383, size >>> 14]
      else if (pos === 1) boxes[id] = 0
      else if (pos !== 0) return null
    }
    result[page] = boxes
  }
  return result
}
function expandFrames(packed) {
  if (!validFields(packed)) return null
  const frames = {}
  for (const [page, text] of Object.entries(packed)) {
    if (!pages.includes(page) || typeof text !== 'string') return null
    const parts = text.split('.')
    // Through v0.12 a compact page could include trailing empty slots (27 total).
    if (parts.length > widgets.length || (parts.length > 27 && !parts.at(-1))) return null
    frames[page] = {}
    for (const [i, rect] of parts.entries()) {
      if (!rect) continue
      if (rect === '-') {
        frames[page][widgets[i]] = 0
        continue
      }
      if (!/^[0-9a-z]{12}$/.test(rect)) return null
      frames[page][widgets[i]] = rect.match(/.../g).map((part) => Number.parseInt(part, 36))
    }
  }
  return frames
}
export function cleanSettings(value) {
  const data = validFields(value) && value.version === 1 ? value : {}
  const result = {
    version: 1,
    active: int(data.active, 0, 2) ? data.active : 0,
    profiles: presets.map((_, i) => {
      const source = data.profiles?.[i]
      if (
        validFields(source) &&
        !Object.hasOwn(source, 'frames') &&
        Object.hasOwn(source, 'frames64')
      ) {
        const { options } = source
        const fields =
          Array.isArray(options) && options.length === optionKeys.length
            ? Object.fromEntries(optionKeys.map((key, j) => [key, options[j]]))
            : source
        return profile({ ...fields, frames: decodeFrames64(source.frames64) }, i)
      }
      if (
        validFields(source) &&
        !Object.hasOwn(source, 'frames') &&
        Object.hasOwn(source, 'frames36')
      )
        return profile({ ...source, frames: expandFrames(source.frames36) }, i)
      return profile(source, i)
    }),
    volume: int(data.volume, 0, 100) ? data.volume : 100,
    playback: ['order', 'one', 'loop', 'shuffle'].includes(data.playback) ? data.playback : 'order',
    minutes: int(data.minutes, 1, 120) ? data.minutes : 25,
    rest: int(data.rest, 1, 30) ? data.rest : 5,
    bookmarks: [],
    snippets: [],
    clock: null,
  }
  let bookmarks = data.bookmarks
  if (!bookmarks && Array.isArray(data.bookmarks64))
    bookmarks = data.bookmarks64
      .slice(0, 64)
      .map((key) =>
        typeof key === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(key)
          ? Array.from(atob(key), (ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('')
          : key,
      )
  if (Array.isArray(bookmarks))
    result.bookmarks = [
      ...new Set(
        bookmarks.filter((v) => typeof v === 'string' && /^(sample-[0-3]|[0-9a-f]{64})$/.test(v)),
      ),
    ].slice(0, 64)
  let snippets = data.snippets
  if (!snippets && Array.isArray(data.snippetPairs))
    snippets = data.snippetPairs
      .slice(0, 8)
      .map((pair) =>
        Array.isArray(pair) && pair.length === 2 ? { title: pair[0], text: pair[1] } : null,
      )
  if (Array.isArray(snippets))
    for (const s of snippets.slice(0, 8)) {
      if (
        typeof s?.title === 'string' &&
        s.title.trim() &&
        s.title.length <= 20 &&
        typeof s.text === 'string' &&
        s.text.trim() &&
        s.text.length <= 220
      )
        result.snippets.push({ title: s.title, text: s.text })
    }
  if (validFields(data.clock)) {
    const { phase, duration, until, remaining, day, count } = data.clock
    if (
      ['focus', 'rest'].includes(phase) &&
      int(duration, 0, 7200000) &&
      int(remaining, 0, duration) &&
      int(until, 0, 8640000000000000) &&
      int(day, 0, 99991231) &&
      int(count, 0, 9999)
    )
      result.clock = { phase, duration, until, remaining, day, count }
  }
  return result
}

const fits = (value) => new TextEncoder().encode(value).length <= 16384
export async function workspace(storage, notify) {
  let data,
    unavailable = false
  try {
    const value = await storage.read()
    if (typeof value === 'string' && fits(value)) {
      const stored = JSON.parse(value)
      if (stored?.version > 1) unavailable = true
      else data = stored
    }
  } catch {
    unavailable = true
  }
  const state = cleanSettings(data)
  const failed = () => notify('无法保存个性化设置，本次调整仅在当前页面有效。')
  // Coalesce consecutive UI changes without ever writing an older native snapshot last.
  let busy = false,
    pending
  async function flush() {
    if (busy) return
    busy = true
    try {
      while (pending) {
        const value = pending
        pending = null
        try {
          if ((await storage.write(value)) !== true) failed()
        } catch {
          failed()
        }
      }
    } finally {
      busy = false
    }
  }
  function update(patch) {
    const next = cleanSettings({ ...state, ...patch })
    const encoded = encodeSettings(next)
    if (!fits(encoded)) {
      notify('偏好数据已满，请精简常用指令或星标。')
      return false
    }
    Object.assign(state, next)
    if (unavailable) failed()
    else {
      pending = encoded
      void flush()
    }
    return true
  }
  const current = () => state.profiles[state.active]
  function edit(patch) {
    const profiles = state.profiles.slice()
    profiles[state.active] = { ...current(), ...patch }
    return update({ profiles })
  }
  return { state, current, edit, update }
}
