import { isStyledWorkspace } from './workspace.js'

const ticket = document.querySelector('meta[name="xiyu-desktop"]')?.content
const host = ticket && window.chrome?.webview
export const canSync = !!host
const appearanceKey = 'xiyu.workspace.v1'
const layoutKey = 'xiyu.workspace.v2'
export const workspaceStorage = {
  read() {
    if (host) return request('workspace.load')
    const saved = localStorage.getItem(layoutKey)
    if (saved !== null && !isStyledWorkspace(JSON.parse(saved))) throw new Error('无法读取布局设置')
    return saved ?? localStorage.getItem(appearanceKey)
  },
  write: (value) => {
    // Old hosts reject the extra field instead of replacing a v1 document.
    const layout = JSON.parse(value).version === 2
    if (host) return request('workspace.save', layout ? { value, version: 2 } : { value })
    const saved = localStorage.getItem(layoutKey)
    if (saved !== null && (!layout || !isStyledWorkspace(JSON.parse(saved)))) return false
    localStorage.setItem(layout ? layoutKey : appearanceKey, value)
    return true
  },
}
const nativeMarket = host && document.querySelector('meta[name="xiyu-market"]')
const marketKey = 'xiyu.market.v1'
export const marketStorage = {
  read: () => (nativeMarket ? request('market.load') : localStorage.getItem(marketKey)),
  write(value) {
    if (nativeMarket) return request('market.save', { value })
    localStorage.setItem(marketKey, value)
    return true
  },
  async download(value, kind) {
    if (nativeMarket) return request('market.export', { value, kind })
    if (host) throw new Error('请更新 Windows 宿主，或复制分享码。')
    const url = URL.createObjectURL(new Blob([value], { type: 'application/json' }))
    const a = document.createElement('a')
    a.download = kind === 'theme' ? '汐屿桌面.xiyu.json' : '汐屿组件.widget.json'
    a.href = url
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
    return true
  },
}
const nativePersonal = host && document.querySelector('meta[name="xiyu-personal"]')
export const personalStorage = {
  read(kind) {
    if (nativePersonal) return request('personal.load', { kind })
    return localStorage.getItem('xiyu.' + kind + '.v1')
  },
  write(kind, value) {
    if (nativePersonal) return request('personal.save', { kind, value })
    localStorage.setItem('xiyu.' + kind + '.v1', value)
    return true
  },
  download(kind, value) {
    if (nativePersonal) return request('personal.export', { kind, value })
    if (host) throw new Error('请更新桌面版后再导出。')
    const isMd = kind === 'markdown'
    const url = URL.createObjectURL(
      new Blob([value], { type: isMd ? 'text/markdown;charset=utf-8' : 'application/json' }),
    )
    const a = document.createElement('a')
    a.download = isMd ? 'KMP-知识卡片.md' : '墨忆-日记副本.json'
    a.href = url
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
    return true
  },
}
const widgetKey = 'xiyu.widgets.v1'
export const widgetStorage = {
  read: () => (host ? request('widgets.load') : localStorage.getItem(widgetKey)),
  write(value) {
    if (host) return request('widgets.save', { value })
    localStorage.setItem(widgetKey, value)
    return true
  },
}
export const sampleResources = host ? () => request('system.sample') : null
export const background = {
  native: !!host,
  load: () => request('background.load'),
  save: (mode) => request('background.save', { mode }),
}
export const sessionKey = () => request('sessions.connect')
const pending = new Map()
if (host)
  host.addEventListener('message', ({ data }) => {
    const call = pending.get(data?.id)
    if (!call) return
    pending.delete(data.id)
    clearTimeout(call.timer)
    if (data.error) call.reject(new Error(data.error))
    else call.resolve(data.result)
  })
export function request(method, params = {}) {
  if (!host) return Promise.reject(new Error('此功能需要 Windows 桌面版。'))
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const timer = setTimeout(
      () => {
        pending.delete(id)
        reject(new Error('未收到桌面响应，请核对操作结果后刷新。'))
      },
      ['system.apps', 'system.desk', 'system.hardware'].includes(method)
        ? 4800
        : method === 'workspace.load' ||
            method === 'studio.load' ||
            method === 'packs.load' ||
            method === 'display.current' ||
            method === 'display.load'
          ? 2200
          : ['market.export', 'personal.export', 'downloads.pick', 'display.multi'].includes(method)
            ? 600000
            : method.startsWith('organize.')
              ? 180000
              : 30000,
    )
    pending.set(id, { resolve, reject, timer })
    try {
      host.postMessage({ ticket, id, method, params })
    } catch (error) {
      pending.delete(id)
      clearTimeout(timer)
      reject(error)
    }
  })
}
