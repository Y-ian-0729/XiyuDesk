import { createCountdown, createNotes } from './desk-tools.js'
import { createPeek } from './peek.js'
import { connectLibraries } from './links.js'
import { personalTools, retryCard } from './personal.js'
import { importTasks } from './task-import.js'
import { market } from './market-store.js'
import { palettes } from './workspace.js'
import { createExtensionView } from './extension-view.js'
import { openWidgetStore } from './widget-store.js'
import { widgetStorage, sampleResources } from './desktop.js'
import { publish } from './work-events.js'
import { createPlanner } from './planner.js'
import { optional } from './modules.js'

const loadResources = optional(() => import('./resources.js'), 'resources')
const loadWeather = optional(() => import('./weather.js'), 'weather')

const extras = [
  ['calendar', '日历', '月视图 · 标记待办日期', 'calendar', '#78b8ff', 320, 320],
  ['tasks', '待办事项', '按优先级、日期或关键词查找', 'list', '#68e9cb', 320, 296],
  ['notes', '便签', '跨页查找 · 转待办、日记和卡片', 'pen', '#ffcf80', 304, 216],
  ['weather', '天气', '城市预报 · 可选联网', 'world', '#83dafa', 310, 230],
  ['resources', '系统资源', 'CPU · 内存 · 系统盘', 'activity', '#b5a5ff', 310, 234],
  ['countdown', '倒数日', '最多 8 个目标 · 距离与进度', 'clock', '#ffa4b3', 304, 216],
  ['moyiWrite', '墨忆速记', '随手写下此刻的心情和天气', 'pen', '#ffc293', 330, 254],
  ['moyiMood', '心情月历', '按日期浏览心情和日记', 'calendar', '#8bdcc2', 320, 302],
  ['moyiReview', '时光回顾', '回看记录天数和心情变化', 'history', '#eeadce', 326, 258],
  ['kmpCards', '知识卡盒', '导入、检索与编辑 KMP 卡片', 'doc', '#7acfff', 336, 274],
  ['kmpReview', '今日自测', '回想答案 · 间隔复习', 'orbit', '#b7a0ff', 320, 260],
  ['kmpAsk', '划词讲解', '独立讲解 · 举例或出题', 'spark', '#75ead1', 320, 260],
]

