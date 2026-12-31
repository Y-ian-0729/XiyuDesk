import { openOrganizer } from './organize.js'

const ticket = document.querySelector('meta[name="xiyu-desktop"]')?.content
const host = ticket && window.chrome?.webview
export const canSync = !!host
const appearanceKey = 'xiyu.workspace.v1'
export const workspaceStorage = {
  read: () => (host ? request('workspace.load') : localStorage.getItem(appearanceKey)),
  write: (value) => {
    if (host) return request('workspace.save', { value })
    localStorage.setItem(appearanceKey, value)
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
function request(method, params = {}) {
  if (!host) return Promise.reject(new Error('此功能需要 Windows 桌面版。'))
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const timer = setTimeout(
      () => {
        pending.delete(id)
        reject(new Error('未收到桌面响应，请核对操作结果后刷新。'))
      },
      method === 'workspace.load'
        ? 2200
        : method === 'market.export' || method === 'personal.export'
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

const tools = {
  0: ['应用库', 'home', '#667994', '#36425c'],
  1: ['项目总览', 'dsh', '#5275cd', '#3a4899'],
  2: ['导入会话', 'folder', '#edbc7b', '#c48248'],
  3: ['项目对话', 'chat', '#60c49e', '#208569'],
  7: ['整理桌面', 'model', '#4f9eac', '#26536c'],
  8: ['音乐', 'music', '#f47d91', '#c13d6e'],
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
const isWindowsId = (id) => /^[a-f0-9]{64}$/.test(id)
const limit = 13

export function createDesktop({ modal, notify, dismiss, icon, mark, esc, redraw, onTool }) {
  let order = defaults.slice(),
    groups = {},
    catalog = new Map(),
    ready = !host,
    scan = null,
    scanned = false
  let dragging = null,
    view = null,
    loading = false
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
  // Limit shell calls in flight, so starting an app never queues behind an entire grid.
  function pump() {
    while (jobs < 3 && waiting.size) {
      const el = waiting.values().next().value
      waiting.delete(el)
      observer.unobserve(el)
      const id = el.dataset.image
      if (!el.isConnected || !catalog.has(id)) continue
      if (!icons.has(id)) {
        jobs++
        icons.set(
          id,
          request('apps.icon', { id })
            .catch(() => null)
            .finally(() => {
              jobs--
              pump()
            }),
        )
      }
      icons.get(id).then((src) => {
        if (
          !el.isConnected ||
          typeof src !== 'string' ||
          !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(src)
        )
          return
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
      return `<span class="app-art" style="--c1:${a};--c2:${b}">${key === 'dsh' ? mark(32) : icon(key, 27)}</span>`
    }
    const hue = parseInt(id.slice(0, 4), 16) % 360
    return `<span class="app-art" style="--h:${hue}" data-image="${id}">${catalog.has(id) ? esc(Array.from(title(id))[0]) : icon('home', 22)}</span>`
  }
  function dockHTML() {
    queueMicrotask(observe)
    return order
      .map(
        (id) =>
          `<button type="button" class="appIcon ${id === '1' ? 'active' : ''}" data-app="${id}" data-dock-key="${id}" draggable="true" aria-label="${esc(title(id))}">${art(id)}</button>`,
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
    update()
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
        update()
      })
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
    const state = { order, groups }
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
    if (!host || !isWindowsId(id)) return
    if (scan) await scan
    if (!catalog.has(id)) return notify('未找到该应用，请刷新应用库或取消固定。')
    try {
      if (await request('apps.launch', { id })) dismiss()
      else notify('Windows 未能打开此应用，请刷新应用库。')
    } catch (e) {
      notify(e.message)
    }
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
      if (!key || !e.altKey || !['ArrowRight', 'ArrowLeft'].includes(e.key)) return
      e.preventDefault()
      move(key, Math.max(0, order.indexOf(key) + (e.key === 'ArrowRight' ? 1 : -1)))
      container.querySelector('[data-dock-key="' + key + '"]')?.focus()
    })
  }
  bindDrag(document.getElementById('foot'))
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
      <span class="small muted">拖动图标调整顺序 · 选中后按 Alt + ← / → 微调</span>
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
  return { start, dockHTML, launch }
}
