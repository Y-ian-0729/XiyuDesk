import { openOrganizer } from './organize.js'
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
      method === 'workspace.load' ||
        method === 'studio.load' ||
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

// Custom glyphs keep a common inset across native and built-in apps.
function appGlyph(key) {
  const shapes = {
    home: '<rect x="5" y="5" width="10" height="10" rx="3" fill="#7cd1ff"/><rect x="17" y="5" width="10" height="10" rx="3" fill="#ffbb72"/><rect x="5" y="17" width="10" height="10" rx="3" fill="#7fe7b5"/><rect x="17" y="17" width="10" height="10" rx="3" fill="#baadff"/>',
    folder:
      '<path fill="#fff6d1" d="M3 8q0-3 3-3h6l3 3h10q4 0 4 4v11H3Z"/><path fill="#cc782e" d="M4 11h24v13H4z"/><path fill="#fff" d="M3 14q0-2 2-2h22q2 0 2 2l-1 10q0 3-3 3H7q-3 0-3-3Z"/><path d="M16 15v8m-3-3 3 3 3-3" stroke="#dc8f30" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    chat: '<path fill="#efffff" d="M15 4C7 4 2 8 2 15q0 5 5 8l-1 5 7-3h3q13 0 13-10C29 8 23 4 15 4Z"/><path d="M10 15h.1m5.5 0h.1m5.5 0h.1" stroke="#29a977" stroke-width="3.2" stroke-linecap="round"/>',
    model:
      '<path fill="#95cdfb" d="m2 20 14 8 14-8-4-2-10 6-10-6Z"/><path fill="#b2fff7" d="m2 15 14 8 14-8-4-2-10 6-10-6Z"/><path fill="white" d="m2 10 14 8 14-8-14-7Z"/>',
    music:
      '<path fill="white" d="M13 7 26 4v16.3c0 5-8.8 5.8-8.8 1.5 0-3.5 3.3-3.7 6.6-4.5v-7.2l-10 2.3v10.5c0 5.3-8.9 6-8.9 1.7 0-3.6 3.3-3.9 6.5-4.7V9q0-1.5 1.6-2Z"/>',
  }
  return (
    '<svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true">' + shapes[key] + '</svg>'
  )
}

