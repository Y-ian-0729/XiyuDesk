import { createPeek } from './peek.js'
import { palettes } from './workspace.js'
import { widgetStorage, sampleResources, request } from './desktop.js'
import { publish } from './work-events.js'
import { optional, resourceSource } from './modules.js'
import { installed, ownerOf, allowedCard, requirePack } from './packs.js'

const loadStore = optional(() => import('./widget-store.js'))
const tools = {
  calendar: optional(() => import('./calendar.js'), 'planner'),
  tasks: optional(() => import('./planner.js'), 'planner'),
  notes: optional(() => import('./desk-tools.js'), 'planner'),
  countdown: optional(() => import('./countdown.js')),
}
const loadExplain = optional(() => import('./explain.js'), 'kmp', 'tutor')
const loadTaskImport = optional(() => import('./task-import.js'))
const loadPersonal = optional(() => import('./personal.js'))
const loadLinks = optional(() => import('./links.js'), 'links')
const loadExtension = optional(() => import('./extension-view.js'), 'extensions')
const loadResources = optional(() => import('./resources.js'), 'resources')
const loadWeather = optional(() => import('./weather.js'), 'weather')

const extras = [
  ['calendar', '日历', '浏览月份和选择日期', 'calendar', '#78b8ff', 320, 320],
  ['tasks', '待办事项', '按优先级、日期或关键词查找', 'list', '#68e9cb', 320, 296],
  ['notes', '便签', '跨页查找', 'pen', '#ffcf80', 304, 216],
  ['weather', '天气', '城市预报 · 可选联网', 'world', '#83dafa', 310, 230],
  ['resources', '系统资源', '应用排行 · 组件用量 · 硬件曲线', 'activity', '#b5a5ff', 310, 234],
  ['countdown', '倒数日', '最多 8 个目标 · 距离与进度', 'clock', '#ffa4b3', 304, 216],
  ['moyiWrite', '墨忆速记', '随手写下此刻的心情和天气', 'pen', '#ffc293', 330, 254],
  ['moyiMood', '心情月历', '按日期浏览心情和日记', 'calendar', '#8bdcc2', 320, 302],
  ['moyiReview', '时光回顾', '回看记录天数和心情变化', 'history', '#eeadce', 326, 258],
  ['kmpCards', '知识卡盒', '导入、检索与编辑 KMP 卡片', 'doc', '#7acfff', 336, 274],
  ['kmpReview', '今日自测', '回想答案 · 间隔复习', 'orbit', '#b7a0ff', 320, 260],
  ['kmpAsk', '划词讲解', '独立讲解 · 举例或出题', 'spark', '#75ead1', 320, 260],
]

function retryCard(node, retry) {
  const button = document.createElement('button')
  button.type = 'button'
  button.style.cssText = 'width:100%;height:100%;padding:8px'
  button.textContent = '组件加载失败，点击重试'
  const hint = document.createElement('small')
  hint.textContent = '如仍无法加载，请先保存工作，再重新加载工作台。'
  button.append(document.createElement('br'), hint)
  button.onclick = retry
  node.replaceChildren(button)
}