export function createUtilities({ root, icon, notify: toast, insertDraft, layout, software }) {
  const notify = (text) => (peek.showing ? peek.hint(text) : toast(text))
  const container = root.querySelector('#utilities'),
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
  const items = extras.map(card)
  const personal = personalTools({
    nodes,
    icon,
    notify,
    insertDraft: (text) => {
      const success = insertDraft(text)
      if (success && peek.showing) {
        peek.close()
        document.getElementById('draft')?.focus()
      }
      return success
    },
  })
  function reconcile() {
    const registry = market.state.extensions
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
    const specs = software?.catalog() || []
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
    container.addEventListener(event, (e) => {
      if (
        event === 'keydown' &&
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === 'l'
      )
        return
      e.stopPropagation()
    })
  let loading,
    store,
    planner,
    countdown,
    notes,
    active = new Set(),
    temporary,
    editing = false
  const enabled = (id) => active.has(id) || id === temporary
  const syncResources = deferred('resources', loadResources, ({ createResources }) =>
    createResources({ node: nodes.resources, icon, sample: sampleResources }),
  )
  const syncWeather = deferred('weather', loadWeather, ({ createWeather }) =>
    createWeather({ node: nodes.weather, store, icon, notify }),
  )
  function deferred(id, load, create) {
    let view, pending
    return async function sync() {
      if (view) return view.setActive(enabled(id) && !editing)
      if (pending || !enabled(id)) return
      pending = true
      try {
        const api = await load()
        // A peek can close or a layout can change while assets are in flight.
        if (!enabled(id)) return
        view = create(api)
        view.setActive(!editing)
      } catch {
        if (enabled(id)) retryCard(nodes[id], sync)
      } finally {
        pending = false
      }
    }
  }
  function prepare(id) {
    const ctx = { store, icon, notify }
    if (['tasks', 'calendar', 'notes'].includes(id))
      planner ??= createPlanner({
        publish,
        ...ctx,
        calendar: nodes.calendar,
        tasks: nodes.tasks,
        writeDiary: personal.writeDiary,
        importTasks,
      })
    if (id === 'notes') notes ??= createNotes(nodes.notes, icon, store, personal, planner, notify)
    if (id === 'countdown') countdown ??= createCountdown(nodes.countdown, icon, store, notify)
  }
  async function configure({ id, text, date, priority }, source) {
    await loadWidgets()
    prepare(id)
    if (id === 'notes') notes.append(text)
    else if (id === 'countdown') countdown.add(text, date)
    else if (id === 'tasks') {
      if (!planner.addTask({ title: text, date, priority, source }))
        throw new Error('未添加待办，请检查同日重复、编辑状态或数量')
    } else throw new Error('不支持此操作')
    if (!(await store.settled())) throw new Error('更改暂未写入本机，请检查空间')
  }
  function update() {
    personal.sync(enabled, editing)
    software?.sync(softwareViews, enabled, editing)
    for (const [id, entry] of views) {
      if (enabled(id))
        entry.controller ??= createExtensionView({
          node: entry.item.node,
          manifest: entry.manifest,
          icon,
          notify,
        })
      entry.controller?.setActive(enabled(id) && !editing)
    }
    void syncResources()
    if (!store) return
    for (const id of ['tasks', 'calendar', 'notes', 'countdown']) if (enabled(id)) prepare(id)
    void syncWeather()
    planner?.setActive(enabled('calendar'), enabled('tasks'))
    countdown?.setActive(enabled('countdown'))
  }
  function loadWidgets() {
    return (loading ??= openWidgetStore(widgetStorage, notify).then((data) => {
      store = data
      update()
      return data
    }))
  }
  function paint() {
    for (const item of items) item.node.hidden = !(active.has(item.id) || item.id === temporary)
    if (
      !loading &&
      ['calendar', 'tasks', 'notes', 'weather', 'countdown'].some(
        (id) => active.has(id) || id === temporary,
      )
    )
      loadWidgets()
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
  const links = connectLibraries({ personal, loadWidgets, planner: () => planner, icon, notify })
  return {
    personal,
    links,
    configure,
    peek,
    get items() {
      return reconcile()
    },
    sync(boxes, edit) {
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
   <div class="shelf-foot"><button type="button" data-kit>${icon('plus', 17)}日程组合 <span>日历 · 待办 · 便签</span></button>
   <div class="shelf-kits">
   <button type="button" data-set="moyi" title="墨忆速记、心情月历、时光回顾">${icon('pen', 16)}墨忆记录</button>
   <button type="button" data-set="kmp" title="知识卡盒、今日自测、划词讲解">${icon('spark', 16)}KMP 学习</button>
   </div><div>只调整当前页面，移除组件会保留内容。</div></div>`
  const list = panel.querySelector('.shelf-items')
  const kit = panel.querySelector('[data-kit]')
  const group = ['calendar', 'tasks', 'notes']
  const sets = {
    moyi: ['moyiWrite', 'moyiMood', 'moyiReview'],
    kmp: ['kmpCards', 'kmpReview', 'kmpAsk'],
  }
  const names = {
    moyi: '墨忆记录',
    kmp: 'KMP 学习 · 哪里不会点哪里',
    base: '工作台',
    software: '软件组件',
    ext: '组件扩展',
    utility: '日常工具',
  }
  const family = (p) =>
    p.software
      ? 'software'
      : Object.keys(sets).find((key) => sets[key].includes(p.id)) ||
        (p.id.startsWith('ext') ? 'ext' : p.extra ? 'utility' : 'base')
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
        .join('') || (query ? '<p>没有匹配的组件</p>' : '<p>本页还没有组件</p>')
    for (const button of panel.querySelectorAll('[data-set]'))
      button.disabled = sets[button.dataset.set].every((id) => boxes[id])
    kit.disabled = group.every((id) => boxes[id])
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
    else if (button.dataset.set) toggle(sets[button.dataset.set].filter((id) => !boxes[id]))
    else if (button === kit) toggle(group.filter((id) => !boxes[id]))
    else if (button.id === 'components-open') {
      close(true)
      window.dispatchEvent(new Event('xiyu:open-components'))
    } else close()
  }
  return {
    panel,
    update(catalog, values) {
      items = catalog
      boxes = values
      render()
    },
  }
}