// The centers of the untransformed buttons form a stable ruler. Integrating
// the extra width on both sides of the pointer keeps its target under it.
// No clocks or animation loops run when the pointer rests.
function dockLens(foot, strength) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const frame = document.getElementById('desktop')
  let next = null,
    dock = null,
    raf = 0
  const allowed = () => !reduced.matches && strength() > 0
  function stop() {
    cancelAnimationFrame(raf)
    next = null
    raf = 0
    if (!dock) return
    dock.removeAttribute('data-aiming')
    dock.removeAttribute('data-below')
    dock.style.removeProperty('--extend-left')
    dock.style.removeProperty('--extend-right')
    for (const item of dock.children) {
      item.removeAttribute('data-aim')
      for (const prop of ['--spread', '--scale-icon', '--rise', '--tip-gap', '--tip-x'])
        item.style.removeProperty(prop)
    }
    dock = null
  }
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi))
  const px = (n) => n.toFixed(2) + 'px'
  function draw() {
    raf = 0
    if (!next?.dock.isConnected || foot.inert || document.body.matches('.watching,.arranging')) {
      stop()
      return
    }
    const { target, clientX } = next
    dock = next.dock
    const items = [...dock.children]
    const bounds = dock.getBoundingClientRect()
    if (!items.length || !bounds.width) return stop()
    const desk = frame.getBoundingClientRect()
    const unit = bounds.width / dock.offsetWidth
    const first = items[0]
    const size = first.offsetWidth
    const step = items.length > 1 ? items[1].offsetLeft - first.offsetLeft : size
    const start = first.offsetLeft + size / 2 + dock.clientLeft
    const pointer = ((clientX - bounds.left) / unit - start) / step
    const pivot = clamp(target ? items.indexOf(target) : pointer, 0, items.length - 1)
    const chosen = Math.round(pivot)
    const roomAbove = (bounds.top - desk.top) / unit + first.offsetTop
    const gain = allowed() ? [0, 0.32, 0.62, 0.9][strength()] : 0
    const zoom = clamp((roomAbove - 5) / (size + 6), 0, gain)
    // Keep the shelf and tags within the desktop even after manual placement.
    const weights = items.map(
      (_, i) => 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, Math.abs(i - pivot) / 2.25)),
    )
    const shrink = Math.min(8, Math.max(0, step - size - 6))
    const extra = weights.map((w) => Math.max(0, zoom * size - shrink) * w)
    let sum = 0
    const centers = extra.map((w) => {
      sum += w
      return sum - w / 2
    })
    const left = Math.floor(pivot)
    const mid = centers[left] + (centers[Math.ceil(pivot)] - centers[left]) * (pivot - left)
    const availLeft = Math.max(0, (bounds.left - desk.left) / unit)
    const availRight = Math.max(0, (desk.right - bounds.right) / unit)
    // At a screen edge reduce the wave instead of pushing the intended
    // target out from under a stationary pointer. Keep room for its shadow.
    const inset = Math.max(0, first.offsetLeft - 5)
    const spread = Math.min(
      1,
      (availLeft + inset) / Math.max(1, mid),
      (availRight + inset) / Math.max(1, sum - mid),
    )
    const offset = mid * spread
    dock.setAttribute('data-aiming', '')
    dock.toggleAttribute('data-below', roomAbove < zoom * (size + 6) + 66)
    dock.style.setProperty('--extend-left', px(-Math.min(availLeft, offset)))
    dock.style.setProperty('--extend-right', px(-Math.min(availRight, sum * spread - offset)))
    for (const [i, item] of items.entries()) {
      const shift = centers[i] * spread - offset
      const focus = weights[i] * zoom * spread
      item.toggleAttribute('data-aim', i === chosen)
      item.style.setProperty('--spread', px(shift))
      item.style.setProperty('--scale-icon', (1 + focus).toFixed(4))
      item.style.setProperty('--rise', px(-focus * 6))
      if (i === chosen) {
        const x = start + step * i + shift
        const hintX = clamp(x, 126 - availLeft, bounds.width / unit + availRight - 126)
        item.style.setProperty('--tip-x', px(hintX - x))
        item.style.setProperty('--tip-gap', px(focus * (size + 6) + 13))
      }
    }
  }
  function schedule(tray, target, clientX = 0) {
    next = { dock: tray, target, clientX }
    if (!raf) raf = requestAnimationFrame(draw)
  }
  foot.addEventListener('pointermove', (e) => {
    const tray = e.target.closest('#dock')
    if (tray && !e.buttons && e.pointerType !== 'touch') schedule(tray, null, e.clientX)
  })
  foot.addEventListener('pointerout', (e) => {
    const tray = e.target.closest('#dock')
    if (tray && !tray.contains(e.relatedTarget)) stop()
  })
  foot.addEventListener('focusin', (e) => {
    const button = e.target.closest('#dock .appIcon')
    if (button?.matches(':focus-visible')) schedule(button.parentElement, button)
  })
  foot.addEventListener('focusout', (e) => {
    if (e.target.closest('#dock')) stop()
  })
  foot.addEventListener('click', (e) => {
    const button = e.target.closest('#dock .appIcon')
    if (!button) return
    stop()
    if (allowed())
      button.firstElementChild.animate(
        [{ translate: '0 0' }, { translate: '0 -10px', offset: 0.35 }, { translate: '0 0' }],
        { duration: 330, easing: 'ease-out' },
      )
  })
  foot.addEventListener('dragstart', stop)
  foot.addEventListener('pointercancel', stop)
  reduced.addEventListener('change', () => {
    if (next) schedule(next.dock, next.target, next.clientX)
  })
  window.addEventListener('resize', stop)
  window.addEventListener('blur', stop)
  return stop
}

