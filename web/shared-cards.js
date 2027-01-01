import { observeWidgetStore, widgetDocument } from './widget-store.js'

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Merge only the portions that have independent edit identities. Never guess
// which text a user meant to keep after two edits to the same page or task.
export function mergeCards(base, local, remote, choice) {
  const conflicts = new Set()
  function conflict(label, l, r) {
    conflicts.add(label)
    return choice === 'local' ? l : r
  }
  function take(label, b, l, r, merge) {
    if (equal(l, b) || equal(l, r)) return r
    if (equal(r, b)) return l
    if (merge) return merge(b, l, r)
    return conflict(label, l, r)
  }
  function notes(b, l, r) {
    const valid = (value) =>
      value === undefined ||
      (Array.isArray(value?.pages) &&
        value.pages.length <= 3 &&
        value.pages.every((s) => typeof s === 'string' && s.length <= 1500))
    if (!l || !r || ![b, l, r].every(valid)) return conflict('便签', l, r)
    const page = (data, i) => data?.pages?.[i] ?? ''
    const pages = [0, 1, 2].map((i) =>
      take('便签第 ' + (i + 1) + ' 页', page(b, i), page(l, i), page(r, i)),
    )
    return { ...r, pages, index: l.index ?? r.index ?? 0 }
  }
  function tasks(b, l, r) {
    const keyed = (v) =>
      v?.version === 1 &&
      Array.isArray(v.items) &&
      v.items.every((item) => typeof item?.id === 'string' && item.id) &&
      new Set(v.items.map((row) => row.id)).size === v.items.length
    if (!keyed(l) || !keyed(r) || (b !== undefined && !keyed(b))) return conflict('待办清单', l, r)
    const [before, left, right] = [b, l, r].map(
      (v) => new Map(v?.items.map((row) => [row.id, row])),
    )
    const ids = new Set([...left.keys(), ...right.keys()])
    const items = []
    for (const id of ids) {
      const value = take('同一条待办', before.get(id), left.get(id), right.get(id))
      if (value) items.push(value)
    }
    if (items.length > 60) return conflict('待办数量超限，需选用整份清单', l, r)
    return { ...r, items }
  }
  const merged = { version: 1 }
  for (const [key, name, merge] of [
    ['notes', '便签', notes],
    ['tasks', '待办', tasks],
    ['countdown', '倒数日'],
    ['weather', '天气设置'],
  ]) {
    const value = take(name, base[key], local[key], remote[key], merge)
    if (value !== undefined) merged[key] = value
  }
  return { merged, conflicts: [...conflicts] }
}

