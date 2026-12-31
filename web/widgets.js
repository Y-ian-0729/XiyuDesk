import { connectLibraries } from './links.js'
import { personalTools } from './personal.js'
import { importTasks } from './task-import.js'
import { market } from './market-store.js'
import { palettes } from './workspace.js'
import { createExtensionView } from './extension-view.js'
import { openWidgetStore } from './widget-store.js'
import { widgetStorage, sampleResources } from './desktop.js'
import { createPlanner } from './planner.js'
import { createResources } from './resources.js'
import { createWeather } from './weather.js'

const extras = [
  ['calendar', '日历', '月视图 · 标记待办日期', 'calendar', '#78b8ff', 320, 320],
  ['tasks', '待办事项', '按日期安排和完成任务', 'list', '#68e9cb', 320, 296],
  ['notes', '便签', '三页随记 · 自动保存', 'pen', '#ffcf80', 304, 216],
  ['weather', '天气', '城市预报 · 可选联网', 'world', '#83dafa', 310, 230],
  ['resources', '系统资源', 'CPU · 内存 · 系统盘', 'activity', '#b5a5ff', 310, 234],
  ['countdown', '倒数日', '距离目标还有多少天', 'clock', '#ffa4b3', 304, 216],
  ['moyiWrite', '墨忆速记', '随手写下此刻的心情和天气', 'pen', '#ffc293', 330, 254],
  ['moyiMood', '心情月历', '按日期浏览心情和日记', 'calendar', '#8bdcc2', 320, 302],
  ['moyiReview', '时光回顾', '回看记录天数和心情变化', 'history', '#eeadce', 326, 258],
  ['kmpCards', '知识卡盒', '导入、检索与编辑 KMP 卡片', 'doc', '#7acfff', 336, 274],
  ['kmpReview', '今日自测', '回想答案 · 间隔复习', 'orbit', '#b7a0ff', 320, 260],
  ['kmpAsk', '划词讲解', '选中原文 · 生成提问草稿', 'spark', '#75ead1', 320, 260],
]

function createNotes(node, icon, store, personal) {
  const saved = store.get('notes')
  const pages = [0, 1, 2].map((i) =>
    typeof saved?.pages?.[i] === 'string' ? saved.pages[i].slice(0, 1500) : '',
  )
  let index = [0, 1, 2].includes(saved?.index) ? saved.index : 0
  node.innerHTML = `<div class="memo-pad">
   <div class="utility-top"><b>${icon('pen', 19)}便签</b>
   <div class="memo-tabs">${pages.map((_, i) => `<button type="button" aria-label="便签第 ${i + 1} 页">${i + 1}</button>`).join('')}</div></div>
   <textarea aria-label="便签内容" spellcheck="false" placeholder="写下灵感，或下一步要做的事…" maxlength="1500"></textarea>
   <div class="memo-foot"><span></span>
   <button type="button" data-memo="diary" title="将选中内容或整页便签写入墨忆">${icon('pen', 14)}写日记</button>
   <button type="button" data-memo="card" title="将选中内容或整页便签整理为知识卡片">${icon('doc', 14)}存卡</button><output></output></div></div>`
  const text = node.querySelector('textarea'),
    tabs = node.querySelectorAll('.memo-tabs button'),
    label = node.querySelector('.memo-foot span')
  const count = () => {
    node.querySelector('output').textContent = text.value.length + ' / 1500'
    for (const button of node.querySelectorAll('[data-memo]')) button.disabled = !text.value.trim()
  }
  const write = () => {
    pages[index] = text.value
    count()
    if (!store.set('notes', { pages, index })) label.textContent = '未保存'
  }
  const show = () => {
    text.value = pages[index]
    tabs.forEach((btn, i) => {
      btn.setAttribute('aria-pressed', String(index === i))
      btn.toggleAttribute('data-text', !!pages[i])
    })
    count()
  }
  tabs.forEach(
    (btn, i) =>
      (btn.onclick = () => {
        index = i
        show()
        write()
        text.focus()
      }),
  )
  for (const button of node.querySelectorAll('[data-memo]'))
    button.onclick = () => {
      const content =
        text.value.slice(text.selectionStart, text.selectionEnd).trim() || text.value.trim()
      if (button.dataset.memo === 'diary') personal.writeDiary(content)
      else personal.makeCard({ question: '', answer: content, source: '汐屿便签' })
    }
  text.oninput = write
  store.observe((message) => {
    label.textContent = message
  })
  show()
}
const dateValue = (day) => Date.parse(day + 'T00:00:00Z')
const validDate = (day) =>
  typeof day === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(dateValue(day)) &&
  new Date(dateValue(day)).toISOString().startsWith(day)