const tools = {
  0: ['应用库', 'home', '#526a88', '#202e46'],
  1: ['项目总览', 'dsh', '#5275cd', '#3a4899'],
  2: ['导入会话', 'folder', '#ffc97b', '#df8526'],
  3: ['项目对话', 'chat', '#60dcb4', '#15966d'],
  7: ['整理桌面', 'model', '#4acedc', '#2463c4'],
  8: ['音乐', 'music', '#ff87a4', '#d73369'],
}
const defaults = Object.keys(tools)
const categories = [
  '办公学习',
  '开发工具',
  '影音创作',
  '社交通讯',
  '浏览网络',
  '游戏娱乐',
  '系统工具',
  '其他应用',
]
const standard = '汐屿工具'
const storage = 'xiyu.dock.v1'
const isWindowsId = (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
const limit = 13

export function createDesktop({ modal, notify, dismiss, icon, mark, esc, redraw, onTool }) {
  let order = defaults.slice(),
    magnify = 2,
    groups = {},
    catalog = new Map(),
    ready = !host,
    scan = null,
    scanned = false
  let dragging = null,
    view = null,
    loading = false
  const foot = document.getElementById('foot')
  const stopLens = dockLens(foot, () => magnify)
  const builtin = defaults.slice(1).map((id) => ({ id, name: tools[id][0], category: standard }))
  const title = (id) =>
    tools[id]?.[0] ?? catalog.get(id)?.name ?? (scanned ? '应用不可用' : '正在载入')
  const group = (item) => groups[item.id] ?? item.category
  const icons = new Map(),
    waiting = new Set()
  let jobs = 0
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) waiting.add(target)
      else waiting.delete(target)
    }
    pump()
  })
  // Share the icon cache with manually bound application widgets. Never pass a
  // path or command from a widget to the OS, only stable IDs in the catalog.
  function picture(id) {
    if (!icons.has(id)) {
      jobs++
      icons.set(
        id,
        request('apps.icon', { id })
          .then((src) =>
            typeof src === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(src)
              ? src
              : null,
          )
          .catch(() => null)
          .finally(() => {
            jobs--
            pump()
          }),
      )
    }
    return icons.get(id)
  }
  // Limit shell calls in flight, so starting an app never queues behind an entire grid.
  function pump() {
    while (jobs < 3 && waiting.size) {
      const el = waiting.values().next().value
      waiting.delete(el)
      observer.unobserve(el)
      const id = el.dataset.image
      if (!el.isConnected || !catalog.has(id)) continue
      picture(id).then((src) => {
        if (!el.isConnected || !src) return
        const img = new Image()
        img.alt = ''
        img.draggable = false
        img.src = src
        el.replaceChildren(img)
        el.classList.add('has-icon')
      })
    }
  }
  function observe() {
    observer.disconnect()
    waiting.clear()
    for (const el of document.querySelectorAll('[data-image]:not(.has-icon)')) observer.observe(el)
  }

  function art(id) {
    if (tools[id]) {
      const [, key, a, b] = tools[id]
      return `<span class="app-art" style="--c1:${a};--c2:${b}">${key === 'dsh' ? mark(36) : appGlyph(key)}</span>`
    }
    const hue = parseInt(id.slice(0, 4), 16) % 360
    return `<span class="app-art" style="--h:${hue}" data-image="${id}">${catalog.has(id) ? esc(Array.from(title(id))[0]) : icon('home', 22)}</span>`
  }
  function dockHTML() {
    stopLens()
    queueMicrotask(observe)
    return order
      .map(
        (id) =>
          `<button type="button" class="appIcon" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" data-app="${id}" data-dock-key="${id}" draggable="true" aria-label="${esc(title(id))}">${art(id)}</button>`,
      )
      .join('')
  }
  function update() {
    redraw()
    if (view?.panel.isConnected) view.render()
  }
  async function refresh() {
    if (scan) return scan
    loading = true
    scan = request('apps.list')
      .then((items) => {
        catalog = new Map(items.filter((a) => isWindowsId(a.id)).map((a) => [a.id, a]))
        icons.clear()
        scanned = true
      })
      .catch((e) => notify(e.message))
      .finally(() => {
        scan = null
        loading = false
        if (order.some(isWindowsId)) redraw()
        if (view?.panel.isConnected) view.render()
      })
    if (view?.panel.isConnected) view.render()
    return scan
  }
  async function start() {
    try {
      const data = host ? await request('dock.load') : JSON.parse(localStorage.getItem(storage))
      if (
        data &&
        Array.isArray(data.order) &&
        data.order.length <= limit &&
        data.order.includes('0') &&
        new Set(data.order).size === data.order.length &&
        data.order.every(
          (id) => typeof id === 'string' && (defaults.includes(id) || (host && isWindowsId(id))),
        )
      ) {
        order = data.order
        if (Number.isInteger(data.magnify) && data.magnify >= 0 && data.magnify <= 3)
          magnify = data.magnify
        if (host) groups = data.groups ?? {}
      }
    } catch {
      notify('未能读取 Dock 布局，将使用默认设置。')
    }
    ready = true
    update()
    if (host && (order.some(isWindowsId) || view?.panel.isConnected)) await refresh()
  }
  function save() {
    const state = { order, groups, magnify }
    if (host) request('dock.save', state).catch((e) => notify(e.message))
    else {
      try {
        localStorage.setItem(storage, JSON.stringify(state))
      } catch {
        notify('当前页面不允许保存布局，本次修改仅在刷新前有效。')
      }
    }
    update()
  }
  function pin(id) {
    if (!ready || id === '0') return
    const existing = order.indexOf(id)
    if (existing !== -1) order.splice(existing, 1)
    else if (order.length >= limit) return notify('Dock 最多放置 13 个图标，请先移除一个。')
    else order.push(id)
    save()
  }
  function move(id, index) {
    if (!ready || (!defaults.includes(id) && !catalog.has(id))) return
    const prev = order.indexOf(id)
    if (prev !== -1) order.splice(prev, 1)
    else if (order.length >= limit) return notify('Dock 最多放置 13 个图标，请先移除一个。')
    order.splice(index, 0, id)
    save()
  }
  async function launch(id) {
    if (id === '0') return openLibrary()
    if (id === '7') {
      if (host) return openOrganizer({ modal, openLibrary, request, icon, esc, notify, dismiss })
      return modal(
        '整理桌面',
        '请用 Windows 桌面版的 start.cmd 或 start-live.cmd 打开。可先预览分类，再勾选移动文件，并撤销上次整理。浏览器预览不会读取你的桌面。',
      )
    }
    if (defaults.includes(id)) return onTool(Number(id))
    if (await openApp(id)) dismiss()
  }

  async function ensureCatalog(force) {
    if (scan) await scan
    else if (force || !scanned) await refresh()
  }
  async function apps(force = false) {
    if (!host) return []
    await ensureCatalog(force)
    return Array.from(catalog.values(), (item) => ({
      id: item.id,
      name: item.name,
      category: group(item),
    }))
  }
  async function appIcon(id) {
    if (!host || !isWindowsId(id)) return null
    await ensureCatalog()
    return catalog.has(id) ? picture(id) : null
  }
  async function openApp(id) {
    if (!host || !isWindowsId(id)) return false
    await ensureCatalog()
    if (!catalog.has(id)) {
      notify('未找到该应用，请刷新应用库或取消固定。')
      return false
    }
    try {
      if (await request('apps.launch', { id })) return true
      notify('Windows 未能打开此应用，请刷新应用库。')
    } catch (e) {
      notify(e.message)
    }
    return false
  }

  function bindDrag(container) {
    const clear = () => {
      dragging = null
      container.querySelectorAll('.drop,.drag').forEach((el) => el.classList.remove('drag', 'drop'))
    }
    container.addEventListener('dragstart', (e) => {
      const el = e.target.closest('[data-dock-key],[data-launch]')
      if (!el || !ready) return
      dragging = el.dataset.dockKey ?? el.dataset.launch
      e.dataTransfer.setData('text/plain', dragging)
      e.dataTransfer.effectAllowed = 'move'
      el.classList.add('drag')
    })
    const target = (e) => e.target.closest('[data-dock-key],.shelf-pins,#dock')
    container.addEventListener('dragover', (e) => {
      const el = target(e)
      if (!dragging || !el) return
      e.preventDefault()
      container.querySelectorAll('.drop').forEach((node) => node.classList.remove('drop'))
      el.classList.add('drop')
    })
    container.addEventListener('drop', (e) => {
      const el = target(e)
      if (!dragging || !el) return
      e.preventDefault()
      const id = dragging
      const index = el.dataset.dockKey ? order.indexOf(el.dataset.dockKey) : order.length
      clear()
      if (index >= 0) move(id, index)
    })
    container.addEventListener('dragend', clear)
    container.addEventListener('keydown', (e) => {
      const key = e.target.closest('[data-dock-key]')?.dataset.dockKey
      if (!key || e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (
        !e.altKey &&
        e.key === 'Escape' &&
        container === foot &&
        !document.querySelector('#pop > *')
      ) {
        e.preventDefault()
        e.stopPropagation()
        e.target.blur()
        return
      }
      const prev = order.indexOf(key)
      const destination = {
        ArrowLeft: prev - 1,
        ArrowRight: prev + 1,
        Home: 0,
        End: order.length - 1,
      }[e.key]
      if (!Number.isInteger(destination) || prev < 0) return
      e.preventDefault()
      const index = Math.max(0, Math.min(order.length - 1, destination))
      if (prev === index) return
      if (e.altKey) move(key, index)
      const target = e.altKey ? key : order[index]
      container.querySelector('[data-dock-key="' + target + '"]')?.focus({ preventScroll: true })
    })
  }
  bindDrag(foot)
  bindDrag(document.getElementById('pop'))

  function openLibrary() {
    modal('应用库', '<div id="shelf"></div>')
    const panel = document.querySelector('#shelf')
    panel.innerHTML = `<div class="row shelf-toolbar"><label class="row">${icon('search', 19)}
      <input id="shelf-find" type="search" placeholder="搜索应用或分类" aria-label="搜索应用或分类" maxlength="128">
      </label>${host ? '<button class="chip" data-refresh>' + icon('reset', 18) + '刷新应用</button>' : ''}
      <button class="btn cta" data-tidy>${icon('model', 18)}整理桌面</button></div>
      <div class="shelf-dock">
      <div class="row sb"><b>我的 Dock <span class="muted small" data-pin-count></span></b>
      <span class="small muted">拖动图标排序 · 方向键选择 · Alt + ← / → 调序</span>
      <label class="shelf-lens">悬停放大<select aria-label="Dock 悬停放大" data-dock-lens title="系统启用减少动态效果时自动关闭">
        <option value="0">关闭</option><option value="1">轻微</option>
        <option value="2">标准</option><option value="3">增强</option>
      </select></label>
      <button class="textbtn" data-reset>${icon('reset', 16)}恢复默认</button></div>
      <div class="shelf-pins row"></div></div>
      <div class="shelf-content"><nav aria-label="应用分类"></nav>
      <div class="shelf-list"></div></div>
      <div class="row muted small shelf-info">${icon('shield', 17)}
      ${host ? '应用由 Windows 在本机打开，分类和固定设置仅保存在本机。' : '浏览器仅提供汐屿工具。使用 start.cmd 启动桌面版，可管理 Windows 应用和整理文件。'}
      <span class="grow"></span><span data-result role="status"></span></div>`
    const $ = (selector) => panel.querySelector(selector)
    const list = $('.shelf-list')
    const search = $('#shelf-find')
    let active = '全部应用'
    let names = []
    function render(reset = false) {
      if (!panel.isConnected) return
      const y = reset ? 0 : list.scrollTop
      const all = [...builtin, ...catalog.values()]
      const query = search.value.trim().toLocaleLowerCase()
      const filters = new Map([
        ['全部应用', all],
        ['已固定', order.map((id) => all.find((a) => a.id === id)).filter(Boolean)],
      ])
      names = [...new Set([...categories, ...Object.values(groups)])]
      for (const label of [standard, ...names]) {
        const matches = all.filter((a) => group(a) === label)
        if (matches.length) filters.set(label, matches)
      }
      if (!filters.has(active)) active = '全部应用'
      const filtered = filters
        .get(active)
        .filter((a) => (a.name + ' ' + group(a)).toLocaleLowerCase().includes(query))
      $('[data-pin-count]').textContent = order.length + ' / ' + limit
      $('[data-dock-lens]').value = String(magnify)
      $('[data-dock-lens]').disabled = !ready
      if (host) $('[data-refresh]').disabled = loading || !ready
      $('.shelf-pins').innerHTML = order
        .map((id) => {
          const label = esc(title(id))
          return `<div><button class="shelf-item" aria-label="${label}" title="${label}" data-dock-key="${id}" draggable="true">${art(id)}</button>
          ${id === '0' ? '' : `<button class="shelf-remove" data-pin="${id}" aria-label="移除 ${label}" title="取消固定">${icon('x', 13)}</button>`}</div>`
        })
        .join('')
      $('nav').innerHTML = [...filters]
        .map(
          ([label, items]) =>
            `<button class="row sb" data-group="${esc(label)}" aria-pressed="${active === label}"><span>${esc(label)}</span><small>${items.length}</small></button>`,
        )
        .join('')
      $('[data-result]').textContent = loading ? '正在扫描本机应用…' : filtered.length + ' 个应用'
      list.innerHTML =
        filtered
          .map((item) => {
            const { id } = item
            const name = esc(item.name)
            const pinned = order.includes(id)
            const label = esc(group(item))
            const chooser = defaults.includes(id)
              ? `<span class="shelf-category">${label}</span>`
              : `<label class="shelf-category"><span>${label}</span>${icon('down', 12)}
            <select aria-label="${name} 的分类" data-classify="${id}">${names.map((n, k) => '<option value="' + k + '" ' + (n === group(item) ? 'selected' : '') + '>' + esc(n) + '</option>').join('')}
            <option value="new">新建分类…</option><option value="auto">恢复自动分类</option></select></label>`
            return `<div class="shelf-tile"><button class="shelf-launch" data-launch="${id}" draggable="true" title="打开 ${name}">
          ${art(id)}<span class="shelf-name">${name}</span></button>
          <button class="shelf-pin" data-pin="${id}" aria-pressed="${pinned}" aria-label="${pinned ? '取消固定' : '固定'} ${name}" title="${pinned ? '取消固定' : '固定到 Dock'}">${icon(pinned ? 'check' : 'plus', 15, 2.3)}</button>
          ${chooser}</div>`
          })
          .join('') || '<div class="shelf-empty">没有匹配的应用</div>'
      list.scrollTop = y
      observe()
    }
    function custom(id) {
      const box = document.createElement('div')
      box.className = 'shelf-custom row'
      box.innerHTML =
        '<input maxlength="16" placeholder="分类名称，最多 16 个字" aria-label="新分类名称"><button class="btn cta">确定</button><button class="btn" data-cancel>取消</button>'
      $('.shelf-toolbar').hidden = true
      panel.prepend(box)
      const input = box.querySelector('input')
      function finish(cancel) {
        const name = input.value.trim()
        if (!cancel && (!name || ['全部应用', '已固定', standard].includes(name)))
          return notify('请输入有效的新分类名称。')
        $('.shelf-toolbar').hidden = false
        box.remove()
        if (!cancel) {
          groups[id] = name
          save()
        } else render()
      }
      input.addEventListener('keydown', (e) => {
        if (e.isComposing) return
        if (e.key === 'Enter') {
          e.preventDefault()
          finish(false)
        }
        if (e.key === 'Escape') {
          e.stopPropagation()
          finish(true)
        }
      })
      box.querySelector('.cta').onclick = () => finish(false)
      box.querySelector('[data-cancel]').onclick = () => finish(true)
      input.focus()
    }
    panel.addEventListener('change', (e) => {
      if (e.target === $('[data-dock-lens]') && ready) {
        if (e.target.selectedIndex < 0) return
        magnify = e.target.selectedIndex
        save()
        return
      }
      const id = e.target.dataset.classify
      if (!id || !catalog.has(id) || !ready) return
      if (e.target.value === 'new') {
        if (!$('.shelf-custom')) custom(id)
        render()
        return
      }
      if (e.target.value === 'auto') delete groups[id]
      else groups[id] = names[Number(e.target.value)]
      save()
    })
    panel.addEventListener('click', (e) => {
      const b = e.target.closest('button')
      if (!b || b.disabled) return
      e.stopPropagation()
      const d = b.dataset
      if (d.group !== undefined) {
        active = d.group
        return render(true)
      }
      if (d.refresh !== undefined) return void refresh()
      if (d.tidy !== undefined) return void launch('7')
      if (d.reset !== undefined && ready) {
        order = defaults.slice()
        magnify = 2
        save()
        return
      }
      if (d.pin !== undefined) return pin(d.pin)
      if (d.launch !== undefined) return void launch(d.launch)
      if (d.dockKey !== undefined && d.dockKey !== '0') return void launch(d.dockKey)
    })
    search.addEventListener('input', () => {
      active = '全部应用'
      render(true)
    })
    view = { panel, render }
    render()
    if (host && ready && !scanned) void refresh()
    search.focus()
  }
  return { start, dockHTML, launch, apps, appIcon, openApp }
}