export function mount({ panel, notify }) {
  let port,
    stopped = false,
    waiting = false,
    conflict,
    choice,
    armed
  const root = document.documentElement
  root.setAttribute('data-shared-cards', '')
  panel.innerHTML = `<p class="component-note">便签、待办、日历上的待办标记和倒数日会自动更新。翻页和筛选各自独立。</p>
  <p role="status" data-share-state></p>
  <div data-share-conflict hidden><p class="component-note"></p>
    <button class="component-btn" type="button" data-keep="remote">采用已保存内容</button>
    <button class="component-btn" type="button" data-keep="local">保留本窗修改</button>
  </div>
  <button class="component-btn" type="button" data-share-refresh>检查更新</button>`
  const $ = (s) => panel.querySelector(s)
  const state = $('[data-share-state]'),
    warning = $('[data-share-conflict]'),
    refresh = $('[data-share-refresh]')
  const name = (key) => (key === 'remote' ? '采用已保存内容' : '保留本窗修改')
  function reset() {
    conflict = null
    choice = null
    armed = null
    warning.hidden = true
    for (const btn of warning.querySelectorAll('button')) btn.textContent = name(btn.dataset.keep)
  }
  function offer(remote, value, labels) {
    const warn = !conflict
    reset()
    conflict = { remote, value }
    warning.hidden = false
    warning.querySelector('p').textContent =
      labels.join('、') + '在两边都有改动。请先复制要保留的内容，再选择冲突项版本。'
    state.textContent = '冲突未解决，未覆盖任何一方。'
    if (warn) notify('跨屏编辑冲突。请打开「跨屏工作台 → 共享卡片」处理，本窗修改暂未保存。')
  }
  async function reconcile({ storage, value, previous, safe, saving }) {
    const remote = await storage.read()
    if (stopped)
      return !saving && remote === previous ? { stored: previous } : { message: '待同步' }
    const doc = widgetDocument(remote)
    const accept = remote === conflict?.remote && value === conflict?.value ? choice : null
    const { merged, conflicts } = mergeCards(
      widgetDocument(previous),
      widgetDocument(value),
      doc,
      accept,
    )
    waiting = false
    if (conflicts.length && !accept) {
      if (conflict?.remote !== remote || conflict?.value !== value) offer(remote, value, conflicts)
      return { message: '需处理冲突' }
    }
    reset()
    if (!safe(merged)) {
      waiting = true
      state.textContent = '当前组件正在编辑，结束后再同步。'
      return { message: saving ? '待保存' : '待同步' }
    }
    let stored = remote
    if (saving && !equal(merged, doc)) {
      stored = JSON.stringify(merged)
      widgetDocument(stored)
      if ((await storage.write(stored)) !== true) throw Error()
    }
    if (!stopped)
      state.textContent = '已同步 · ' + new Date().toLocaleTimeString('zh-CN', { hour12: false })
    return { stored }
  }
  async function exchange(job) {
    try {
      // The browser lock serializes the read/merge/write operation across
      // windows. Windows also checks the native document revision on write.
      return await (navigator.locks?.request
        ? navigator.locks.request('xiyu.widgets.v1', () => reconcile(job))
        : reconcile(job))
    } catch {
      if (!stopped) state.textContent = '同步暂不可用，保留本窗内容。请稍后检查更新。'
      return { message: job.saving ? '未保存' : '待同步' }
    }
  }
  const pull = () => {
    if (!stopped) port?.pull()
  }
  function resume() {
    if (waiting)
      queueMicrotask(() => {
        if (waiting) pull()
      })
  }
  function disk(event) {
    if (
      event.storageArea === localStorage &&
      event.key === 'xiyu.widgets.v1' &&
      event.newValue !== null
    )
      pull()
  }
  function host({ data }) {
    if (data?.type === 'xiyu.updated' && data.method === 'widgets.save') pull()
  }
  refresh.onclick = () => pull()
  warning.onclick = (e) => {
    const selected = e.target.closest('[data-keep]')?.dataset.keep
    if (!selected || !conflict) return
    if (armed !== selected) {
      armed = selected
      for (const btn of warning.querySelectorAll('button'))
        btn.textContent = (btn.dataset.keep === armed ? '确认' : '') + name(btn.dataset.keep)
      return
    }
    choice = selected
    armed = null
    pull()
  }
  state.textContent = '等待打开便签、待办、日历或倒数日。'
  const off = observeWidgetStore((api) => {
    port = api
    refresh.disabled = api.locked
    if (api.locked) {
      state.textContent = '本地数据无法读取，已保留原文件。'
      return
    }
    api.connect(exchange)
    pull()
  })
  const events = ['focusout', 'click', 'keyup', 'submit']
  for (const type of events) window.addEventListener(type, resume, true)
  window.addEventListener('storage', disk)
  window.addEventListener('focus', pull)
  const bridge = window.chrome?.webview
  bridge?.addEventListener('message', host)
  return () => {
    stopped = true
    off()
    port?.connect(null)
    for (const type of events) window.removeEventListener(type, resume, true)
    window.removeEventListener('storage', disk)
    window.removeEventListener('focus', pull)
    bridge?.removeEventListener?.('message', host)
    root.removeAttribute('data-shared-cards')
    panel.replaceChildren()
  }
}
