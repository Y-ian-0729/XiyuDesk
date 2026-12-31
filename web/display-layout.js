import { layoutFields } from './workspace.js'

const idPattern = /^[a-f0-9]{64}$/
function readLayout(text) {
  if (text === null) return { version: 1, profiles: [null, null, null] }
  if (typeof text !== 'string' || text.length > 262144) throw Error()
  const data = JSON.parse(text)
  if (
    data?.version !== 1 ||
    !Array.isArray(data.profiles) ||
    data.profiles.length !== 3 ||
    Object.keys(data).length !== 2
  )
    throw Error()
  return {
    version: 1,
    profiles: data.profiles.map((value) => {
      if (value === null) return null
      const clean = layoutFields(value)
      if (!clean) throw Error()
      return clean
    }),
  }
}

// Only the window's geometry and styling vary by physical display. Other
// settings and live content keep their existing, single workspace identity.
export function displayWorkspace(base, { request, busy, notify, changed }) {
  let selected = null,
    pending = false,
    running,
    retry = false,
    disposed = false,
    unreachable = false
  const screens = new Map()
  const current = () => {
    const global = base.current(),
      local = selected?.document.profiles[base.state.active]
    return local ? { ...global, ...local } : global
  }
  function describe() {
    return {
      name: selected?.name || '通用布局',
      details: pending
        ? '编辑结束后切换显示器'
        : unreachable
          ? '未能识别当前屏幕'
          : selected
            ? selected.width + ' × ' + selected.height + ' · 独立保存'
            : '此屏幕使用通用布局',
      pending,
    }
  }
  async function flush(screen) {
    if (screen.saving) return
    screen.saving = true
    try {
      while (screen.next) {
        const value = screen.next
        screen.next = null
        try {
          if ((await request('display.save', { id: screen.id, value })) !== true) throw Error()
        } catch {
          notify(screen.name + ' 的布局未写入磁盘，请检查保存权限后重新保存。')
        }
      }
    } finally {
      screen.saving = false
    }
  }
  function save(screen, document) {
    const serialized = JSON.stringify(document)
    if (new TextEncoder().encode(serialized).length > 262144) return false
    screen.document = document
    screen.next = serialized
    void flush(screen)
    return true
  }
  function edit(patch) {
    if (!('frames' in patch || 'forms' in patch)) return base.edit(patch)
    if (unreachable) {
      notify('当前屏幕的布局读取失败，已暂停保存。请返回原屏幕或等待读取恢复后再试。')
      return false
    }
    if (!selected) return base.edit(patch)
    const { frames = current().frames, forms = current().forms, ...options } = patch
    const pair = layoutFields({ frames, forms })
    if (!pair) {
      notify('布局数据有误，已保留原有设置。')
      return false
    }
    const profiles = selected.document.profiles.slice()
    profiles[base.state.active] = pair
    if (Object.keys(options).length && !base.edit(options)) return false
    return save(selected, { version: 1, profiles })
  }
  function removeDisplayWidget(id) {
    for (const screen of screens.values()) {
      let dirty = false
      const profiles = screen.document.profiles.map((layout) => {
        if (!layout) return null
        const next = structuredClone(layout)
        for (const page of Object.values(next.frames)) {
          if (Object.hasOwn(page, id)) {
            delete page[id]
            dirty = true
          }
        }
        return layoutFields(next)
      })
      if (dirty) save(screen, { version: 1, profiles })
    }
  }
  function indicator() {
    const target = globalThis.document?.querySelector('#board-layers [data-display]')
    if (!target) return
    const { name, details } = describe()
    target.textContent = name + ' · ' + details
  }
  async function detect() {
    const display = await request('display.current')
    if (disposed) return
    if (
      display !== null &&
      (!idPattern.test(display?.id) ||
        typeof display.name !== 'string' ||
        !Number.isInteger(display.width) ||
        !Number.isInteger(display.height))
    )
      throw Error()
    if (display?.id === selected?.id) {
      unreachable = false
      if (selected)
        Object.assign(selected, {
          name: display.name,
          width: display.width,
          height: display.height,
        })
      pending = false
      indicator()
      return
    }
    if (busy()) {
      pending = true
      indicator()
      return
    }
    let next = null
    if (display) {
      next = screens.get(display.id)
      if (!next) {
        const content = readLayout(await request('display.load', { id: display.id }))
        if (disposed) return
        // A window can cross two monitors before a slow read resolves.
        if ((await request('display.current'))?.id !== display.id) {
          retry = true
          return
        }
        next = { id: display.id, document: content }
        screens.set(display.id, next)
      }
      Object.assign(next, { name: display.name, width: display.width, height: display.height })
    }
    if (disposed) return
    if (busy()) {
      pending = true
      indicator()
      return
    }
    unreachable = false
    selected = next
    pending = false
    changed(describe())
  }
  function checkDisplay() {
    if (disposed) return
    if (running) {
      retry = true
      return running
    }
    running = detect()
      .catch(() => {
        if (!unreachable && !disposed) notify('显示器布局读取失败，已保留上次可用布局。')
        pending = false
        unreachable = true
        indicator()
      })
      .finally(() => {
        running = null
        if (retry && !disposed) {
          retry = false
          schedule()
        }
      })
    return running
  }
  let timer, poll
  function schedule() {
    clearTimeout(timer)
    if (!disposed) timer = setTimeout(checkDisplay, 160)
  }
  function start() {
    for (const event of ['resize', 'focus', 'visibilitychange'])
      window.addEventListener(event, schedule)
    poll = setInterval(() => {
      if (!document.hidden && !running) void checkDisplay()
    }, 2200)
    window.addEventListener('pagehide', dispose, { once: true })
  }
  function dispose() {
    disposed = true
    clearTimeout(timer)
    clearInterval(poll)
    for (const event of ['resize', 'focus', 'visibilitychange'])
      window.removeEventListener(event, schedule)
  }
  return {
    ...base,
    edit,
    current,
    describe,
    checkDisplay,
    start,
    dispose,
    removeDisplayWidget,
    allProfiles: () => [
      ...base.state.profiles,
      ...[...screens.values()].flatMap((s) => s.document.profiles.filter(Boolean)),
    ],
  }
}