export function createUtilities({
  root,
  icon,
  notify: toast,
  insertDraft,
  layout,
  software,
  market,
}) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const controllers = new Set()
  const writes = new Set()
  const notify = (text) => {
    if (!signal.aborted) return peek.showing ? peek.hint(text) : toast(text)
  }
  const container = root.querySelector('#utilities'),
    initialInert = container.inert,
    nodes = {}
  const views = new Map(),
    softwareViews = new Map()
  function card([id, name, desc, glyph, color, mw, mh]) {
    const node = document.createElement('section')
    node.className = 'utility-card'
    node.hidden = true
    node.id = 'widget-' + id
    node.setAttribute('aria-label', name)
    node.style.setProperty('--tint', color)
    container.append(node)
    nodes[id] = node
    return {
      id,
      name,
      desc,
      glyph,
      color,
      mw,
      mh,
      node,
      // At maximum density the grid fits 18 cards in two rows. Contents scale as a unit.
      minW: 144,
      minH: Math.min(144, Math.round(mh * 0.55)),
      cap: 1.35,
      base: 0,
      extra: true,
    }
  }
  const items = extras.filter(([id]) => allowedCard(id)).map(card)
  const note = items.find((item) => item.id === 'notes')
  if (note) {
    const targets = [
      installed('tasks') && '待办',
      installed('moyi') && '日记',
      installed('kmp') && '知识卡',
    ].filter(Boolean)
    if (targets.length) note.desc += ' · 转为' + targets.join('、')
  }
  const personalIds = items
    .filter((p) => p.id !== 'kmpAsk' && /^(moyi|kmp)/.test(p.id))
    .map((p) => p.id)
  let explainer
  async function explain(text) {
    if (signal.aborted || !requirePack('explain')) return
    try {
      const { createExplain } = await loadExplain()
      if (signal.aborted) return
      if (!explainer && (enabled('kmpAsk') || text !== undefined))
        explainer = createExplain({
          ask: nodes.kmpAsk,
          icon,
          notify,
          insertDraft(prompt) {
            const ok = insertDraft(prompt)
            if (ok && peek.showing) peek.close()
            return ok
          },
          openCard: installed('kmp') ? personal.makeCard : undefined,
          lookup: installed('kmp')
            ? async (query) => (await personal.access('kmp')).view.lookup(query)
            : undefined,
        })
      if (text !== undefined && !editing) explainer.openAsk(text)
    } catch {
      if (enabled('kmpAsk')) retryCard(nodes.kmpAsk, () => explain())
      else notify('讲解组件暂时无法打开，请保存工作后重新加载工作台。')
    }
  }
  let library
  async function ensurePersonal() {
    signal.throwIfAborted()
    const { personalTools } = await loadPersonal()
    signal.throwIfAborted()
    if (!library) {
      library = personalTools({
        nodes,
        icon,
        notify,
        retryCard,
        insertDraft(text) {
          const success = insertDraft(text)
          if (success && peek.showing) {
            peek.close()
            document.getElementById('draft')?.focus()
          }
          return success
        },
      })
      library.sync(enabled, editing)
    }
    return library
  }
  const invoke =
    (kind, action) =>
    async (...args) => {
      if (signal.aborted || !requirePack(kind)) return
      try {
        const lib = await ensurePersonal()
        await lib[action](...args)
      } catch {
        notify('个人组件暂时无法打开，请保存工作后重新加载工作台。')
      }
    }
  const personal = {
    writeDiary: invoke('moyi', 'writeDiary'),
    makeCard: invoke('kmp', 'makeCard'),
    explain: (text = '') => explain(text),
    async access(kind) {
      if (!['moyi', 'kmp'].includes(kind) || !installed(kind)) throw new Error('请先安装对应组件')
      return (await ensurePersonal()).access(kind)
    },
  }
  function syncPersonal() {
    if (library) return library.sync(enabled, editing)
    if (personalIds.some(enabled))
      void ensurePersonal().catch(() => {
        for (const id of personalIds) if (enabled(id)) retryCard(nodes[id], syncPersonal)
      })
  }
  function reconcile() {
    if (signal.aborted) return []
    const registry = installed('extensions') ? market?.state.extensions || {} : {}
    for (const [id, entry] of views)
      if (registry[id]?.id !== entry.manifest.id) {
        entry.controller?.destroy()
        entry.item.node.remove()
        items.splice(items.indexOf(entry.item), 1)
        views.delete(id)
      }
    for (const [id, manifest] of Object.entries(registry))
      if (!views.has(id)) {
        const glyph = { 'world-clock': 'world', timer: 'clock', checklist: 'list' }[manifest.type]
        const item = card([
          id,
          manifest.name,
          '扩展 · ' + manifest.author,
          glyph,
          palettes[manifest.accent][1],
          320,
          240,
        ])
        items.push(item)
        views.set(id, { manifest, item })
      }
    const specs = installed('software') ? software?.catalog() || [] : []
    for (const [id, view] of softwareViews) {
      if (specs.some((s) => s[0] === id && view.name === s[1] && view.desc === s[2])) continue
      view.node.remove()
      items.splice(items.indexOf(view), 1)
      softwareViews.delete(id)
    }
    for (const spec of specs)
      if (!softwareViews.has(spec[0])) {
        const added = card(spec)
        added.software = true
        softwareViews.set(added.id, added)
        items.push(added)
      }
    return items
  }
  // Never interpret typing or clicking in a widget as a session action.
  for (const event of [
    'input',
    'change',
    'click',
    'submit',
    'keydown',
    'compositionstart',
    'compositionend',
  ])
    container.addEventListener(
      event,
      (e) => {
        if (
          event === 'keydown' &&
          (e.ctrlKey || e.metaKey) &&
          e.shiftKey &&
          e.key.toLowerCase() === 'l'
        )
          return
        e.stopPropagation()
      },
      { signal },
    )
  let loading,
    store,
    calendar,
    planner,
    countdown,
    notes,
    active = new Set(),
    temporary,
    editing = false
  const enabled = (id) => !signal.aborted && (active.has(id) || id === temporary)
  const syncResources =
    nodes.resources &&
    deferred('resources', loadResources, ({ createResources }) =>
      createResources({
        node: nodes.resources,
        icon,
        sample: sampleResources,
        diagnostics: resourceSource(),
        request,
        activeCard: (id) => items.some((p) => ownerOf(p.id) === id && enabled(p.id)),
      }),
    )
  const syncWeather =
    nodes.weather &&
    deferred('weather', loadWeather, ({ createWeather }) =>
      createWeather({ node: nodes.weather, store, icon, notify }),
    )
  function deferred(id, load, create) {
    let view, pending
    return async function sync() {
      if (view) {
        view.setActive(enabled(id) && !editing, enabled(id) && editing)
        // A hidden card may drop only rebuildable views. Keep live editors,
        // requests, unsaved state and timers under the controller's ownership.
        if (!enabled(id)) view.releaseIdle?.()
        return
      }
      if (pending || !enabled(id)) return
      pending = true
      try {
        const api = await load()
        // A peek can close or a layout can change while assets are in flight.
        if (!enabled(id)) return
        view = create(api)
        controllers.add(view)
        view.setActive(!editing)
      } catch {
        if (enabled(id)) retryCard(nodes[id], sync)
      } finally {
        pending = false
      }
    }
  }
  const toolIds = Object.keys(tools).filter(allowedCard)
  const journal = installed('moyi') ? personal.writeDiary : undefined
  const noteActions = {
    writeDiary: journal,
    makeCard: installed('kmp') ? personal.makeCard : undefined,
  }
  async function importTasks(...args) {
    try {
      const api = await loadTaskImport()
      if (!signal.aborted) api.importTasks(...args)
    } catch {
      notify('导入工具无法打开，请保存工作后重新加载工作台。')
    }
  }
  const activeTools = {}
  async function prepare(id, explicit = false) {
    signal.throwIfAborted()
    if (activeTools[id]) return
    const api = await tools[id]()
    signal.throwIfAborted()
    if (activeTools[id] || (!explicit && !enabled(id))) return
    if (id === 'calendar') {
      calendar = api.createCalendar({
        calendar: nodes.calendar,
        icon,
        publish,
        writeDiary: journal,
        hasTasks: !!nodes.tasks,
        readTasks: nodes.tasks ? () => store.get('tasks')?.items : undefined,
      })
      if (planner) planner.attach(calendar)
      else if (nodes.tasks)
        store.registerView('tasks', {
          busy: () => false,
          update: (next) => calendar.replace(next?.items),
        })
    } else if (id === 'tasks') {
      planner = api.createPlanner({
        publish,
        store,
        icon,
        notify,
        calendar,
        tasks: nodes.tasks,
        writeDiary: journal,
        importTasks: journal ? importTasks : undefined,
      })
    } else if (id === 'notes') {
      const link = nodes.tasks
        ? async () => {
            await prepare('tasks', true)
            signal.throwIfAborted()
            return planner
          }
        : null
      notes = api.createNotes(nodes.notes, icon, store, noteActions, link, notify)
    } else if (id === 'countdown')
      countdown = api.createCountdown(nodes.countdown, icon, store, notify)
    activeTools[id] = true
    refreshTools()
  }
  async function configure(item, source) {
    signal.throwIfAborted()
    const job = write(item, source)
    writes.add(job)
    try {
      return await job
    } finally {
      writes.delete(job)
    }
  }
  async function write({ id, text, date, priority }, source) {
    if (!toolIds.includes(id) || id === 'calendar') throw new Error('请先安装对应的可写入组件')
    await loadWidgets()
    await prepare(id, true)
    signal.throwIfAborted()
    if (id === 'notes') notes.append(text)
    else if (id === 'countdown') countdown.add(text, date)
    else if (id === 'tasks') {
      if (!planner.addTask({ title: text, date, priority, source }))
        throw new Error('未添加待办，请检查同日重复、编辑状态或数量')
    } else throw new Error('不支持此操作')
    if (!(await store.settled())) throw new Error('更改暂未写入本机，请检查空间')
  }
  async function syncExtension(id, entry) {
    if (entry.controller) {
      entry.controller.setActive(enabled(id) && !editing, enabled(id) && editing)
      if (!enabled(id)) entry.controller.releaseIdle?.()
      return
    }
    if (!enabled(id) || entry.pending) return
    entry.pending = true
    try {
      const { createExtensionView } = await loadExtension()
      if (views.get(id) !== entry || !enabled(id)) return
      entry.controller = createExtensionView({
        node: entry.item.node,
        manifest: entry.manifest,
        icon,
        notify,
      })
      entry.controller.setActive(!editing)
    } catch {
      if (views.get(id) === entry && enabled(id))
        retryCard(entry.item.node, () => syncExtension(id, entry))
    } finally {
      entry.pending = false
    }
  }
  function refreshTools() {
    if (planner) planner.setActive(enabled('calendar'), enabled('tasks'))
    else calendar?.setActive(enabled('calendar'))
    countdown?.setActive(enabled('countdown'))
  }
  function update() {
    if (signal.aborted) return
    if (enabled('kmpAsk') && !explainer) void explain()
    syncPersonal()
    if (installed('software')) software?.sync(softwareViews, enabled, editing)
    for (const [id, entry] of views) void syncExtension(id, entry)
    void syncResources?.()
    for (const id of toolIds)
      if (enabled(id) && !activeTools[id] && (store || (id === 'calendar' && !nodes.tasks)))
        void prepare(id).catch(() => {
          if (enabled(id)) retryCard(nodes[id], update)
        })
    refreshTools()
    if (!store) return
    void syncWeather?.()
  }
  function loadWidgets() {
    signal.throwIfAborted()
    return (loading ??= loadStore()
      .then(({ openWidgetStore }) => openWidgetStore(widgetStorage, notify, signal))
      .then((data) => {
        if (signal.aborted) {
          data.dispose()
          signal.throwIfAborted()
        }
        store = data
        update()
        return data
      })
      .catch((error) => {
        loading = null
        throw error
      }))
  }
  const storedIds = [
    ...toolIds.filter((id) => id !== 'calendar' || nodes.tasks),
    ...(nodes.weather ? ['weather'] : []),
  ]
  function paint() {
    if (signal.aborted) return
    for (const item of items) item.node.hidden = !enabled(item.id)
    if (!loading && storedIds.some(enabled))
      void loadWidgets().catch(() => {
        for (const id of storedIds) if (enabled(id)) retryCard(nodes[id], paint)
      })
    update()
  }
  const peek = createPeek({
    container,
    icon,
    layout,
    items: reconcile,
    placed: (id) => active.has(id),
    display(id) {
      temporary = id
      paint()
    },
  })
  const canLink = installed('kmp') || installed('moyi')
  let connection
  async function syncLibraries(show = false) {
    if (signal.aborted) return
    if (!canLink) {
      if (show) window.dispatchEvent(new Event('xiyu:open-packs'))
      return
    }
    try {
      const { connectLibraries } = await loadLinks()
      if (signal.aborted) return
      connection ??= connectLibraries({
        personal,
        loadWidgets,
        planner: () => planner ?? calendar,
        icon,
        notify,
      })
      if (show) connection.open()
    } catch {
      notify('数据同步暂时无法打开，请保存工作后重新加载工作台。')
    }
  }
  if (canLink && document.querySelector('meta[name=xiyu-resume-links]')) void syncLibraries()
  const links = { open: () => syncLibraries(true) }
  return {
    personal,
    links,
    blockChange() {
      if (document.querySelector('.memo-task[open],.task-import[open],.library-links[open]'))
        return '请先完成当前组件操作。'
      return (
        notes?.blockChange() ||
        planner?.blockChange() ||
        countdown?.blockChange() ||
        library?.blockChange() ||
        explainer?.blockChange() ||
        ''
      )
    },
    readyToLeave: () =>
      !signal.aborted && !writes.size && !connection && !library && (!loading || !!store?.ready()),
    async settled() {
      if (signal.aborted) return true
      try {
        await Promise.all(writes)
        await loading
        if (connection && !(await connection.settled())) return false
        if (library && !(await library.settled())) return false
        return !writes.size && (!store || (await store.settled()))
      } catch {
        return false
      }
    },
    dispose() {
      if (signal.aborted) return
      lifetime.abort()
      peek.dispose()
      connection?.dispose()
      library?.dispose()
      explainer?.dispose()
      planner?.dispose()
      countdown?.dispose()
      calendar?.dispose()
      for (const view of controllers) view.dispose()
      controllers.clear()
      for (const entry of views.values()) entry.controller?.destroy()
      views.clear()
      if (softwareViews.size) {
        softwareViews.clear()
        software?.sync(softwareViews, enabled, false)
      }
      store?.dispose()
      for (const item of items) item.node.remove()
      items.length = 0
      active.clear()
      container.inert = initialInert
    },
    configure,
    peek,
    get items() {
      return reconcile()
    },
    sync(boxes, edit) {
      if (signal.aborted) return
      reconcile()
      active = new Set(items.filter((p) => boxes[p.id]).map((p) => p.id))
      editing = edit
      container.inert = edit
      paint()
      if (peek.showing) peek.header()
    },
  }
}

