import { layoutFields, encodeLook, decodeLook, validPresets } from './workspace.js'
import { validSwitches } from './conditions.js'

const idPattern = /^[a-f0-9]{64}$/
export function readLayout(text) {
  if (text === null) return { version: 1, profiles: [null, null, null] }
  if (typeof text !== 'string' || text.length > 262144) throw Error()
  const data = JSON.parse(text)
  if (
    data?.version !== 1 ||
    !Array.isArray(data.profiles) ||
    data.profiles.length !== 3 ||
    Object.keys(data).some(
      (k) => !['version', 'profiles', 'active', 'looks', 'switches'].includes(k),
    ) ||
    ('active' in data && ![0, 1, 2].includes(data.active)) ||
    ('switches' in data && !validSwitches(data.switches)) ||
    ('looks' in data &&
      (!Array.isArray(data.looks) ||
        data.looks.length !== 3 ||
        data.looks.some((look) => look !== null && !decodeLook(look))))
  )
    throw Error()
  return {
    ...data,
    profiles: data.profiles.map((value) => {
      if (value === null) return null
      const clean = layoutFields(value)
      if (!clean) throw Error()
      return clean
    }),
  }
}

// Display files contain page layouts, visual options, rule conditions and active preset only.
// Shared documents such as notes and project data stay outside this store.
export function displayWorkspace(base, { request, busy, notify, changed, modeChanged }) {
  let selected = null,
    pending = false,
    running,
    retry = false,
    disposed = false,
    unreachable = false
  const screens = new Map()
  let epoch = 0,
    leaderKnown = false
  const state = new Proxy(base.state, {
    get(target, key) {
      if (key === 'active') return selected?.document.active ?? target.active
      if (key === 'switches' && selected) return selected.document[key]
      return target[key]
    },
  })
  const current = (index = state.active) => {
    if (!selected) return base.current(index)
    const local = selected.document
    return { ...base.current(index), ...decodeLook(local.looks?.[index]), ...local.profiles[index] }
  }
  function describe() {
    return {
      name: selected?.name || '通用布局',
      details: pending
        ? '编辑结束后切换显示器'
        : unreachable
          ? '未能识别当前屏幕'
          : selected
            ? selected.width +
              ' × ' +
              selected.height +
              (selected.multi
                ? selected.leader
                  ? ' · 多屏主窗口'
                  : ' · 独立工作台'
                : ' · 独立保存')
            : '此屏幕使用通用布局',
      pending,
      epoch,
      multi: selected?.multi === true,
      leader: leaderKnown,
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
          screen.lastOK = true
        } catch (error) {
          screen.lastOK = false
          notify(
            screen.name +
              (error?.message?.includes('其他窗口')
                ? ' 的布局已被其他窗口更新，请重新加载。'
                : ' 的布局未写入磁盘，请检查保存权限后重新保存。'),
          )
        }
      }
    } finally {
      screen.saving = false
    }
  }
  function save(screen, document) {
    const serialized = JSON.stringify(document)
    if (new TextEncoder().encode(serialized).length > 262144) {
      notify('屏幕布局超出 256 KiB，请减少组件或效果后再试。')
      return false
    }
    screen.document = document
    screen.next = serialized
    if (!screen.saving) screen.flushing = flush(screen)
    return true
  }
  async function whenSaved() {
    const screen = selected
    if (!screen) return !unreachable && base.whenSaved()
    await screen.flushing
    return screen.lastOK !== false
  }
  async function restorePresets(data) {
    if (!writable() || !validPresets(data)) return false
    const screen = selected
    if (!screen) return base.restorePresets(data)
    screen.restoring = true
    try {
      await screen.flushing
      if (selected !== screen || pending || disposed) return false
      const { profiles, switches, active } = data
      const next = readLayout(
        JSON.stringify({
          ...screen.document,
          active,
          switches,
          looks: profiles.map(encodeLook),
          profiles: profiles.map(({ frames, forms }) => ({ frames, forms })),
        }),
      )
      const value = JSON.stringify(next)
      if (
        new TextEncoder().encode(value).length > 262144 ||
        (await request('display.save', { id: screen.id, value })) !== true
      )
        return false
      screen.document = next
      screen.lastOK = true
      return true
    } catch {
      return false
    } finally {
      screen.restoring = false
    }
  }
  function writable() {
    if (selected?.restoring) return false
    if (!unreachable) return true
    notify('当前屏幕的布局读取失败，已暂停保存。请返回原屏幕或等待读取恢复后再试。')
    return false
  }
  function update(patch) {
    if (!('active' in patch || 'switches' in patch)) return base.update(patch)
    if (!writable()) return false
    if (!selected) return base.update(patch)
    const { active = state.active, switches, ...shared } = patch
    if (![0, 1, 2].includes(active) || (switches !== undefined && !validSwitches(switches)))
      return false
    if (Object.keys(shared).length && !base.update(shared)) return false
    const next = { ...selected.document, active }
    if (switches !== undefined) next.switches = structuredClone(switches)
    return save(selected, next)
  }
  function edit(patch, index = state.active) {
    if (!writable()) return false
    if (!selected) return base.edit(patch, index)
    const style = { ...current(index), ...patch }
    const { frames, forms } = style
    const pair = layoutFields({ frames, forms })
    const look = encodeLook(style)
    if (!pair || !look) {
      notify('布局数据有误，已保留原有设置。')
      return false
    }
    const next = { ...selected.document, profiles: selected.document.profiles.slice() }
    if ('frames' in patch || 'forms' in patch) next.profiles[index] = pair
    if (Object.keys(patch).some((k) => k !== 'frames' && k !== 'forms')) {
      next.looks = next.looks?.slice() ?? [null, null, null]
      next.looks[index] = look
    }
    return save(selected, next)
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
      if (dirty) save(screen, { ...screen.document, profiles })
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
    const multi = display?.multi === true,
      leader = display?.leader !== false
    leaderKnown = leader
    if (multi || selected?.multi)
      for (const id of screens.keys()) if (id !== selected?.id) screens.delete(id)
    if (display?.id === selected?.id) {
      const oldMode = selected?.multi
      unreachable = false
      if (selected)
        Object.assign(selected, {
          name: display.name,
          multi,
          leader,
          width: display.width,
          height: display.height,
        })
      pending = false
      if (oldMode !== selected?.multi) modeChanged?.()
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
      Object.assign(next, {
        name: display.name,
        multi,
        leader,
        width: display.width,
        height: display.height,
      })
    }
    if (disposed) return
    if (busy()) {
      pending = true
      indicator()
      return
    }
    unreachable = false
    if (multi || selected?.multi) screens.delete(selected?.id)
    selected = next
    epoch++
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
  function message({ data }) {
    if (data?.type === 'xiyu.displays') schedule()
    if (data?.type !== 'xiyu.updated') return
    if (data.method === 'display.save') {
      if (data.id !== selected?.id) screens.delete(data.id)
      return
    }
    if (
      selected?.multi &&
      !(
        data.method === 'widgets.save' && document.documentElement.hasAttribute('data-shared-cards')
      ) &&
      ['studio.save', 'widgets.save', 'personal.save', 'market.save'].includes(data.method)
    ) {
      notify('其他屏幕已修改共用内容。请先保存本屏布局，再从托盘重新加载以查看最新内容。')
    }
  }
  function start() {
    window.chrome?.webview?.addEventListener('message', message)
    for (const event of ['resize', 'focus', 'visibilitychange'])
      window.addEventListener(event, schedule)
    poll = setInterval(() => {
      if (!document.hidden && !running) void checkDisplay()
    }, 2200)
    window.addEventListener('pagehide', dispose, { once: true })
  }
  function dispose() {
    disposed = true
    window.chrome?.webview?.removeEventListener?.('message', message)
    clearTimeout(timer)
    clearInterval(poll)
    for (const event of ['resize', 'focus', 'visibilitychange'])
      window.removeEventListener(event, schedule)
  }
  return {
    ...base,
    state,
    readyToLeave: () =>
      base.readyToLeave?.() &&
      !unreachable &&
      !pending &&
      [...screens.values()].every(
        (s) => !s.saving && !s.restoring && !s.next && s.lastOK !== false,
      ),
    whenSaved,
    restorePresets,
    update,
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
