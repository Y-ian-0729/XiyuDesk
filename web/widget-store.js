// Content is shared across views, but never serialized in the layout or share code.
const keys = ['notes', 'tasks', 'countdown', 'weather']
const fits = (text) => typeof text === 'string' && new TextEncoder().encode(text).length <= 65536
const valid = (obj) => obj && typeof obj === 'object' && !Array.isArray(obj)

export async function openWidgetStore(storage, notify) {
  let data = { version: 1 },
    previous,
    pending,
    taskRevision = 0,
    writing = false,
    drain,
    locked = false,
    failed = false
  const listeners = new Set()
  function status(message) {
    for (const fn of listeners) fn(message)
  }
  try {
    const text = await storage.read()
    previous = text
    if (text !== null) {
      const next = fits(text) && JSON.parse(text)
      if (
        !valid(next) ||
        next.version !== 1 ||
        Object.keys(next).some((k) => k !== 'version' && (!keys.includes(k) || !valid(next[k])))
      )
        throw new Error()
      data = next
    }
  } catch {
    locked = true
    notify('无法读取组件数据。原文件已保留，本次更改无法保存。')
  }
  async function flush() {
    if (writing) return
    writing = true
    while (pending) {
      const value = pending
      pending = null
      try {
        if ((await storage.write(value)) !== true) throw new Error()
        previous = value
        failed = false
        if (!pending) status('已保存')
      } catch {
        if (!failed) notify('组件数据未保存，请检查存储空间或权限，再次修改可重试。')
        failed = true
        status('未保存')
      }
    }
    writing = false
  }
  return {
    ready: () => !writing && !locked && !failed,
    async settled() {
      await drain
      return !writing && !locked && !failed
    },
    revision: () => taskRevision,
    valid: async () => !locked && !writing && (await storage.read()) === previous,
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
      if (!keys.includes(key) || !(value === null || valid(value))) return false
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
