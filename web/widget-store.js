// Content is shared across views, but never serialized in the layout or share code.
const keys = ['notes', 'tasks', 'countdown', 'weather']
const fits = (text) => typeof text === 'string' && new TextEncoder().encode(text).length <= 65536
const valid = (obj) => obj && typeof obj === 'object' && !Array.isArray(obj)

// Only one store is opened per workbench. An optional extension may attach
// before or after the first card appears without loading any card itself.
const detached = () => {}
let port, extension
export function observeWidgetStore(connect) {
  extension = connect
  if (port) connect(port)
  return () => {
    if (extension === connect) extension = null
  }
}

export function widgetDocument(text) {
  if (text === null) return { version: 1 }
  const next = fits(text) && JSON.parse(text)
  if (
    !valid(next) ||
    next.version !== 1 ||
    Object.keys(next).some((k) => k !== 'version' && (!keys.includes(k) || !valid(next[k])))
  )
    throw new Error()
  return next
}

export async function openWidgetStore(storage, notify, signal) {
  signal?.throwIfAborted()
  let disposed = false
  let data = { version: 1 },
    previous,
    pending,
    taskRevision = 0,
    writing = false,
    drain,
    locked = false,
    failed = false,
    exchange,
    refresh = false,
    paused = false
  const listeners = new Set(),
    views = new Map()
  function status(message) {
    for (const fn of listeners) fn(message)
  }
  try {
    const text = await storage.read()
    previous = text
    data = widgetDocument(text)
  } catch {
    signal?.throwIfAborted()
    locked = true
    notify('无法读取组件数据。原文件已保留，本次更改无法保存。')
  }
  signal?.throwIfAborted()
  function safe(next) {
    return [...views].every(
      ([key, view]) =>
        !view.busy(next[key]) || JSON.stringify(data[key]) === JSON.stringify(next[key]),
    )
  }
  async function flush() {
    if (writing) return
    writing = true
    while (pending || (refresh && exchange)) {
      const saving = !!pending || failed,
        value = pending ?? JSON.stringify(data)
      pending = null
      refresh = false
      try {
        if (exchange) {
          const result = await exchange({ value, previous, storage, saving, safe })
          if (result.stored === undefined) {
            paused = true
            failed = saving
            if (!pending) status(result.message)
            continue
          }
          const next = widgetDocument(result.stored)
          // A second edit may have arrived while the first write was in flight.
          // Rebase that edit on the snapshot submitted, not the merged result.
          if (pending || !safe(next)) {
            previous = value
            paused = true
            failed = false
            refresh = true
            continue
          }
          paused = false
          previous = result.stored
          const old = data
          data = next
          for (const key of keys) {
            if (JSON.stringify(old[key]) === JSON.stringify(data[key])) continue
            if (key === 'tasks') taskRevision++
            views.get(key)?.update(data[key])
          }
        } else {
          if (paused || (await storage.write(value)) !== true) throw new Error()
          previous = value
        }
        failed = false
        if (!pending) status(saving ? '已保存' : '已同步')
      } catch {
        if (exchange) paused = true
        if (!failed) notify('组件数据未保存，请检查存储空间或权限，再次修改可重试。')
        failed = true
        status('未保存')
      }
    }
    writing = false
  }
  const ownPort = {
    locked,
    connect(fn) {
      if (!disposed) exchange = fn
    },
    pull() {
      if (disposed || !exchange || locked) return
      refresh = true
      if (!writing) drain = flush()
      return drain
    },
  }
  port = ownPort
  extension?.(port)
  return {
    dispose() {
      disposed = true
      if (port === ownPort) port = null
      // The cross-screen component may stay open without any mounted cards.
      // A retained port must not keep this canvas or document in memory.
      ownPort.connect = ownPort.pull = detached
      listeners.clear()
      views.clear()
      exchange = null
      refresh = false
    },
    registerView(key, view) {
      views.set(key, view)
    },
    ready: () => !disposed && !writing && !locked && !failed && !paused,
    async settled() {
      await drain
      return !writing && !locked && !failed && !paused
    },
    revision: () => taskRevision,
    valid: async () => !locked && !writing && !paused && (await storage.read()) === previous,
    async saveTasks(items) {
      if (!this.ready() || !this.set('tasks', { version: 1, items })) return false
      await drain
      return this.ready()
    },
    get(key) {
      return keys.includes(key) ? structuredClone(data[key] ?? null) : null
    },
    observe(fn) {
      listeners.add(fn)
      fn(locked || failed ? '未保存' : writing ? '保存中' : '本地保存')
    },
    set(key, value) {
      if (disposed || !keys.includes(key) || !(value === null || valid(value))) return false
      if (paused && !exchange) {
        notify('有待处理的跨屏更改，请在「跨屏工作台」中解决冲突。')
        return false
      }
      if (locked) {
        notify('本机组件数据不可用，原文件已保留。')
        return false
      }
      const next = { ...data }
      if (value === null) delete next[key]
      else next[key] = structuredClone(value)
      const text = JSON.stringify(next)
      if (!fits(text)) {
        notify('组件数据已满，请精简便签或待办后重试。')
        return false
      }
      data = next
      if (key === 'tasks') taskRevision++
      pending = text
      status('保存中')
      if (!writing) drain = flush()
      return true
    },
  }
}
