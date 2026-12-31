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
function profile(value, index) {
  const result = { ...presets[index] }
  if (validFields(value))
    for (const key of Object.keys(result)) {
      if (
        Object.hasOwn(value, key) &&
        (rules[key] ? rules[key](value[key]) : typeof value[key] === 'boolean')
      )
        result[key] = value[key]
    }
  return result
}

// A shared appearance is intentionally much smaller in scope than the persisted workspace.
export function shareCode(settings) {
  return 'XIYU-1 ' + JSON.stringify(profile(settings, 0))
}
export function readCode(text) {
  if (typeof text !== 'string' || text.length > 1600 || !text.trim().startsWith('XIYU-1 '))
    return null
  try {
    const data = JSON.parse(text.trim().slice(7))
    const safe = profile(data, 0)
    if (
      validFields(data) &&
      Object.keys(data).length === Object.keys(safe).length &&
      Object.keys(safe).every((k) => data[k] === safe[k])
    )
      return safe
  } catch {}
  return null
}
export function cleanSettings(value) {
  const data = validFields(value) && value.version === 1 ? value : {}
  const result = {
    version: 1,
    active: int(data.active, 0, 2) ? data.active : 0,
    profiles: presets.map((_, i) => profile(data.profiles?.[i], i)),
    volume: int(data.volume, 0, 100) ? data.volume : 100,
    playback: ['order', 'one', 'loop', 'shuffle'].includes(data.playback) ? data.playback : 'order',
    minutes: int(data.minutes, 1, 120) ? data.minutes : 25,
    rest: int(data.rest, 1, 30) ? data.rest : 5,
    bookmarks: [],
    snippets: [],
    clock: null,
  }
  if (Array.isArray(data.bookmarks))
    result.bookmarks = [
      ...new Set(
        data.bookmarks.filter(
          (v) => typeof v === 'string' && /^(sample-[0-3]|[0-9a-f]{64})$/.test(v),
        ),
      ),
    ].slice(0, 64)
  if (Array.isArray(data.snippets))
    for (const s of data.snippets.slice(0, 8)) {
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
    const encoded = JSON.stringify(next)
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
