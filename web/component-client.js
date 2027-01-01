import { activateComponents, ids, installed } from './packs.js'
import { activateModules } from './modules.js'

const errors = {
  conflict: '其他窗口刚刚改动了组件，请核对最新版本后再试。',
  denied: '本机服务拒绝了请求，请检查工作台版本。',
  invalid: '组件格式或版本不兼容。',
  unavailable: '暂时无法连接组件市场。请检查网络或程序旁的 XiyuDesk-Market 目录。',
  untrusted: '签名、文件或版本校验未通过。请核对市场来源。',
  storage: '无法写入组件目录，请检查空间或权限。',
}
const failure = (code) => errors[code] || '组件操作未完成，请重试。'
const empty = { installed: {}, available: {} }
export async function componentClient({ key, before, apply, notify, previous = [] }) {
  let active = empty,
    state = empty,
    tail = Promise.resolve(),
    channel,
    retry,
    jobs = 0,
    closed = false
  const serialize = (fn) => {
    jobs++
    const result = tail.then(fn).finally(() => {
      jobs--
    })
    tail = result.catch(() => {})
    return result
  }
  async function request(action, id, signal) {
    const body = id ? { action, id, revision: state.revision } : { action }
    const response = await fetch('./api/components', {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-xiyu-components': key },
      signal: signal || AbortSignal.timeout(45000),
      body: JSON.stringify(body),
    }).catch(() => {
      throw Error(failure('unavailable'))
    })
    const data = await response.json()
    if (!response.ok) throw Error(failure(data.error))
    return data
  }
  const changes = () =>
    [...ids, 'crossScreen'].filter(
      (id) => state.installed[id]?.version !== active.installed[id]?.version,
    )
  const swap = () => {
    activateModules(state.installed)
    activateComponents(Object.keys(state.installed))
  }
  function later() {
    if (closed || retry) return
    retry = setTimeout(() => {
      retry = null
      void sync()
    }, 1200)
  }
  async function reconcile(local = false) {
    const changed = changes()
    if (!changed.length) return
    try {
      if (!local) await before(changed, true)
      await apply(changed, swap)
      active = state
      window.dispatchEvent(new Event('xiyu:components-changed'))
    } catch (error) {
      if (!local) {
        later()
        return
      }
      throw error
    }
  }
  const sync = () =>
    serialize(async () => {
      if (closed) return
      state = await request('status')
      await reconcile()
    }).catch(() => {})
  try {
    state = await request('status')
  } catch (error) {
    notify(error.message)
  }
  swap()
  active = state
  return {
    previous,
    traffic: (signal) => request('traffic', undefined, signal),
    get status() {
      return state
    },
    get error() {
      return state.error ? failure(state.error) : ''
    },
    get busy() {
      return jobs > 0
    },
    get pending() {
      return changes().length > 0
    },
    start() {
      if (typeof BroadcastChannel === 'function') {
        channel = new BroadcastChannel('xiyu.components.v1')
        channel.onmessage = () => void sync()
      }
      window.addEventListener('focus', sync)
      window.addEventListener(
        'pagehide',
        () => {
          closed = true
          clearTimeout(retry)
          channel?.close()
          window.removeEventListener('focus', sync)
        },
        { once: true },
      )
    },
    refresh: () =>
      serialize(async () => {
        state = await request('refresh')
        await reconcile()
      }),
    change: (action, id) =>
      serialize(async () => {
        if (changes().length) throw Error('请先完成正在编辑的内容，工作台会自动同步。')
        await before([id], false, action)
        try {
          state = await request(action, id)
        } catch (error) {
          void sync()
          throw error
        }
        channel?.postMessage('changed')
        await reconcile(true)
      }),
  }
}

// Static documentation and embedding hosts without the marketplace service
// may still expose their own preinstalled modules. Do not emulate a download.
export function localClient(registry, { apply, before }) {
  const record = (names) =>
    Object.fromEntries(names.map((id) => [id, { version: '内置', size: 0 }]))
  return {
    local: true,
    get status() {
      return {
        installed: record([...registry.selected, 'crossScreen']),
        available: record([...ids, 'crossScreen']),
      }
    },
    get error() {
      return registry.locked ? '清单为只读。' : ''
    },
    async refresh() {
      await registry.refresh()
      if (registry.pending) {
        const chosen = registry.selected
        const changed = ids.filter((id) => chosen.includes(id) !== installed(id))
        await before(changed, true)
        await apply(changed, () => activateComponents(chosen))
      }
    },
    async change(action, id) {
      if (id === 'crossScreen' || !ids.includes(id)) return
      if (registry.pending) throw Error('其他窗口已更改清单，请先点「检查更新」。')
      await before([id], false, action)
      const next = ids.filter((k) => (k === id ? action === 'install' : installed(k)))
      await registry.save(next)
      await apply([id], () => activateComponents(next))
    },
  }
}
