import { validateRule } from './studio-rules.js'
import { localComponent } from './workspace.js'

export const templates = {
  netease: { name: '网易云音乐', kind: 'player', source: 'netease' },
  qq: { name: 'QQ 音乐', kind: 'player', source: 'qq' },
  baidu: { name: '百度网盘', kind: 'downloads' },
}
export const appSlots = Array.from({ length: 5 }, (_, i) => 'app' + i)
export const types = {
  player: '媒体遥控',
  downloads: '下载文件夹',
  launcher: '应用快捷入口',
  port: '自研软件接口',
}
export const triggers = {
  'focus.start': '开始专注',
  'focus.end': '完成一轮专注',
  daily: '每天定时',
  'calendar.select': '选择日历日期',
  'task.add': '新增待办',
  'task.done': '完成待办',
  'diary.saved': '保存日记',
  'card.saved': '保存知识卡',
  'music.end': '本地歌曲播放结束',
  'download.new': '下载目录出现新文件',
  'project.done': 'DSH 项目完成',
  'project.approval': 'DSH 项目待审批',
}
export const actions = {
  notify: '显示提醒',
  task: '添加待办',
  note: '追加便签',
  open: '打开组件速览',
  preset: '切换桌面方案',
  play: '播放本地音乐',
  pause: '暂停本地音乐',
}
const obj = (x) => x && Object.getPrototypeOf(x) === Object.prototype
const text = (v, n) =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length <= n &&
  v.trim() === v &&
  !/[\x00-\x1f\x7f]/.test(v)
const hash = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const keys = (x, list) => obj(x) && Object.keys(x).every((k) => list.includes(k))
export function validBinding(id, b) {
  if (
    !localComponent(id) ||
    !keys(b, ['name', 'kind', 'app', 'source', 'folder', 'folderName', 'port']) ||
    !text(b.name, 24) ||
    typeof b.kind !== 'string' ||
    !Object.hasOwn(types, b.kind)
  )
    return false
  if (templates[id] && templates[id].kind !== b.kind) return false
  if (Object.hasOwn(b, 'app') && !hash(b.app)) return false
  if (b.kind === 'launcher' && !b.app) return false
  if (b.kind === 'player') {
    if (!hash(b.source) && !(templates[id]?.source && b.source === id)) return false
  } else if ('source' in b) return false
  if (b.kind === 'downloads' && 'folder' in b) {
    if (
      typeof b.folder !== 'string' ||
      !/^[a-f0-9]{32}$/.test(b.folder) ||
      !text(b.folderName, 260)
    )
      return false
  } else if ('folder' in b || 'folderName' in b) return false
  return b.kind === 'port'
    ? typeof b.port === 'string' && /^[a-z][a-z0-9_-]{0,47}$/.test(b.port)
    : !('port' in b)
}
const structuralItems = [...appSlots, ...Array.from({ length: 6 }, (_, i) => 'ext' + i)].map(
  (id) => ({ id }),
)
export function cleanStudio(x) {
  if (
    !keys(x, ['version', 'rules', 'paused', 'bindings']) ||
    x.version !== 1 ||
    typeof x.paused !== 'boolean' ||
    !obj(x.bindings) ||
    !Array.isArray(x.rules) ||
    x.rules.length > 64
  )
    return null
  if (!Object.entries(x.bindings).every(([id, b]) => validBinding(id, b))) return null
  const ids = new Set()
  for (const row of x.rules) {
    if (!obj(row)) return null
    const { id, enabled, ...r } = row
    if (
      !text(id, 80) ||
      !/^[a-z0-9-]+$/.test(id) ||
      ids.has(id) ||
      typeof enabled !== 'boolean' ||
      !validateRule(r, structuralItems)
    )
      return null
    ids.add(id)
  }
  return structuredClone(x)
}
// Serialize changes and commit the in-memory version only after the host acknowledges it.
export async function openStudioStore(storage, { rules = true, bindings = true } = {}) {
  let state = { version: 1, rules: [], paused: false, bindings: {} },
    locked = false
  try {
    const text = await storage.read()
    if (text !== null) {
      const decoded = cleanStudio(JSON.parse(text))
      if (!decoded) throw new Error()
      state = decoded
    }
  } catch {
    locked = true
  }
  let queue = Promise.resolve()
  function change(edit) {
    const update = queue.then(async () => {
      if (locked) throw new Error('未能读取组件设置，已保留原文件。请重新打开工作台。')
      const draft = structuredClone(state)
      edit(draft)
      // A v1 host keeps both settings in a single document. When only one
      // editor is installed, never replace the other editor's last saved data
      // with a stale snapshot from this window.
      if (!rules || !bindings) {
        const raw = await storage.read()
        const saved =
          raw === null ? { rules: [], paused: false, bindings: {} } : cleanStudio(JSON.parse(raw))
        if (!saved) throw new Error('组件设置已变化，无法安全保存。请重新加载工作台。')
        if (!rules) {
          draft.rules = saved.rules
          draft.paused = saved.paused
        }
        if (!bindings) draft.bindings = saved.bindings
      }
      const next = cleanStudio(draft)
      if (!next) throw new Error('请检查软件绑定、规则内容和数量上限。')
      const raw = JSON.stringify(next)
      try {
        if (new TextEncoder().encode(raw).length > 262144 || (await storage.write(raw)) !== true)
          throw new Error()
      } catch {
        throw new Error('写入失败，已保留原设置。请检查磁盘空间。')
      }
      state = next
    })
    queue = update.catch(() => {})
    return update
  }
  return {
    get state() {
      return state
    },
    locked,
    change,
  }
}
