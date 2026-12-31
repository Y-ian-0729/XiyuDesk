import { marketStorage } from './desktop.js'
import { validateExtension } from './extensions.js'
import { validateTheme, slots, encodeMarket } from './themes.js'
const cap = 8388608
function clean(value) {
  if (
    value?.version !== 1 ||
    Object.keys(value).length !== 3 ||
    !Array.isArray(value.themes) ||
    value.themes.length > 32 ||
    !value.extensions ||
    Object.getPrototypeOf(value.extensions) !== Object.prototype
  )
    return null
  const themes = value.themes.map(validateTheme),
    extensions = {},
    ids = new Set()
  if (themes.some((t) => !t)) return null
  for (const [key, v] of Object.entries(value.extensions)) {
    const ext = validateExtension(v)
    if (!slots.includes(key) || !ext || ids.has(ext.id)) return null
    extensions[key] = ext
    ids.add(ext.id)
  }
  return { version: 1, themes, extensions }
}
export function createMarket(storage) {
  let state = { version: 1, themes: [], extensions: {} },
    loading,
    locked = false,
    busy = false
  const ready = () =>
    (loading ??= (async () => {
      try {
        const text = await storage.read()
        if (text === null) return
        const valid = typeof text === 'string' && text.length <= cap && clean(JSON.parse(text))
        if (!valid) throw new Error()
        state = valid
      } catch {
        locked = true
      }
    })())
  async function save(patch) {
    await ready()
    if (locked) throw new Error('无法读取主题库，已保留原文件。请检查后重启。')
    if (busy) throw new Error('正在保存，请稍后重试。')
    const next = clean({ ...state, ...patch })
    if (!next) throw new Error('主题库最多可收藏 32 套桌面，请检查剩余名额和文件内容。')
    const text = encodeMarket(next)
    if (new TextEncoder().encode(text).length > cap)
      throw new Error('主题库已满，请先导出并移除不常用的主题。')
    busy = true
    try {
      if ((await storage.write(text)) !== true) throw new Error()
      state = next
    } catch {
      throw new Error('主题库保存失败，请检查可用空间与访问权限。')
    } finally {
      busy = false
    }
  }
  return {
    ready,
    save,
    get locked() {
      return locked
    },
    get state() {
      return state
    },
  }
}
export const market = createMarket(marketStorage)