const escapeText = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const builtinIcons = {
  side: 'sidebar',
  focus: 'clock',
  status: 'sliders',
  dock: 'home',
  music: 'music',
  usage: 'chart',
  dial: 'orbit',
  cards: 'list',
  header: 'layout',
  graph: 'model',
  summary: 'doc',
  composer: 'send',
  thread: 'chat',
  index: 'list',
  welcome: 'home',
  footer: 'pulse',
  search: 'search',
  brand: 'wave',
  clock: 'clock',
  tools: 'bolt',
  controls: 'sliders',
}
export function createCatalog(icon, page, toggle, close) {
  const panel = document.createElement('aside')
  panel.id = 'widget-library'
  panel.setAttribute('aria-label', '组件库')
  panel.hidden = true
  panel.innerHTML = `<div class="shelf-head"><div><b>${icon('layout', 21)}组件库</b><span>${page}</span></div><button id="components-open" type="button" title="管理多屏布局与共享卡片 (Ctrl + Alt + M)" aria-keyshortcuts="Control+Alt+M">跨屏工作台</button><button type="button" data-close aria-label="收起组件库">${icon('x', 18)}</button></div>
   <div class="shelf-tabs"><button data-tab="extra">实用组件</button><button data-tab="base">工作台</button><button data-tab="active">已添加 <span></span></button></div>
   <label class="shelf-find">${icon('search', 16)}<input type="search" aria-label="搜索组件" placeholder="搜索组件、用途或来源" maxlength="64"></label>
   <div class="shelf-items"></div>
   <div class="shelf-foot">
   <button type="button" id="manage-packs" title="在组件市场安装或移除组件">${icon('plus', 16)}组件市场<span>安装或移除组件</span></button>
   <div>只调整当前页面，移除卡片会保留内容。</div></div>`
  const list = panel.querySelector('.shelf-items')
  const names = {
    moyi: '墨忆记录',
    kmp: '知识卡 · 哪里不会点哪里',
    explain: '独立讲解 · 哪里不会点哪里',
    base: '工作台',
    software: '软件组件',
    ext: '组件扩展',
    utility: '日常工具',
  }
  const family = (p) =>
    p.software
      ? 'software'
      : p.id === 'kmpAsk'
        ? 'explain'
        : p.id.startsWith('kmp')
          ? 'kmp'
          : p.id.startsWith('moyi')
            ? 'moyi'
            : p.id.startsWith('ext')
              ? 'ext'
              : p.extra
                ? 'utility'
                : 'base'
  const search = panel.querySelector('.shelf-find input')
  search.oninput = () => {
    render()
    list.scrollTop = 0
  }
  let scope = 'extra',
    items = [],
    boxes = {},
    last = ''
  function render() {
    const query = search.value.trim().toLowerCase()
    const key = query + ':' + scope + items.map((p) => p.id + (boxes[p.id] ? '+' : '-')).join(',')
    if (last === key) return
    last = key
    const focused = document.activeElement?.dataset.toggle
    for (const button of panel.querySelectorAll('[data-tab]'))
      button.setAttribute('aria-pressed', String(button.dataset.tab === scope))
    panel.querySelector('[data-tab="active"] span').textContent = items.filter(
      (p) => boxes[p.id],
    ).length
    const rows = items.filter((p) =>
      query
        ? [names[family(p)], p.name, p.desc].join(' ').toLowerCase().includes(query)
        : scope === 'active'
          ? !!boxes[p.id]
          : (scope === 'extra') === !!p.extra,
    )
    let previous
    list.innerHTML =
      rows
        .map((p) => {
          const on = !!boxes[p.id],
            label = (on ? '移除' : '添加') + escapeText(p.name)
          const category = family(p)
          const heading =
            category !== previous && (scope === 'extra' || query)
              ? '<div class="shelf-group">' + names[category] + '</div>'
              : ''
          previous = category
          return (
            heading +
            `<button type="button" class="shelf-entry" data-toggle="${p.id}" title="${label}" aria-label="${label}" aria-pressed="${on}" style="--tint:${p.color || '#9cb9d8'}">
       <i>${icon(p.glyph || builtinIcons[p.id] || 'layout', p.extra ? 23 : 18)}</i><span><b>${escapeText(p.name)}</b>${p.desc ? '<small>' + escapeText(p.desc) + '</small>' : ''}</span>
       <em>${on ? icon('check', 16) : icon('plus', 16)}</em></button>`
          )
        })
        .join('') ||
      (query
        ? '<p>没有匹配的组件</p>'
        : scope === 'extra'
          ? '<p>在下方的「组件市场」安装实用组件。</p>'
          : '<p>本页还没有组件</p>')
    if (focused)
      (
        Array.from(list.children).find((el) => el.dataset.toggle === focused) ||
        panel.querySelector('[data-tab="active"]')
      ).focus({ preventScroll: true })
  }
  panel.onclick = (e) => {
    const button = e.target.closest('button')
    if (!button) return
    const { tab, toggle: id } = button.dataset
    if (tab) {
      search.value = ''
      scope = tab
      render()
      list.scrollTop = 0
    } else if (id) toggle([id])
    else if (button.id === 'manage-packs') {
      close(true)
      window.dispatchEvent(new Event('xiyu:open-packs'))
    } else if (button.id === 'components-open') {
      close(true)
      window.dispatchEvent(new Event('xiyu:open-components'))
    } else close()
  }
  return {
    panel,
    update(catalog, values) {
      items = catalog.filter((p) => allowedCard(p.id))
      boxes = values
      render()
    },
  }
}
