// Local, versioned component registry. Installed code always comes from the
// application allowlist. Layout imports cannot change this list.
export const ids = Object.freeze([
  'sessions',
  'archive',
  'calendar',
  'tasks',
  'notes',
  'countdown',
  'focus',
  'moyi',
  'kmp',
  'explain',
  'translation',
  'apps',
  'dock',
  'organizer',
  'music',
  'weather',
  'resources',
  'wallpaper',
  'designer',
  'scenes',
  'studio',
  'software',
  'market',
  'extensions',
])
// Preserve the exact capabilities of an older installation, even when its
// old and new identifiers are identical. New selections never expand.
const legacy = new Map(
  Object.entries({
    sessions: ['sessions', 'archive'],
    agenda: ['calendar', 'tasks', 'notes', 'countdown'],
    focus: ['focus'],
    moyi: ['moyi'],
    kmp: ['kmp', 'explain', 'translation'],
    desktop: ['apps', 'dock', 'organizer'],
    music: ['music'],
    weather: ['weather'],
    resources: ['resources'],
    wallpaper: ['wallpaper'],
    designer: ['designer', 'scenes'],
    studio: ['studio', 'software'],
    market: ['market', 'extensions'],
  }),
)
export const initial = Object.freeze(['sessions'])
const key = 'xiyu.packs.v1'
const owners = new Map(
  Object.entries({
    tasks: ['tasks'],
    notes: ['notes'],
    calendar: ['calendar'],
    countdown: ['countdown'],
    focus: ['focus'],
    music: ['music'],
    dock: ['dock'],
    weather: ['weather'],
    resources: ['resources'],
    moyi: ['moyiWrite', 'moyiMood', 'moyiReview'],
    explain: ['kmpAsk'],
    kmp: ['kmpCards', 'kmpReview'],
    software: ['netease', 'qq', 'baidu', ...Array.from({ length: 5 }, (_, i) => 'app' + i)],
    extensions: Array.from({ length: 6 }, (_, i) => 'ext' + i),
  }).flatMap(([name, cards]) => cards.map((card) => [card, name])),
)
export const ownerOf = (id) => owners.get(id)
let active = new Set(ids)
export const installed = (name) => active.has(name)
export function activateComponents(selection) {
  active = new Set(selection.filter((id) => ids.includes(id) || id === 'crossScreen'))
}
export const allowedCard = (id) => !owners.has(id) || installed(owners.get(id))
export function requirePack(name) {
  if (installed(name)) return true
  if (ids.includes(name)) window.dispatchEvent(new CustomEvent('xiyu:open-packs', { detail: name }))
  return false
}
export function parsePacks(text) {
  if (
    typeof text !== 'string' ||
    text.length > 4096 ||
    new TextEncoder().encode(text).length > 4096 ||
    text.split(':').length !== 3
  )
    throw Error('无效的组件清单。')
  const data = JSON.parse(text)
  if (
    !data ||
    ![1, 2].includes(data.version) ||
    Object.keys(data).length !== 2 ||
    !Array.isArray(data.installed) ||
    data.installed.length > ids.length ||
    new Set(data.installed).size !== data.installed.length ||
    !data.installed.every((id) => (data.version === 1 ? legacy.has(id) : ids.includes(id)))
  )
    throw Error('无法识别组件清单，已保留原文件。')
  const choices = new Set(
    data.version === 1 ? data.installed.flatMap((id) => legacy.get(id)) : data.installed,
  )
  return ids.filter((name) => choices.has(name))
}
export function localPacks(storage, compat = false) {
  return {
    read() {
      const value = storage.getItem(key)
      const legacy =
        compat ||
        [
          'workspace.v1',
          'workspace.v2',
          'studio.v1',
          'widgets.v1',
          'moyi.v1',
          'kmp.v1',
          'dock.v1',
          'cross-screen.v1',
          'market.v1',
        ].some((k) => storage.getItem('xiyu.' + k) !== null)
      return { value, legacy }
    },
    write(value, previous) {
      const commit = () => {
        if (storage.getItem(key) !== previous) return false
        storage.setItem(key, value)
        return true
      }
      return globalThis.navigator?.locks?.request ? navigator.locks.request(key, commit) : commit()
    },
    watch(update) {
      window.addEventListener('storage', (e) => {
        if (e.key === key || e.key === null) update()
      })
    },
  }
}
const conflict = '其他窗口已更改安装清单。请重新打开组件市场核对。'
export async function registry(storage, notify, initialize = true) {
  let previous = null,
    chosen = [],
    locked = false,
    busy = false,
    revision = 0
  async function read() {
    const ticket = ++revision
    let result
    try {
      result = await storage.read()
    } catch (e) {
      if (ticket !== revision) return
      throw e
    }
    if (ticket !== revision) return
    if (
      !result ||
      typeof result.legacy !== 'boolean' ||
      (typeof result.value !== 'string' && result.value !== null)
    )
      throw Error()
    const next =
      result.value === null ? [...(result.legacy ? ids : initial)] : parsePacks(result.value)
    previous = result.value
    chosen = next
  }
  try {
    await read()
    // Remember the initial profile before an empty desktop writes any preferences.
    if (previous === null && initialize) {
      const value = JSON.stringify({ version: 2, installed: chosen })
      try {
        if ((await storage.write(value, null)) !== true) throw Error()
        previous = value
      } catch {
        await read()
        if (previous === null) throw Error()
      }
    }
  } catch {
    locked = true
    notify('组件清单读取或初始化失败，已保留本机数据。请检查权限或版本后重载。')
  }
  active = new Set(chosen)
  const different = () => ids.some((id) => chosen.includes(id) !== active.has(id))
  async function refresh() {
    if (busy || locked) return
    try {
      await read()
    } catch {
      locked = true
      notify('组件清单暂不可用，原文件未改动。')
    }
  }
  storage.watch?.(async () => {
    if (busy) return
    await refresh()
    if (different()) notify('另一窗口已更改组件，请在组件市场检查更新。')
  })
  return {
    get locked() {
      return locked
    },
    get pending() {
      return different()
    },
    get selected() {
      return [...chosen]
    },
    refresh,
    async save(list, original = chosen) {
      if (original.join() !== chosen.join()) throw Error(conflict)
      if (locked || busy) throw Error('组件清单暂时只读。')
      const next = parsePacks(JSON.stringify({ version: 2, installed: list }))
      const value = JSON.stringify({ version: 2, installed: next })
      if (next.join() === chosen.join()) return
      busy = true
      revision++
      try {
        if ((await storage.write(value, previous)) !== true) throw Error(conflict)
        previous = value
        chosen = next
      } finally {
        busy = false
      }
    },
  }
}
