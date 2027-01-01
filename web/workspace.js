import { cleanGroups } from './layers.js'
import { labels, minute, validSwitches, validCondition } from './conditions.js'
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
  forms: Object.freeze({}),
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
// Only declarative visual controls can cross the profile boundary. The page
// and widget must already have a visible rectangle, including after a reset,
// uninstall or profile-wide toggle. Slot reuse never inherits an orphan style.
const color = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const formRules = {
  ratio: (v) => int(v, 100, 1000000),
  shape: oneOf('auto', 'square', 'round', 'pill', 'circle', 'custom'),
  fit: oneOf('auto', 'contain', 'flow'),
  radius: (v) => int(v, 0, 50),
  zoom: (v) => int(v, 60, 160),
  opacity: (v) => int(v, 10, 100),
  material: oneOf('auto', 'glass', 'solid', 'mist', 'ink', 'clear'),
  group: (v) => int(v, 1, widgets.length),
  parents: (v) =>
    Array.isArray(v) &&
    v.length >= 1 &&
    v.length <= 7 &&
    new Set(v).size === v.length &&
    v.every((n) => int(n, 1, widgets.length)),
  rotate: (v) => int(v, -180, 180),
  stroke: (v) => int(v, 0, 12),
  strokeColor: color,
  shadowColor: color,
  shadow: (v) => int(v, 0, 100),
  blur: (v) => int(v, 0, 96),
  offsetX: (v) => int(v, -64, 64),
  offsetY: (v) => int(v, -64, 64),
  visibleWhen: (v) => typeof v === 'string' && Object.hasOwn(labels, v),
  fromMinute: minute,
  toMinute: minute,
  locked: (v) => v === true,
  level: (v) => int(v, 1, widgets.length),
}
function copyForms(value, frames, strict) {
  if (!validFields(value)) return null
  const forms = {}
  for (const [page, group] of Object.entries(value)) {
    if (!pages.includes(page) || !validFields(group)) {
      if (strict) return null
      continue
    }
    for (const [id, form] of Object.entries(group)) {
      if (
        !widgets.includes(id) ||
        !validFields(form) ||
        !validCondition(form) ||
        !Object.entries(form).every(([k, v]) => Object.hasOwn(formRules, k) && formRules[k](v))
      ) {
        if (strict) return null
        continue
      }
      if (!frames[page]?.[id] || !Object.keys(form).length) continue
      forms[page] ??= {}
      forms[page][id] = form.parents ? { ...form, parents: [...form.parents] } : { ...form }
    }
  }
  // Do not leave orphaned groups after removing a member or stripping local
  // software cards from a shared theme.
  for (const [page, group] of Object.entries(forms)) {
    if (!cleanGroups(group) && strict) return null
    if (!Object.keys(group).length) delete forms[page]
  }
  return forms
}
export function layoutFields(value) {
  if (!validFields(value) || Object.keys(value).some((k) => k !== 'frames' && k !== 'forms'))
    return null
  const frames = copyFrames(value.frames)
  const forms = frames && copyForms(value.forms, frames, true)
  return forms ? { frames, forms } : null
}
function profile(value, index, strict = false) {
  const result = { ...presets[index], frames: {}, forms: {} }
  if (!validFields(value)) return strict ? null : result
  if (strict && Object.keys(value).some((key) => !Object.hasOwn(result, key))) return null
  for (const key of Object.keys(result)) {
    if (key === 'forms') continue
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
  if (Object.hasOwn(value, 'forms')) {
    const forms = copyForms(value.forms, result.frames, strict)
    if (!forms && strict) return null
    result.forms = forms ?? {}
  }
  return result
}

export const localComponent = (id) =>
  typeof id === 'string' && /^(?:netease|qq|baidu|app[0-4])$/.test(id)
function omitComponents(settings, omit) {
  if (settings) {
    for (const boxes of Object.values(settings.frames))
      for (const key of Object.keys(boxes)) if (omit(key)) delete boxes[key]
    settings.forms = copyForms(settings.forms, settings.frames, false)
  }
  return settings
}
const publicAppearance = (settings) => omitComponents(settings, localComponent)
export const validateProfile = (value) => publicAppearance(profile(value, 0, true))
const withoutExtensions = (settings) => omitComponents(settings, (key) => key.startsWith('ext'))
// A shared appearance is intentionally much smaller in scope than the persisted workspace.
export const shareLimit = 32 * 1024
export function shareCode(settings) {
  const safe = withoutExtensions(publicAppearance(profile(settings, 0)))
  if (!Object.keys(safe.frames).length) delete safe.frames
  if (!Object.keys(safe.forms).length) delete safe.forms
  return 'XIYU-1 ' + JSON.stringify(safe)
}
export function readCode(text) {
  if (typeof text !== 'string' || text.length > shareLimit || !text.trim().startsWith('XIYU-1 '))
    return null
  try {
    const result = withoutExtensions(validateProfile(JSON.parse(text.trim().slice(7))))
    if (result && text.length > 6000 && !Object.keys(result.forms).length) return null
    return result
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

// Screen-local preferences never include wallpaper paths, bookmarks, snippets or widget contents.
// Keep these indices stable across versions. Only the shade is stored as its numeric value.
const enums = {
  palette: ['tide', 'blue', 'iris', 'rose', 'gold', 'leaf'],
  scene: ['planet', 'aurora', 'grid', 'ink'],
  layout: ['overview', 'reverse', 'projects'],
  dockSize: ['normal', 'small', 'large'],
  period: ['day', 'week'],
  chart: ['bars', 'line'],
  order: ['state', 'usage'],
  opening: ['last', 'flow', 'detail'],
}
export function encodeLook(style) {
  const result = optionKeys.map((key) =>
    key === 'shade' ? style[key] : (enums[key] || [false, true]).indexOf(style[key]),
  )
  return decodeLook(result) ? result : null
}
export function decodeLook(data) {
  if (!Array.isArray(data) || data.length !== optionKeys.length) return null
  const out = {}
  for (const [i, key] of optionKeys.entries()) {
    const index = data[i],
      options = enums[key] || [false, true]
    if (!int(index, 0, key === 'shade' ? 80 : options.length - 1)) return null
    out[key] = key === 'shade' ? index : options[index]
  }
  return out
}

// Keep the usual JSON readable. Only a full workspace needs a denser representation
// to fit the 16 KiB host limit alongside 64 bookmarks and eight long Chinese snippets.
// Each page holds one dot-separated slot per widget, with four 3-digit base-36 numbers.
function encodeSettings(state) {
  // New layout documents have their own storage key. Retain the original
  // compact v1 format for users who have not used per-frame styling yet.
  if (state.version === 2) return JSON.stringify(state)
  state = { ...state, profiles: state.profiles.map(({ forms, ...rest }) => rest) }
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
export function validPresets(data) {
  return (
    !!data &&
    [0, 1, 2].includes(data.active) &&
    validSwitches(data.switches) &&
    Array.isArray(data.profiles) &&
    data.profiles.length === 3 &&
    data.profiles.every((p, i) => profile(p, i, true))
  )
}
export function isStyledWorkspace(value) {
  return (
    value?.version === 2 &&
    Array.isArray(value.profiles) &&
    value.profiles.length === presets.length &&
    value.profiles.every((p) => validFields(p?.forms) && validFields(p.frames))
  )
}
export function cleanSettings(value) {
  const data = validFields(value) && (value.version === 1 || isStyledWorkspace(value)) ? value : {}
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
  if (validSwitches(data.switches) && data.switches.length) {
    result.switches = data.switches.map((r) => ({ ...r }))
    result.version = 2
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
  if (data.version === 2 || result.profiles.some((p) => Object.keys(p.forms).length))
    result.version = 2
  return result
}

const fits = (value, version = 1) =>
  new TextEncoder().encode(value).length <= (version === 2 ? 128 : 16) * 1024
export async function workspace(storage, notify) {
  let data,
    unavailable = false
  try {
    const value = await storage.read()
    if (typeof value === 'string' && fits(value, 2)) {
      const stored = JSON.parse(value)
      if (!isStyledWorkspace(stored) && (stored?.version > 1 || !fits(value))) unavailable = true
      else data = stored
    } else if (value != null) unavailable = true
  } catch {
    unavailable = true
  }
  const state = cleanSettings(data)
  const failed = () => notify('无法保存个性化设置，本次调整仅在当前页面有效。')
  // Coalesce consecutive UI changes without ever writing an older native snapshot last.
  let busy = false,
    restoring = false,
    lastOK = !unavailable,
    saving = Promise.resolve(!unavailable),
    pending
  async function flush() {
    if (busy) return
    busy = true
    try {
      while (pending) {
        const value = pending
        pending = null
        try {
          lastOK = (await storage.write(value)) === true
          if (!lastOK) failed()
        } catch {
          lastOK = false
          failed()
        }
      }
    } finally {
      busy = false
    }
    return lastOK
  }
  async function restorePresets(data) {
    if (!validPresets(data) || restoring || unavailable) return false
    restoring = true
    try {
      await saving
      const { profiles, switches, active } = data
      const next = cleanSettings({ ...state, profiles, switches, active, version: 2 })
      const text = encodeSettings(next)
      if (!fits(text, 2) || (await storage.write(text)) !== true) return false
      Object.assign(state, next)
      if (!next.switches) delete state.switches
      lastOK = true
      return true
    } catch {
      return false
    } finally {
      restoring = false
    }
  }
  function update(patch) {
    if (restoring) return false
    const candidate = { ...state, ...patch, version: state.version }
    if (state.version === 2 && !isStyledWorkspace(candidate)) {
      notify('方案数据不完整，已保留现有布局。')
      return false
    }
    const next = cleanSettings(candidate)
    const encoded = encodeSettings(next)
    if (!fits(encoded, next.version)) {
      notify('偏好数据已满，请精简常用指令或星标。')
      return false
    }
    Object.assign(state, next)
    if (!next.switches) delete state.switches
    if (unavailable) failed()
    else {
      pending = encoded
      if (!busy) saving = flush()
    }
    return true
  }
  const current = (index = state.active) => state.profiles[index]
  function edit(patch, index = state.active) {
    const profiles = state.profiles.slice()
    profiles[index] = { ...current(index), ...patch }
    return update({ profiles })
  }
  return {
    state,
    current,
    edit,
    update,
    restorePresets,
    readyToLeave: () => !unavailable && !busy && !pending && !restoring && lastOK,
    whenSaved: async () => {
      await saving
      return lastOK
    },
  }
}