function createCountdown(node, icon, store) {
  const saved = store.get('countdown')
  let goal = validDate(saved?.date) && typeof saved?.title === 'string' ? saved : null,
    timer,
    active = false
  node.innerHTML = `<div class="goal-pad"><div class="utility-top"><b>${icon('clock', 19)}倒数日</b><button type="button" class="goal-clear" hidden>清除</button><button type="button" aria-label="编辑倒数日">${icon('pen', 17)}</button></div>
    <form><input type="text" maxlength="32" required placeholder="输入目标名称" aria-label="目标名称"><div><input type="date" required min="0001-01-01" max="9999-12-31" aria-label="目标日期"><button type="submit">保存</button></div></form>
    <div class="goal-info"><strong></strong><div><span></span> 天</div><time></time></div></div>`
  const get = (s) => node.querySelector(s),
    form = get('form'),
    clear = get('.goal-clear'),
    edit = get('.goal-clear + button'),
    title = get('[type=text]'),
    date = get('[type=date]')
  function paint(editing = false) {
    form.hidden = !!goal && !editing
    get('.goal-info').hidden = !form.hidden
    edit.hidden = !goal
    clear.hidden = !goal || !editing
    clear.textContent = '清除'
    edit.innerHTML = icon(editing ? 'x' : 'pen', 17)
    edit.setAttribute('aria-label', editing ? '取消编辑' : '编辑倒数日')
    if (!goal) {
      form.reset()
      return
    }
    title.value = goal.title
    date.value = goal.date
    get('strong').textContent = goal.title
    get('time').textContent = goal.date.replaceAll('-', ' / ')
    tick()
  }
  function tick() {
    clearTimeout(timer)
    if (!active || document.hidden || !goal || document.body.classList.contains('watching')) return
    const now = new Date()
    const delta =
      (dateValue(goal.date) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000
    get('.goal-info span').textContent = Math.abs(delta)
    get('time').textContent =
      (delta === 0 ? '就是今天' : delta > 0 ? '还剩' : '已经过去') +
      '  ·  ' +
      goal.date.replaceAll('-', ' / ')
    timer = setTimeout(tick, Math.max(1000, now.setHours(24, 0, 0, 0) - Date.now() + 100))
  }
  clear.onclick = () => {
    if (clear.textContent === '清除') {
      clear.textContent = '确认清除'
      return
    }
    if (store.set('countdown', null)) {
      goal = null
      clearTimeout(timer)
      paint()
    }
  }
  edit.onclick = () => paint(form.hidden)
  form.onsubmit = (e) => {
    e.preventDefault()
    if (!title.value.trim() || !validDate(date.value)) return
    const next = { title: title.value.trim(), date: date.value }
    if (!store.set('countdown', next)) return
    goal = next
    paint()
  }
  document.addEventListener('visibilitychange', tick)
  new MutationObserver(tick).observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
  paint()
  return {
    setActive(on) {
      if (active !== on) {
        active = on
        tick()
      }
    },
  }
}

export function createUtilities({ root, icon, notify, insertDraft }) {
  const container = root.querySelector('#utilities'),
    nodes = {}
  const views = new Map()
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
  const personal = personalTools({ nodes, icon, notify, insertDraft })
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
    resources,
    weather,
    countdown,
    notes,
    active = new Set(),
    editing = false
  function update() {
    const enabled = (id) => active.has(id)
    const ctx = { store, icon, notify }
    personal.sync(enabled, editing)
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
    if (enabled('resources'))
      resources ??= createResources({ ...ctx, node: nodes.resources, sample: sampleResources })
    resources?.setActive(enabled('resources') && !editing)
    if (!store) return
    if (enabled('tasks') || enabled('calendar'))
      planner ??= createPlanner({
        ...ctx,
        calendar: nodes.calendar,
        tasks: nodes.tasks,
        writeDiary: personal.writeDiary,
        importTasks,
      })
    if (enabled('weather')) weather ??= createWeather({ ...ctx, node: nodes.weather })
    if (enabled('countdown')) countdown ??= createCountdown(nodes.countdown, icon, store)
    if (enabled('notes') && !notes) {
      createNotes(nodes.notes, icon, store, personal)
      notes = true
    }
    weather?.setActive(enabled('weather') && !editing)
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
  const links = connectLibraries({ personal, loadWidgets, planner: () => planner, icon, notify })
  return {
    personal,
    links,
    get items() {
      return reconcile()
    },
    sync(boxes, edit) {
      reconcile()
      active = new Set(items.filter((p) => boxes[p.id]).map((p) => p.id))
      for (const item of items) item.node.hidden = !active.has(item.id)
      editing = edit
      container.inert = edit
      if (
        !loading &&
        [...active].some((id) =>
          ['calendar', 'tasks', 'notes', 'weather', 'countdown'].includes(id),
        )
      ) {
        loadWidgets()
      }
      update()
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
  panel.innerHTML = `<div class="shelf-head"><div><b>${icon('layout', 21)}组件库</b><span>${page}</span></div><button type="button" data-close aria-label="收起组件库">${icon('x', 18)}</button></div>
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
    ext: '组件扩展',
    utility: '日常工具',
  }
  const family = (p) =>
    Object.keys(sets).find((key) => sets[key].includes(p.id)) ||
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
    else close()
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
