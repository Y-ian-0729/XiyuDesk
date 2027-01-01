import * as activity from './modules.js'
activity.registerCalls?.('dock', 'apps')
import { request, canSync as host } from './desktop.js'
import { installed } from './packs.js'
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
function dockLens(foot, strength, listen) {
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
  function draw(...args) {
    return activity.measuring ? activity.measure('dock', drawNow, args) : drawNow(...args)
  }
  function drawNow() {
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
  listen(foot, 'pointermove', (e) => {
    const tray = e.target.closest('#dock')
    if (tray && !e.buttons && e.pointerType !== 'touch') schedule(tray, null, e.clientX)
  })
  listen(foot, 'pointerout', (e) => {
    const tray = e.target.closest('#dock')
    if (tray && !tray.contains(e.relatedTarget)) stop()
  })
  listen(foot, 'focusin', (e) => {
    const button = e.target.closest('#dock .appIcon')
    if (button?.matches(':focus-visible')) schedule(button.parentElement, button)
  })
  listen(foot, 'focusout', (e) => {
    if (e.target.closest('#dock')) stop()
  })
  listen(foot, 'click', (e) => {
    const button = e.target.closest('#dock .appIcon')
    if (!button) return
    stop()
    if (allowed())
      button.firstElementChild.animate(
        [{ translate: '0 0' }, { translate: '0 -10px', offset: 0.35 }, { translate: '0 0' }],
        { duration: 330, easing: 'ease-out' },
      )
  })
  listen(foot, 'dragstart', stop)
  listen(foot, 'pointercancel', stop)
  listen(reduced, 'change', () => {
    if (next) schedule(next.dock, next.target, next.clientX)
  })
  listen(window, 'resize', stop)
  listen(window, 'blur', stop)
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
const available = (id) =>
  id === '8'
    ? installed('music')
    : id === '2'
      ? installed('archive')
      : id === '7'
        ? installed('organizer')
        : true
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

export function createDesktop({
  modal,
  notify: report,
  dismiss,
  icon,
  mark,
  esc,
  redraw,
  onTool,
  organize,
}) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const listen = (target, type, handler) => target.addEventListener(type, handler, { signal })
  const notify = (...args) => {
    if (!signal.aborted) report(...args)
  }
  const dock = installed('dock'),
    library = installed('apps')
  const heading = library ? '应用库' : '管理 Dock'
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
  const stopLens = dock ? dockLens(foot, () => magnify, listen) : null
  const builtin = defaults
    .slice(1)
    .filter(available)
    .map((id) => ({ id, name: tools[id][0], category: standard }))
  const title = (id) =>
    id === '0'
      ? heading
      : (tools[id]?.[0] ?? catalog.get(id)?.name ?? (scanned ? '应用不可用' : '正在载入'))
  const group = (item) => (library && groups[item.id]) || item.category
  const icons = new Map(),
    inflight = new Map(),
    waiting = new Set()
  let retained = 0
  const mode = () => document.documentElement.dataset.performance
  const overscan = () => ({ lean: 1, smooth: 3, studio: 4 })[mode()] ?? 2
  function resetIcons() {
    icons.clear()
    inflight.clear()
    retained = 0
  }
  function trimIcons() {
    const slots = { lean: 32, smooth: 96, studio: 128 }[mode()] ?? 64
    while (icons.size > slots || retained > slots * 8192) {
      const key = icons.keys().next().value
      retained -= (icons.get(key)?.length || 0) * 2
      icons.delete(key)
    }
  }
  listen(window, 'xiyu:performance', trimIcons)
  let jobs = 0
  const observer = new IntersectionObserver((entries) => {
    if (signal.aborted) return
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && target.isConnected) waiting.add(target)
      else waiting.delete(target)
    }
    pump()
  })
  // Share the icon cache with manually bound application widgets. Never pass a
  // path or command from a widget to the OS, only stable IDs in the catalog.
  function picture(id) {
    if (icons.has(id)) {
      const hit = icons.get(id)
      icons.delete(id)
      icons.set(id, hit)
      return Promise.resolve(hit)
    }
    if (inflight.has(id)) return inflight.get(id)
    jobs++
    const pending = request('apps.icon', { id })
      .then((src) =>
        typeof src === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(src)
          ? src
          : null,
      )
      .catch(() => null)
      .then((src) => {
        if (signal.aborted || inflight.get(id) !== pending) return null
        inflight.delete(id)
        icons.set(id, src)
        retained += (src?.length || 0) * 2
        trimIcons()
        return src
      })
      .finally(() => {
        jobs--
        pump()
      })
    inflight.set(id, pending)
    return pending
  }
  // Limit shell calls in flight, so starting an app never queues behind an entire grid.
  function pump() {
    if (signal.aborted) return
    while (jobs < 3 && waiting.size) {
      const el = waiting.values().next().value
      waiting.delete(el)
      observer.unobserve(el)
      const id = el.dataset.image
      if (!el.isConnected || !catalog.has(id)) continue
      picture(id).then((src) => {
        if (signal.aborted || !el.isConnected || !src) return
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
    if (signal.aborted) return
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
  function dockHTML(...args) {
    return activity.measuring ? activity.measure('dock', dockHTMLNow, args) : dockHTMLNow(...args)
  }
  function dockHTMLNow() {
    if (signal.aborted) return ''
    stopLens()
    queueMicrotask(observe)
    return order
      .filter(available)
      .map(
        (id) =>
          `<button type="button" class="appIcon" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" data-app="${id}" data-dock-key="${id}" draggable="true" aria-label="${esc(title(id))}">${art(id)}</button>`,
      )
      .join('')
  }
  function update() {
    if (signal.aborted) return
    redraw()
    if (view?.panel.isConnected) view.render()
  }
  async function refresh() {
    if (signal.aborted) return
    if (scan) return scan
    loading = true
    scan = request('apps.list')
      .then((items) => {
        if (signal.aborted) return
        catalog = new Map(items.filter((a) => isWindowsId(a.id)).map((a) => [a.id, a]))
        resetIcons()
        scanned = true
      })
      .catch((e) => notify(e.message))
      .finally(() => {
        scan = null
        loading = false
        if (signal.aborted) return
        if (dock && order.some(isWindowsId)) redraw()
        if (view?.panel.isConnected) view.render()
      })
    if (view?.panel.isConnected) view.render()
    return scan
  }
  async function start() {
    if (signal.aborted) return
    try {
      const data = host ? await request('dock.load') : JSON.parse(localStorage.getItem(storage))
      if (signal.aborted) return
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
    if (signal.aborted) return
    ready = true
    update()
    if (host && ((dock && order.some(isWindowsId)) || view?.panel.isConnected)) await refresh()
  }
  function save() {
    if (signal.aborted) return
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
    if (signal.aborted || !available(id)) return
    if (id === '0') return openLibrary()
    if (id === '7') return organize()
    if (defaults.includes(id)) return onTool(Number(id))
    if ((await openApp(id)) && !signal.aborted) dismiss()
  }

  async function ensureCatalog(force) {
    if (scan) await scan
    else if (force || !scanned) await refresh()
  }
  async function apps(force = false) {
    if (!host || signal.aborted) return []
    await ensureCatalog(force)
    return Array.from(catalog.values(), (item) => ({
      id: item.id,
      name: item.name,
      category: group(item),
    }))
  }
  async function appIcon(id) {
    if (signal.aborted || !host || !isWindowsId(id)) return null
    await ensureCatalog()
    return catalog.has(id) ? picture(id) : null
  }
  async function openApp(id) {
    if (signal.aborted || !host || !isWindowsId(id)) return false
    await ensureCatalog()
    if (signal.aborted) return false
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
    signal.addEventListener('abort', clear, { once: true })
    listen(container, 'dragstart', (e) => {
      const el = e.target.closest('[data-dock-key],[data-launch]')
      if (!el || !ready) return
      dragging = el.dataset.dockKey ?? el.dataset.launch
      e.dataTransfer.setData('text/plain', dragging)
      e.dataTransfer.effectAllowed = 'move'
      el.classList.add('drag')
    })
    const target = (e) => e.target.closest('[data-dock-key],.shelf-pins,#dock')
    listen(container, 'dragover', (e) => {
      const el = target(e)
      if (!dragging || !el) return
      e.preventDefault()
      container.querySelectorAll('.drop').forEach((node) => node.classList.remove('drop'))
      el.classList.add('drop')
    })
    listen(container, 'drop', (e) => {
      const el = target(e)
      if (!dragging || !el) return
      e.preventDefault()
      const id = dragging
      const index = el.dataset.dockKey ? order.indexOf(el.dataset.dockKey) : order.length
      clear()
      if (index >= 0) move(id, index)
    })
    listen(container, 'dragend', clear)
    listen(container, 'keydown', (e) => {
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
  if (dock) {
    bindDrag(foot)
    bindDrag(document.getElementById('pop'))
  }

  function openLibrary() {
    modal(heading, '<div id="shelf"></div>')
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
      ${host ? '应用由 Windows 在本机打开，设置仅保存在本机。' : '浏览器仅提供汐屿工具。使用 start.cmd 启动桌面版，可使用 Windows 应用。'}
      <span class="grow"></span><span data-result role="status"></span></div>`
    const $ = (selector) => panel.querySelector(selector)
    if (!installed('organizer')) $('[data-tidy]').remove()
    if (!dock) $('.shelf-dock').remove()
    const list = $('.shelf-list')
    const search = $('#shelf-find')
    let active = '全部应用'
    let names = []
    function render(...args) {
      return activity.measuring ? activity.measure('apps', renderNow, args) : renderNow(...args)
    }
    function renderNow(reset = false) {
      if (!panel.isConnected) return
      const y = reset ? 0 : list.scrollTop
      const all = [...builtin, ...catalog.values()]
      const query = search.value.trim().toLocaleLowerCase()
      const filters = new Map([
        ['全部应用', all],
        ['已固定', order.map((id) => all.find((a) => a.id === id)).filter(Boolean)],
      ])
      if (!dock) filters.delete('已固定')
      names = [...new Set([...categories, ...(library ? Object.values(groups) : [])])]
      for (const label of [standard, ...names]) {
        const matches = all.filter((a) => group(a) === label)
        if (matches.length) filters.set(label, matches)
      }
      if (!filters.has(active)) active = '全部应用'
      const filtered = filters
        .get(active)
        .filter((a) => (a.name + ' ' + group(a)).toLocaleLowerCase().includes(query))
      if (host) $('[data-refresh]').disabled = loading || !ready
      if (dock) {
        const visiblePins = order.filter(available).length
        $('[data-pin-count]').textContent =
          visiblePins +
          ' / ' +
          limit +
          (order.length > visiblePins
            ? ' · 已保留 ' + (order.length - visiblePins) + ' 个位置'
            : '')
        $('[data-dock-lens]').value = String(magnify)
        $('[data-dock-lens]').disabled = !ready
        $('.shelf-pins').innerHTML = order
          .filter(available)
          .map((id) => {
            const label = esc(title(id))
            return `<div><button class="shelf-item" aria-label="${label}" title="${label}" data-dock-key="${id}" draggable="true">${art(id)}</button>
          ${id === '0' ? '' : `<button class="shelf-remove" data-pin="${id}" aria-label="移除 ${label}" title="取消固定">${icon('x', 13)}</button>`}</div>`
          })
          .join('')
      }
      $('nav').innerHTML = [...filters]
        .map(
          ([label, items]) =>
            `<button class="row sb" data-group="${esc(label)}" aria-pressed="${active === label}"><span>${esc(label)}</span><small>${items.length}</small></button>`,
        )
        .join('')
      $('[data-result]').textContent = loading ? '正在扫描本机应用…' : filtered.length + ' 个应用'
      list.replaceChildren()
      tiles.clear()
      matches = filtered
      const style = getComputedStyle(list)
      columns = style.gridTemplateColumns.split(' ').length
      step = parseFloat(style.gridAutoRows) + parseFloat(style.rowGap)
      virtual = matches.length > 50 && columns > 0 && step > 0
      list.style.gridTemplateRows = virtual
        ? 'repeat(' + Math.ceil(matches.length / columns) + ', ' + style.gridAutoRows + ')'
        : ''
      if (!matches.length) list.innerHTML = '<div class="shelf-empty">没有匹配的应用</div>'
      list.scrollTop = y
      paintRows()
      observe()
    }
    // Maintain the same grid geometry as the full list. Scroll only mounts
    // nearby rows and keeps the current keyboard or drag target alive.
    let matches = [],
      columns,
      step,
      virtual
    const tiles = new Map()
    list.style.overflowAnchor = 'none'
    list.addEventListener(
      'scroll',
      () => {
        if (virtual && panel.isConnected) paintRows()
      },
      { passive: true },
    )
    function paintRows() {
      const padding = overscan()
      const start = virtual ? Math.max(0, Math.floor(list.scrollTop / step) - padding) * columns : 0
      const end = virtual
        ? Math.min(
            matches.length,
            (Math.ceil((list.scrollTop + list.clientHeight) / step) + padding) * columns,
          )
        : matches.length
      for (const [i, el] of tiles) {
        if (
          (i >= start && i < end) ||
          el.contains(document.activeElement) ||
          matches[i].id === dragging
        )
          continue
        const art = el.querySelector('[data-image]')
        if (art) {
          waiting.delete(art)
          observer.unobserve(art)
        }
        el.remove()
        tiles.delete(i)
      }
      let next = list.firstElementChild
      for (let i = start; i < end; i++) {
        if (tiles.has(i)) continue
        const el = document.createElement('div')
        el.className = 'shelf-tile'
        el.innerHTML = tile(matches[i])
        if (virtual) {
          el.style.gridRowStart = 1 + Math.floor(i / columns)
          el.style.gridColumnStart = 1 + (i % columns)
        }
        while (next && Number(next.dataset.index) < i) next = next.nextElementSibling
        el.dataset.index = i
        list.insertBefore(el, next)
        tiles.set(i, el)
        const art = el.querySelector('[data-image]')
        if (art) observer.observe(art)
      }
    }
    function tile(item) {
      const { id } = item
      const name = esc(item.name)
      const pinned = order.includes(id)
      const label = esc(group(item))
      const chooser =
        !library || defaults.includes(id)
          ? `<span class="shelf-category">${label}</span>`
          : `<label class="shelf-category"><span>${label}</span>${icon('down', 12)}
      <select aria-label="${name} 的分类" data-classify="${id}">${names.map((n, k) => '<option value="' + k + '" ' + (n === group(item) ? 'selected' : '') + '>' + esc(n) + '</option>').join('')}
      <option value="new">新建分类…</option><option value="auto">恢复自动分类</option></select></label>`
      return `<button class="shelf-launch" data-launch="${id}" draggable="${dock}" title="打开 ${name}">
          ${art(id)}<span class="shelf-name">${name}</span></button>
          ${dock ? `<button class="shelf-pin" data-pin="${id}" aria-pressed="${pinned}" aria-label="${pinned ? '取消固定' : '固定'} ${name}" title="${pinned ? '取消固定' : '固定到 Dock'}">${icon(pinned ? 'check' : 'plus', 15, 2.3)}</button>` : ''}
          ${chooser}`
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
      if (!library || !id || !catalog.has(id) || !ready) return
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
      if (dock && d.reset !== undefined && ready) {
        order = defaults.slice()
        magnify = 2
        save()
        return
      }
      if (dock && d.pin !== undefined) return pin(d.pin)
      if (d.launch !== undefined) return void launch(d.launch)
      if (d.dockKey !== undefined && d.dockKey !== '0') return void launch(d.dockKey)
    })
    search.addEventListener('input', () => {
      active = '全部应用'
      render(true)
    })
    // The host can dismiss the dialog by navigating or replacing its root,
    // even if the user never presses the close button. Watch only while open.
    const popup = new MutationObserver(() => {
      if (panel.isConnected) return
      release()
    })
    function release() {
      popup.disconnect()
      matches = []
      tiles.clear()
      if (view?.panel !== panel) return
      view = null
      dragging = null
      // Clears pending grid elements while keeping dock icons observed.
      observe()
    }
    popup.observe(document.getElementById('pop'), { childList: true })
    view = { panel, render, release }
    render()
    if (host && ready && !scanned) void refresh()
    search.focus()
  }
  function dispose() {
    if (signal.aborted) return
    lifetime.abort()
    stopLens?.()
    observer.disconnect()
    waiting.clear()
    resetIcons()
    catalog.clear()
    if (view?.panel.isConnected) dismiss()
    view?.release()
    ready = false
  }
  return { start, dockHTML: dock ? dockHTML : undefined, launch, apps, appIcon, openApp, dispose }
}
