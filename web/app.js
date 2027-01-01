import { optional, sheet, registerMetrics } from './modules.js'
import { allowedCard, installed, registry, localPacks, requirePack, parsePacks } from './packs.js'
import {
  flowGraph,
  activityPreview,
  stepDirectory,
  sameThread,
  scrollHistory,
  windowHistory,
} from './project-view.js'
import { sceneWorkspace } from './scenes.js'
import { displayWorkspace } from './display-layout.js'
import { publish } from './work-events.js'
import { sampleOverview } from './overview.js'
import { sampleWorkspace, sampleColors, nativeOverview } from './examples.js'
import { background, workspaceStorage, canSync, request as desktopRequest } from './desktop.js'
import { workspace, slots } from './workspace.js'
import {
  customize,
  applyAppearance,
  restorePhotos,
  releasePhotos,
  photoBusy,
} from './personalize.js'
const loadCommands = optional(() => import('./commands.js'), 'commands')
const noop = () => {}
let live,
  setup,
  createProject,
  liveComposer,
  sendLive,
  endProject,
  liveGraph,
  liveDashboard,
  overviewOrder,
  emptyLibrary = () => ({ projects: [] }),
  addFiles,
  archiveDashboard,
  localComposer,
  mirror,
  mirrorDashboard,
  mirrorComposer,
  following = () => false,
  controlling = () => false,
  controlAction,
  controlBadge = noop,
  pendingReviewProjects,
  canSubmitSync,
  syncDialog,
  connectionDialog,
  syncSelectionChanged = noop,
  syncNow,
  connectSessions,
  disconnectSessions,
  paintTranslation = noop,
  stopTranslation = noop
const loadSessions = optional(() => import('./session-pack.js'), 'live', 'mirror', 'live-dashboard')
const loadMusic = optional(() => import('./music.js'), 'music')
const loadArchive = optional(() => import('./library.js'), 'live', 'live-dashboard')
const loadApps = optional(() => import('./applications.js'), 'desktop')
const loadOrganizer = optional(() => import('./organize.js'), 'organize')
const loadFocus = optional(() => import('./focus.js'), 'focus')
const loadBackdrop = optional(() => import('./ambient.js'), 'ambient')
const loadTranslation = optional(() => import('./tutor.js'), 'tutor')
const loadSelection = optional(() => import('./selection.js'), 'personal')
let music, packages
const openMusic = () => music?.openMusic(modal)
const $ = (s) => document.querySelector(s),
  root = $('#desktop'),
  side = $('#side'),
  main = $('#right'),
  pop = $('#pop'),
  foot = $('#foot')
function resize() {
  const editing = document.body.classList.contains('arranging')
  const w = innerWidth,
    h = innerHeight,
    W = Math.min(1860, Math.max(1540, (w / h) * 1000))
  root.style.width = W + 'px'
  const shelf = document.body.classList.contains('catalog-open')
    ? $('#widget-library').offsetWidth + 24
    : document.body.classList.contains('inspecting-frame')
      ? $('#frame-inspector').offsetWidth + 24
      : document.body.classList.contains('layers-open')
        ? $('#board-layers').offsetWidth + 24
        : 0
  root.style.left = (w - shelf) / 2 + 'px'
  const area = editing
    ? Math.min((w - 32 - shelf) / W, (h - 112) / 1000)
    : Math.min(w / W, h / 1000)
  root.style.transform = 'translate(-50%,-50%) scale(' + Math.max(0.1, area) + ')'
}
addEventListener('resize', resize)
resize()
const icons = {
  star: 'M12 2l3 6 6.7 1-4.8 4.8 1.1 6.8-6-3.1-6 3.1 1.1-6.8L2.3 9 9 8Z',
  layout: 'M3 4h18v16H3zM10 4v16M10 12h11',
  sliders:
    'M3 6h4m6 0h8M3 18h9m6 0h3M7 6a3 3 0 1 1 6 0 3 3 0 1 1-6 0M12 18a3 3 0 1 1 6 0 3 3 0 1 1-6 0',
  bolt: 'M14 2L4 14h7l-1 8L20 10h-7l1-8Z',
  sidebar: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16',
  orbit: 'M2 17H22M5 21H19M4 14A8 8 0 0 1 20 14M12 3V1',
  skip: 'M6 5l10 7-10 7zM18 5v14',
  pause: 'M8 6v12m8-12v12',
  importLog: 'M3 14v4q0 2 2 2h14q2 0 2-2v-4M12 3v12M7 10l5 5 5-5',
  calendar:
    'M7 3v4m10-4v4M3 10h18M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z',
  expand:
    'M4 10V5a1 1 0 0 1 1-1h5m4 0h5a1 1 0 0 1 1 1v5M4 14v5a1 1 0 0 0 1 1h5m4 0h5a1 1 0 0 0 1-1v-5',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  activity: 'M3 5v14h18M6 15l4-5 4 3 6-7',
  copy: 'M9 9h11v12H9z M5 15H3V3h12v2',
  home: 'M3 3h7v8H3z M14 3h7v5h-7z M3 15h7v6H3z M14 12h7v9h-7z',
  film: 'M5 5h14q3 0 3 3v9q0 3-3 3H5q-3 0-3-3V8q0-3 3-3z M10 9l6 3.5-6 3.5z',
  folder: 'M2 18V6Q2 4 4 4h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  term: 'M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3z M6 9l3 3-3 3m6 0h5',
  doc: 'M13 2H6Q4 2 4 4v16q0 2 2 2h12q2 0 2-2V9z M13 2v7h7 M8 13h8m-8 4h6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',
  x: 'M5 5l14 14 M5 19 19 5',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  next: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  check: 'M4 12l5 5L20 6',
  exchange: 'M3 10a9 9 0 0 1 15-5l3 3m0-6v6h-6 M21 14a9 9 0 0 1-15 5l-3-3m0 6v-6h6',
  history: 'M3 11a9 9 0 1 1 2 7M3 4v7h6 M12 7v6l4 2',
  trend: 'M3 18l6-7 4 3 8-10M14 4h7v7',
  cost: 'M4 5h15a2 2 0 0 1 2 2v12H5q-2 0-2-2V6q0-3 3-3h10 M21 10h-5a2 2 0 1 0 0 4h5',
  plus: 'M12 4v16M4 12h16',
  chart: 'M3 20h18M5 16V9m7 7V4m7 12v-5',
  send: 'M12 20V4m-7 7 7-7 7 7',
  wave: 'M4 10v4m4-9v14m4-16v18m4-15v12m4-8v4',
  model: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  shield: 'M12 2l8 4v6q-1 7-8 10-7-3-8-10V6z M9 12l2 2 4-4',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
  bell: 'M5 10a7 7 0 0 1 14 0q0 5 2 7H3q2-2 2-7z M10 20q2 3 4 0',
  cc: 'M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3z M10 9q-5-2-4 4 0 3 4 2m8-6q-5-2-4 4 0 3 4 2',
  play: 'M6 4l14 8-14 8z',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2z M8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  list: 'M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1',
  world: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3q9 9 0 18-9-9 0-18',
  music: 'M9 17V6l11-3v11m-11 3a3 3 0 1 1-6 0 3 3 0 1 1 6 0m11-3a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  chat: 'M4 17Q-2 5 12 3q12 1 9 12-3 6-12 5l-5 2zM8 11h.4m3.4 0h.4m3.4 0h.4',
  spark: 'M12 2q1 9 10 10-9 1-10 10Q11 13 2 12 11 11 12 2z',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21q0-7 8-7t8 7',
  back: 'M20 12H4m7-7-7 7 7 7',
  arrow2: 'M6 18 18 6M8 6h10v10',
  reset: 'M4 11a8 8 0 1 1 2 6M4 5v6h6',
  paper: 'M5 10l8-8q8-3 8 5L9 20q-8 4-7-5L13 4m3 3L7 16q0 3 2 2l7-7',
  pen: 'M3 21l2-6L17 3q4-2 4 4L9 19zM14 6l4 4',
}
const icon = (k, s = 20, sw = 1.8) =>
  '<svg width="' +
  s +
  '" height="' +
  s +
  '" fill="none" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="' +
  sw +
  '"><path d="' +
  icons[k] +
  '"/></svg>'
const mark = (
  w = 45,
) => `<svg width="${w}" height="${w}" viewBox="0 0 48 48" fill="none" aria-hidden="true">
  <path d="M6 27a18 18 0 0 1 34-11C30 8 22 28 6 27Z" fill="#96f9ed"/>
  <path d="M2 31c20 2 30-25 44-9-19-4-25 26-44 9Z" fill="#44dacb"/>
  <path d="M10 37c14 6 23-16 32-11a18 18 0 0 1-32 11" fill="#698fff"/>
  </svg>`
const fmt = (n) => n.toLocaleString('en-US'),
  esc = (s) =>
    String(s)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;'),
  dot = (c) => '<i class="dot" style="color:' + c + '"></i>',
  hue = sampleColors
const states = ['待处理', '执行中', '已完成'],
  colorState = ['#ffbd78', '#92adff', '#5ee4c4']
let current = -1,
  week = false,
  filter = -1,
  query = '',
  searchOn = false,
  toastId

const sample = sampleWorkspace(hue)
let archive = emptyLibrary()
let { projects, content, sessions } = live ?? sample
const isLive = () => projects === live?.projects
const isMirror = () => projects === mirror?.projects
const hasSyncEntry = () => canSync && installed('sessions')
const syncedProject = () => (isMirror() ? projects[current] : null)
const graphData = (p, i) => (p.recorded ? p.nodes : sample.graphData(p, i))
const inLibrary = () => projects !== sample.projects
function selectWorkspace(lib) {
  projects = lib.projects
  content = lib.content
  sessions = lib.sessions
  navigate(-1)
  dock()
}
let importing = false
$('#import-log').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files)
  e.target.value = ''
  if (importing || !files.length || !installed('archive')) return
  importing = true
  try {
    if (!addFiles) {
      ;({ emptyLibrary, addFiles, archiveDashboard, localComposer, overviewOrder } =
        await loadArchive())
      archive = emptyLibrary()
    }
    const { added, errors } = await addFiles(archive, files, hue)
    if (added) selectWorkspace(archive)
    if (errors.length) modal('部分文件无法导入', esc(errors.join('\n')))
    else notify('已导入 ' + added + ' 个会话。仅在本页保留，刷新后清除。')
  } catch {
    notify('会话导入失败，请检查文件后重试。')
  } finally {
    importing = false
  }
})
function dropNotes() {
  archive = emptyLibrary()
  selectWorkspace(live ?? sample)
}
function appendNote(p, text) {
  const a = sessions[current]
  a.push([
    new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
    'me',
    p.focus,
    text,
    '本地备注',
  ])
  p.draft = ''
  p.view = 'detail'
  p.category = 0
  p.searching = false
  p.term = ''
  p.threadTop = null
  p.focus = -1
  renderSide()
  project()
}
const steps = (d, m, c) =>
  m > 40
    ? '<div class="steps"><i style="background:linear-gradient(to right,' +
      c +
      ' ' +
      (d / m) * 100 +
      '%,#33475f 0)"></i></div>'
    : '<div class="steps" style="--p:' +
      c +
      '">' +
      Array.from({ length: m }, (_, i) => '<i class="' + (i < d ? 'ok' : '') + '"></i>').join('') +
      '</div>'
let prefs,
  focusTimer,
  starredOnly = false
const ephemeralStars = new WeakSet()
function bookmark(p, i) {
  return projects === sample.projects ? 'sample-' + i : p.synced ? p.bookmark : null
}
function starred(p, i) {
  const key = bookmark(p, i)
  return key ? prefs.state.bookmarks.includes(key) : ephemeralStars.has(p)
}
function toggleStar(i) {
  const p = projects[i]
  if (!p) return
  const key = bookmark(p, i)
  if (key) {
    const list = prefs.state.bookmarks.filter((x) => x !== key)
    if (!starred(p, i)) {
      if (list.length >= 64) return notify('星标已达到 64 个，可在个性化设置中清理。')
      list.unshift(key)
    }
    prefs.update({ bookmarks: list })
  } else if (ephemeralStars.has(p)) ephemeralStars.delete(p)
  else {
    ephemeralStars.add(p)
    notify('本次打开期间保持星标')
  }
  renderList()
  const btn = side.querySelector('[data-star="' + i + '"]')
  if (btn) btn.focus()
  else $('#star-filter')?.focus()
}
const mast = $('#mast')
mast.innerHTML = `<div class="brand row">${mark(42)}<b>汐屿</b><button id="packs-open" class="row" type="button" data-act="packs" aria-keyshortcuts="Control+Alt+P" title="组件市场 · 安装与更新 (Ctrl + Alt + P)">${icon('layout', 17)}组件市场</button><button type="button" id="links-open" data-act="links" title="墨忆与 KMP 双向同步">${icon('exchange', 17)}数据同步</button>
    <button id="rail-toggle" class="iconBtn" data-act="rail" title="收起项目栏" aria-label="收起项目栏" aria-controls="side" aria-expanded="true">${icon('sidebar', 21)}</button></div>
  <div class="quick-actions row"><button type="button" class="row" id="studio-open" data-act="studio" aria-keyshortcuts="Alt+J" title="智能联动与软件组件 (Alt + J)">${icon('spark', 18)}联动</button><button class="row" id="quick-open" data-act="commands" aria-keyshortcuts="Control+j" title="快捷操作 (Ctrl + J)">${icon('bolt', 18)}快捷</button><button class="row" id="market-open" data-act="market" title="主题市场与组件扩展">${icon('layout', 17)}主题</button></div>
  <div id="lookup"></div>
  <div class="row mast-end">
    <div class="desk-time row"><span id="desk-date"></span><span id="desk-clock" class="time number"></span></div>
    <div class="desk-tools row"><div class="widget-pair row"><button type="button" class="row" id="widgets-open" data-act="widgets" title="添加或移除组件">${icon('plus', 16)}组件库</button><button id="peek-open" data-act="peek" aria-keyshortcuts="Alt+Q" title="临时打开或放大组件 (Alt + Q)">速览</button></div>
    <button class="row" id="layout-open" data-act="layout" aria-keyshortcuts="Control+Shift+l" title="编辑布局 (Ctrl + Shift + L)">${icon('layout', 19)}布局</button>
    <button id="mo-open" data-act="backdrop" title="壁纸与海境设置">${icon('orbit', 21)}壁纸</button>
    <button class="row" id="settings-open" data-act="settings" aria-keyshortcuts="Control+," title="个性化">${icon('sliders', 19)}个性化</button></div></div>`

function rail(compact, redraw = true) {
  root.classList.toggle('compact', compact)
  const toggle = $('#rail-toggle')
  toggle.title = compact ? '展开项目栏' : '收起项目栏'
  toggle.setAttribute('aria-label', toggle.title)
  toggle.setAttribute('aria-expanded', String(!compact))
  if (redraw && current < 0 && prefs) dashboard()
  else canvas?.refresh()
}

function renderSide() {
  $('#lookup').innerHTML = searchOn
    ? `<div class="row">${icon('search', 19)}
      <input aria-label="输入项目关键词" type="search" placeholder="搜索项目" value="${esc(query)}" id="find" autocomplete="off">
      <button class="iconBtn" data-act="search" aria-label="关闭搜索">${icon('x', 17)}</button></div>`
    : `<button data-act="search" class="row" aria-label="搜索项目" aria-keyshortcuts="Control+k">${icon('search', 19)}搜索项目<kbd>Ctrl K</kbd></button>`
  side.innerHTML = `<div class="railCore"><button class="nav ${current === -1 ? 'chosen' : ''}" data-act="home"
    ${current === -1 ? 'aria-current="page"' : ''} title="项目总览" aria-label="项目总览">
    ${icon('home', 22)}<span>项目总览</span></button>
    <div class="row group">${isMirror() ? '我的会话' : '我的项目'}<span class="number">${projects.length}</span><i class="grow"></i>
    <button class="iconBtn" id="star-filter" title="仅看星标项目" aria-label="仅看星标项目" aria-pressed="${starredOnly}" data-act="starFilter">${icon('star', 17)}</button>
    ${isLive() ? '<button data-act="newLive" class="chip import" title="新建实时项目">' + icon('plus', 15) + '新建</button>' : ''}
    <button data-act="import" class="chip import" title="导入 DSH 导出包">${icon('importLog', 17)}导入</button></div>
    <div id="plist"></div></div><div id="focus-widget"></div><div id="sideFooter"></div>`
  focusTimer?.mount()
  if (!focusTimer) $('#focus-widget').hidden = true
  if (!installed('archive')) $('#side .group [data-act=import]')?.remove()
  renderList()
  canvas?.refresh()
}
function renderList() {
  let rows = ''
  const indices = projects.map((p, i) => ({ p, i, star: starred(p, i) }))
  indices.sort((a, b) => Number(b.star) - Number(a.star))
  $('#star-filter').setAttribute('aria-pressed', String(starredOnly))
  indices.forEach(({ p, i, star }) => {
    if (
      (starredOnly && !star) ||
      (filter !== -1 && filter !== p.state) ||
      !(p.name + p.title).toLowerCase().includes(query.toLowerCase())
    )
      return
    const badge = controlBadge(p) ?? p
    const status = badge.status ?? states[badge.state]
    const ratio = p.max ? Math.min(100, Math.round((100 * p.done) / p.max)) : 0
    const label = esc(
      p.name + ' · ' + status + ' · ' + p.done + ' / ' + p.max + (p.draft ? ' · 有草稿' : ''),
    )
    rows += `<div class="railRow"><button data-proj="${i}" style="--p:${p.c}" class="proj ${i === current ? 'chosen' : ''}"
      title="${label}" aria-label="${label}" ${current === i ? 'aria-current="page"' : ''}>
      <span class="projIcon">${icon(p.ico, 20)}
        <svg viewBox="0 0 50 50" aria-hidden="true" fill="none" stroke-width="2.3">
          <circle cx="25" cy="25" r="22.5" stroke="#c6e8ff22"/>
          <circle cx="25" cy="25" r="22.5" stroke="currentColor" stroke-linecap="round"
            transform="rotate(-90 25 25)" pathLength="100" stroke-dasharray="${ratio} 100"/>
        </svg>
      </span><div><div class="projTop sb"><span class="name">${esc(p.name)}</span></div>
        <div class="status" style="color:${colorState[badge.state]}">${dot(colorState[badge.state])}${esc(status)}
        ${p.draft ? '<span class="muted">· 草稿</span>' : ''}
        <span class="frac number">${p.done} / ${p.max}</span></div></div></button>
       <button class="pinStar iconBtn" data-star="${i}" title="${star ? '取消星标' : '标为星标'}" aria-label="${star ? '取消星标' : '标为星标'} · ${esc(p.name)}" aria-pressed="${star}">${icon('star', 17)}</button></div>`
  })
  $('#plist').innerHTML =
    rows ||
    (isLive() && !projects.length
      ? '<div class="live-empty">新建项目后，可在这里切换对话和查看进度。</div>'
      : '<div class="empty">没有匹配的项目<button class="chip" data-act="clear">清除筛选</button></div>')
  if (live || hasSyncEntry()) {
    const btn = (key, label, selected) =>
      '<button data-act="' + key + '" aria-pressed="' + selected + '">' + label + '</button>'
    $('#sideFooter').innerHTML =
      '<div class="live-tabs">' +
      (hasSyncEntry() ? btn('goSync', following() ? 'DSH · 同步' : '同步 DSH', isMirror()) : '') +
      (live ? btn('goLive', '实时', isLive()) : '') +
      (archive.projects.length ? btn('goArchive', '已导入', projects === archive.projects) : '') +
      btn('goSample', '示例', !inLibrary()) +
      '</div>'
    return
  }
  if (archive.projects.length) {
    $('#sideFooter').innerHTML =
      '<div id="local-source"><span class="muted small">' +
      (inLibrary() ? '本地会话' : '示例项目') +
      '</span><button data-act="switch">' +
      (inLibrary() ? '切换到示例' : '返回导入记录') +
      '</button></div>'
    return
  }
  $('#sideFooter').innerHTML =
    filter > 0
      ? '<button class="row sb pendingFilter" data-act="clear">仅看' +
        states[filter] +
        icon('x', 18) +
        '</button>'
      : '<button aria-pressed="' +
        (filter === 0) +
        '" class="row sb pendingFilter ' +
        (filter === 0 ? 'on' : '') +
        '" data-filter="0"><span class="row">' +
        icon('clock', 18) +
        '仅看待处理</span><span class="toggle"><i></i></span></button>'
}

const displayOrder = new Map()
function sortCards(order) {
  const section = main.querySelector('[data-sessions]')
  const list = section?.querySelector('.live-cards')
  if (!list || !section.querySelector('.session-sort')) return
  const mode = section.dataset.sessions
  if (order) displayOrder.set(mode, order)
  const selected = displayOrder.get(mode)
  if (!selected) return
  const cards = new Map(Array.from(list.children, (card) => [Number(card.dataset.proj), card]))
  if (cards.size !== projects.length) return
  for (const button of section.querySelectorAll('[data-order]'))
    button.setAttribute('aria-pressed', String(button.dataset.order === selected))
  list.replaceChildren(...overviewOrder(projects, selected).map((i) => cards.get(i)))
  if (order) list.scrollTop = 0
}
function dashboard() {
  stopTranslation()
  const scroll = main.querySelector('.live-cards')?.scrollTop
  const focused = document.activeElement?.dataset.order
  paintDashboard()
  sortCards()
  canvas?.refresh()
  const list = main.querySelector('.live-cards')
  if (list && scroll) list.scrollTop = scroll
  if (focused) main.querySelector('[data-order="' + focused + '"]')?.focus({ preventScroll: true })
}
function paintDashboard() {
  if (isMirror()) {
    main.innerHTML = mirrorDashboard(esc, fmt, icon)
    return
  }
  if (isLive()) {
    main.innerHTML = liveDashboard(projects, esc, fmt, icon)
    return
  }
  if (inLibrary()) {
    main.innerHTML = archiveDashboard(projects, esc, fmt, icon)
    return
  }
  sampleOverview(main, { projects, week, filter, states, colorState, esc, fmt, icon, prefs })
}

function nodeGraph(p, i) {
  if (p.live && !p.max)
    return (
      '<div class="live-first">' +
      icon('flow', 31) +
      '发送消息后，每轮对话将成为一个流程节点。</div>'
    )
  if (p.synced && !p.nodes.length) return '<div class="live-first">正在读取本机会话…</div>'
  if (p.live || p.synced) return liveGraph(p, icon, esc, fmt, colorState)
  return flowGraph(graphData(p, i), p.focus, !p.recorded && i === 0, icon, esc)
}
function summary(p, i) {
  const data = content[i],
    nd = graphData(p, i)[p.focus],
    hasNode = p.focus >= 0
  const last = p.log.filter((r) => !r.custom).at(-1),
    message = hasNode ? nd[4] : last ? last.answer : data.summary
  const title =
    p.recorded && !hasNode
      ? '最近的助手回复'
      : hasNode
        ? nd[0] + ' · 步骤详情'
        : last
          ? last.custom
            ? '补充要求'
            : '最新结论'
          : p.state === 2
            ? '项目结论'
            : '阶段结论'
  let actions = hasNode
    ? '<button class="chip" data-act="refer">' +
      icon('pen', 16) +
      (p.synced ? (controlling() ? '追问这一轮' : '起草后续问题') : '继续这一步') +
      '</button><button class="chip" data-jumpstep="' +
      p.focus +
      '">' +
      icon('thread', 16) +
      '查看过程消息</button>'
    : last
      ? '<button class="chip" data-act="original">' + icon('history', 16) + '原结论</button>'
      : ''
  if (!hasNode)
    actions += [...data.files, ...(p.rev ? [data.result] : [])]
      .map(
        (f, k) =>
          '<button class="chip" data-file="' + k + '">' + icon('doc', 16) + f[0] + '</button>',
      )
      .join('')
  return (
    '<div class="row sb"><div class="row"><h2>' +
    title +
    '</h2>' +
    (p.log.at(-1)?.custom && !hasNode
      ? '<button class="textbtn" style="color:var(--orange)" data-act="history">补充要求已记录 ' +
        icon('next', 15) +
        '</button>'
      : '') +
    '</div>' +
    (hasNode
      ? '<button class="textbtn" data-act="backResult">' + icon('back', 16) + '返回结论</button>'
      : '<button class="textbtn" data-act="copy">' + icon('copy', 16) + '复制</button>') +
    '</div><div class="resultText" tabindex="0">' +
    esc(message) +
    '</div><div class="row">' +
    actions +
    '</div>'
  )
}
const progressNames = {
  plan: ['list', '计划', 'var(--lilac)'],
  read: ['search', '读取', '#adbfda'],
  write: ['doc', '生成文件', 'var(--mint)'],
  ok: ['check', '执行成功', 'var(--mint)'],
  run: ['wave', '执行中', 'var(--blue)'],
  wait: ['clock', '等待', '#adbfda'],
  err: ['alert', '执行失败', '#ff9487'],
  diff: ['term', '文件变更', 'var(--lilac)'],
  approval: ['shield', '授权请求', 'var(--orange)'],
  ask: ['bell', '待确认', 'var(--orange)'],
  end: ['check', '完成', 'var(--mint)'],
  info: ['chat', '本地记录', 'var(--muted)'],
}
projects.forEach((p) =>
  Object.assign(p, {
    view: 'flow',
    category: 0,
    open: new Set(),
    threadTop: null,
    term: '',
    searching: false,
    jump: null,
  }),
)
Object.assign(icons, {
  flow: 'M2 9h6v6H2z M16 2h6v6h-6z M16 16h6v6h-6z M8 12h4M16 5h-2q-2 0-2 2v10q0 2 2 2h2',
  expand: 'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',
  shrink: 'M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6',
  unfold: 'M7 7l5-5 5 5M7 17l5 5 5-5M4 12h16',
  fold: 'M7 2l5 5 5-5M7 22l5-5 5 5M4 12h16',
  alert: 'M12 2 22 21H2z M12 9v5m0 3v.5',
  first: 'M5 4h14M12 20V8m-6 6 6-6 6 6',
  last: 'M5 20h14M12 4v12m-6-6 6 6 6-6',
  thread: 'M5 4h14q3 0 3 3v9q0 3-3 3H9l-5 3v-3q-2 0-2-3V7q0-3 3-3zM7 9h10M7 14h7',
})

function navHeader(p) {
  const badge = controlBadge(p) ?? p
  const btn = (key, ico, label) =>
    '<button class="row ' +
    (p.view === key ? 'on' : '') +
    '" data-view="' +
    key +
    '" aria-pressed="' +
    (p.view === key) +
    '">' +
    icon(ico, 20) +
    label +
    '</button>'
  return (
    '<div class="hdr sb"><div class="heading"><h1>' +
    esc(p.name) +
    '</h1><span class="badge" style="--p:' +
    colorState[badge.state] +
    '">' +
    dot(colorState[badge.state]) +
    esc(badge.status ?? states[badge.state]) +
    '</span></div><div class="row" style="gap:23px"><span class="caption">' +
    (p.recorded
      ? p.usage
        ? fmt(p.usage.input + p.usage.output) + ' Tokens'
        : '无用量记录'
      : '今日 ' + fmt(p.day) + ' Tokens') +
    '</span><div class="views8" role="group" aria-label="项目视图">' +
    btn('flow', 'flow', '流程图') +
    btn('detail', 'thread', '详情') +
    '</div></div></div>'
  )
}
function composer(p, compact) {
  if (p.synced) return mirrorComposer(p, compact, icon, esc)
  if (p.live) return liveComposer(p, compact, icon)
  if (p.recorded) return localComposer(icon, compact)
  const step = p.focus < 0 ? '' : graphData(p, current)[p.focus][0]
  const sample =
    '<button class="textbtn" data-act="sample" style="color:var(--blue)">' +
    icon('spark', 16) +
    '试填示例</button>'
  return (
    '<section class="entry">' +
    (compact
      ? ''
      : '<div class="row sb"><div class="row ref">' +
        icon('chat', 16) +
        '继续对话 · ' +
        esc(p.name) +
        (step ? ' / ' + step : '') +
        '</div>' +
        sample +
        '</div>') +
    '<textarea rows="2" maxlength="1800" id="draft" aria-label="继续完善' +
    esc(p.name) +
    '" placeholder="' +
    (step
      ? '继续「' + step + '」，补充要求或提问…'
      : compact
        ? '继续提问或补充要求…'
        : '补充要求、修改方案，或追问项目结论…') +
    '"></textarea>' +
    '<div class="row"><button class="chip" data-act="model">' +
    icon('model', 19) +
    p.model +
    icon('down', 15) +
    '</button><button class="chip" data-act="mode">' +
    icon('shield', 19) +
    p.mode +
    icon('down', 15) +
    '</button>' +
    (step && compact
      ? '<button class="chip" data-act="backResult" title="取消引用"><span class="draftRef8">' +
        step +
        '</span>' +
        icon('x', 13) +
        '</button>'
      : '') +
    '<i class="grow"></i>' +
    (compact ? sample : '<span class="small muted">Ctrl + Enter</span>') +
    '<button class="btn cta" id="send" title="Ctrl + Enter" data-act="send">模拟发送' +
    icon('send', 18, 2.2) +
    '</button></div></section>'
  )
}
function switchView(view, jump = null) {
  const p = projects[current]
  p.view = view
  if (view === 'flow') root.classList.remove('reading')
  if (jump !== null) {
    p.term = ''
    p.searching = false
    p.category = 0
    p.jump = jump
  }
  project()
}
function fileChip(i, k) {
  const x = content[i],
    f = [...x.files, x.result][k]
  return (
    '<button class="msgFile row" data-file="' +
    k +
    '">' +
    icon('doc', 17) +
    esc(f[0]) +
    icon('arrow2', 14) +
    '</button>'
  )
}
function copyText(str) {
  try {
    navigator.clipboard
      .writeText(str)
      .then(() => notify('已复制到剪贴板'))
      .catch(() => modal('复制内容', esc(str)))
  } catch {
    modal('复制内容', esc(str))
  }
}
function drawLine(e, idx, p, i) {
  const [time, type, step, text, hint, detail, files, model] = e
  const head = '<article class="item8 ',
    attrs = '" data-row="' + idx + '">'
  const copy =
    '<button class="msgCopy" title="复制消息" aria-label="复制消息" data-clip="' +
    idx +
    '">' +
    icon('copy', 16) +
    '</button>'
  const rowTime = '<time>' + time + '</time>'
  const currentStep = step >= 0 ? graphData(p, i)[step][0] : ''
  if (type === 'me')
    return (
      head +
      'me8' +
      attrs +
      '<div class="row byline">' +
      (model ? esc(model) + '　' : '') +
      (hint ? esc(hint) + '　' : '') +
      rowTime +
      '<span>你</span>' +
      copy +
      '</div><div class="msgbox">' +
      esc(text) +
      '</div></article>'
    )
  if (type === 'ai' || type === 'answer') {
    const a =
      type === 'answer'
        ? '<span style="color:var(--blue)">' +
          (idx >= initialCount[i] ? '最新结论' : i === 3 ? '项目结论' : '阶段结论') +
          '</span>'
        : ''
    return (
      head +
      'ai8' +
      attrs +
      '<span class="aiMark">' +
      mark(22) +
      '</span><div class="row byline"><b>' +
      (p.recorded && !p.live ? '助手' : 'DeepSeek') +
      '</b>' +
      a +
      rowTime +
      copy +
      '</div><div class="speech">' +
      esc(text) +
      '</div>' +
      (files
        ? '<div class="row msgFiles">' + files.map((k) => fileChip(i, k)).join('') + '</div>'
        : '') +
      '</article>'
    )
  }
  const [pic, tag, cl] = progressNames[type],
    expanded = p.open.has(idx),
    critical = type === 'ask' || type === 'approval'
  let showFile = typeof files === 'number' ? fileChip(i, files) : ''
  const focusBtn =
    step < 0
      ? ''
      : '<button class="stepLink" data-snap="' +
        idx +
        '">' +
        icon('flow', 16) +
        '流程图 · ' +
        esc(currentStep) +
        '</button>'
  const ref =
    step < 0
      ? ''
      : '<button class="stepLink" data-ref="' +
        idx +
        '">' +
        icon('pen', 16) +
        '针对这一步提问</button>'
  const sample =
    critical && !p.rev
      ? '<button data-act="sample" class="stepLink" style="color:var(--orange)">' +
        icon('spark', 16) +
        '试填回复</button>'
      : ''
  const cmd =
    expanded &&
    esc(detail)
      .split('\n')
      .map((l) =>
        l.startsWith('−')
          ? '<span class="minus8">' + l + '</span>'
          : l.startsWith('+')
            ? '<span class="plus8">' + l + '</span>'
            : l,
      )
      .join('\n')
  return (
    head +
    'proc8' +
    attrs +
    '<span class="bubble8" style="--event:' +
    cl +
    '" title="' +
    tag +
    '">' +
    icon(pic, 16.5) +
    '</span><button type="button" style="--event:' +
    cl +
    '" aria-expanded="' +
    expanded +
    '" class="eventBtn row ' +
    (expanded ? 'open' : '') +
    '" data-evt="' +
    idx +
    '"><b>' +
    esc(text) +
    '</b><span class="hint8 ' +
    (critical ? 'urgent' : '') +
    '">' +
    esc(critical && p.rev ? '已回复' : hint) +
    '</span><span class="grow"></span><span class="time8">' +
    time +
    '</span><span class="turn8">' +
    icon('next', 16) +
    '</span></button>' +
    (expanded
      ? '<div class="eventDetail">' +
        cmd +
        '<div class="row file8">' +
        showFile +
        sample +
        ref +
        focusBtn +
        '<i class="grow"></i>' +
        copy +
        '</div></div>'
      : '') +
    '</article>'
  )
}
const initialCount = sample.sessions.map((s) => s.length)

function visibleMessages(i, p) {
  const search = p.term.toLowerCase().trim(),
    a = []
  sessions[i].forEach((e, j) => {
    const [time, kind, step, name, hint, detail, f] = e,
      proc = !!progressNames[kind]
    if (p.category === 3 && p.recorded && kind !== 'ai') return
    if (
      (p.category === 1 && proc) ||
      (p.category === 2 && !proc) ||
      (p.category === 3 &&
        !p.recorded &&
        !(kind === 'write' || kind === 'diff' || kind === 'answer'))
    )
      return
    if (!search) {
      a.push(j)
      return
    }
    const values = [
      time,
      name,
      hint,
      detail,
      e[7],
      proc ? progressNames[kind][1] : kind === 'me' ? '用户' : 'DeepSeek',
      step >= 0 ? graphData(p, i)[step][0] : '',
    ]
    if (f != null)
      [f].flat().forEach((k) => values.push([...content[i].files, content[i].result][k][0]))
    if (values.join(' ').toLowerCase().includes(search)) a.push(j)
  })
  return a
}
function paintThread(reset = false, focus) {
  const i = current,
    p = projects[i],
    log = $('#log8')
  if (!log) return
  const a = visibleMessages(i, p)
  const before = reset ? 0 : p.threadTop
  const rows = sessions[i]
  const draw = (k) => drawLine(rows[k], k, p, i)
  const changed = (moved) => paintTranslation(p, log, rows, notify, a, moved)
  const windowed = windowHistory(log, p, a, rows, draw, changed, reset, focus)
  if (!windowed) {
    log.innerHTML =
      a.map(draw).join('') ||
      (p.synced && !p.detailVersion
        ? '<div class="live-first">正在读取本机会话…</div>'
        : p.live && !p.max
          ? '<div class="live-first">' +
            mark(50) +
            '<h2>' +
            (p.closed ? '会话已结束' : '开始一段新对话') +
            '</h2><span>此项目与其他会话隔离，终端与本地文件工具已关闭。</span></div>'
          : '<div class="empty">没有符合条件的消息<button class="chip" data-act="resetThread">显示全部消息</button></div>')
    changed(false)
  }
  if ($('#hits8')) $('#hits8').textContent = a.length + ' 条匹配'
  const exp = $('[data-act="expandAll8"]')
  const items = a.filter((k) => progressNames[sessions[i][k][1]])
  exp.disabled = !items.length
  exp.style.opacity = items.length ? '1' : '.38'
  const expanded = items.length > 0 && items.every((k) => p.open.has(k))
  exp.title = expanded ? '收起全部输出' : '展开全部输出'
  exp.setAttribute('aria-label', exp.title)
  exp.innerHTML = icon(expanded ? 'fold' : 'unfold', 18) + (expanded ? '全部收起' : '全部展开')
  if (p.jump !== null) {
    const target = log.querySelector('[data-row="' + p.jump + '"]')
    p.jump = null
    if (target) {
      log.scrollTop = target.offsetTop - 35
      target.classList.add('marked')
      setTimeout(() => target.classList.remove('marked'), 2400)
    }
  } else if (!windowed) log.scrollTop = before === null ? log.scrollHeight : before
  syncScroll()
}
function syncScroll(event) {
  const log = $('#log8')
  if (!log || current < 0 || (event && event.target !== log)) return
  scrollHistory(log)
  const bottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 2
  projects[current].threadTop = bottom ? null : log.scrollTop
  $('[data-act="first8"]').disabled = log.scrollTop < 2
  $('[data-act="last8"]').disabled = bottom
}
function renderConversation(p, i) {
  const btn = (key, g, title) =>
    '<button class="streamTool" title="' +
    title +
    '" aria-label="' +
    title +
    '" data-act="' +
    key +
    '">' +
    icon(g, 19) +
    '</button>'
  const full = root.classList.contains('reading')
  const filters = ['全部', '对话', '过程', p.recorded ? '回复' : '成果']
    .map(
      (f, j) =>
        '<button data-cat="' +
        j +
        '" aria-pressed="' +
        (p.category === j) +
        '" class="' +
        (p.category === j ? 'sel' : '') +
        '">' +
        f +
        '</button>',
    )
    .join('')
  const search = p.searching
    ? '<div class="threadHeadSearch row">' +
      icon('search', 18) +
      '<input type="search" value="' +
      esc(p.term) +
      '" id="threadSearch" placeholder="搜索当前项目的消息和输出" aria-label="搜索消息"><span class="caption" id="hits8"></span><button class="iconBtn" data-act="search8" aria-label="关闭搜索">' +
      icon('x', 17) +
      '</button></div>'
    : ''
  const ask = p.recorded
    ? null
    : p.rev && i < 2
      ? null
      : i === 0
        ? 3
        : i === 1
          ? 2
          : i === 2
            ? 2
            : null
  let hint = p.recorded
    ? '最新消息'
    : ask === null
      ? '查看最新结论'
      : ['第 12 秒缺少钟声音效', '等待确认归档范围', '正在测试窗口切换'][i]
  return (
    '<section class="threadPane surface"><div class="threadCore"><div class="row convoHead"><h2>' +
    esc(p.title) +
    '</h2><span class="dim">' +
    sessions[i].length +
    ' 条消息</span>' +
    (full
      ? '<span class="badge" style="--p:var(--orange);font-size:14px">' +
        (p.synced ? 'DSH 同步' : p.live ? '实时项目' : p.recorded ? '本地快照' : '本地演示') +
        '</span>'
      : '') +
    '<div class="grow"></div><div class="row convoFilters">' +
    filters +
    '</div><span class="sep8"></span><div class="row buttons8">' +
    btn('search8', 'search', '搜索消息') +
    btn('expandAll8', 'unfold', '展开全部输出') +
    btn('fullscreen8', full ? 'shrink' : 'expand', full ? '还原布局' : '放大详情') +
    '</div></div>' +
    search +
    '<div class="threadOuter"><div id="log8" tabindex="0" aria-label="完整项目会话" class="threadList"></div><div class="scrollTools">' +
    btn('first8', 'first', '跳到开头') +
    btn('last8', 'last', '跳到最新消息') +
    '</div></div>' +
    '</div><div class="stepsCore"><div class="task8 row"><button class="chip" data-view="flow" title="查看流程图">' +
    icon('flow', 17) +
    (p.recorded
      ? '已完成 ' + p.done + ' / ' + p.max + ' 轮'
      : '已完成 ' + p.done + ' / ' + p.max + ' 步') +
    '</button>' +
    steps(p.done, p.max, hue[3]) +
    '<div class="grow"></div><button class="taskHint" style="--p:' +
    colorState[p.state] +
    '" data-jumpstep="' +
    (ask === null ? -1 : ask) +
    '">' +
    dot(colorState[p.state]) +
    hint +
    icon('next', 14) +
    '</button></div>' +
    (full ? '' : stepDirectory(graphData(p, i), sessions[i], p.recorded, esc, icon)) +
    '</div>' +
    composer(p, true) +
    '</section>'
  )
}
function sendDisabled(p) {
  return !p.draft.trim() || !!(p.live && (p.busy || p.closed)) || (p.synced && !canSubmitSync(p))
}
function project() {
  const i = current,
    p = projects[i],
    thread = p.view === 'detail'
  if (!thread) stopTranslation()
  const previousLog = thread && $('#log8')
  main.innerHTML =
    navHeader(p) +
    (thread
      ? renderConversation(p, i)
      : '<div class="detail"><section class="surface graph"><div class="row sb"><div class="row"><h2>任务流程</h2><span class="caption"> /　' +
        esc(p.title) +
        '</span></div><div class="row"><span class="caption">' +
        (p.recorded
          ? p.max > 4
            ? '最近 4 轮 · 共 ' + p.max + ' 轮'
            : '共 ' + p.max + ' 轮'
          : '已完成 ' + p.done + ' / ' + p.max + ' 步') +
        '</span>' +
        steps(p.done, p.max, hue[3]) +
        '</div></div><div class="diagram">' +
        nodeGraph(p, i) +
        '</div></section><section class="surface result">' +
        summary(p, i) +
        activityPreview(sessions[i], p.focus, progressNames, icon, esc) +
        '</section>' +
        composer(p, false) +
        '</div>')
  if (thread && sameThread(previousLog, p)) $('#log8').replaceWith(previousLog)
  $('#draft').value = p.draft
  $('#send').disabled = sendDisabled(p)
  canvas?.refresh()
  if (thread) {
    paintThread()
    $('#log8').onscroll = syncScroll
  }
}
function jumpToStep(step) {
  const i = current,
    p = projects[i],
    rows = sessions[i]
  if (step === -1 && p.recorded) {
    switchView('detail', rows.length - 1)
    return
  }
  let k = rows.findLastIndex((r) =>
    step === -1 ? r[1] === 'answer' : r[2] === step && !!progressNames[r[1]] && r[1] !== 'end',
  )
  if (k < 0) k = rows.findLastIndex((r) => r[2] === step)
  if (k >= 0 && progressNames[rows[k][1]]) p.open.add(k)
  switchView('detail', Math.max(0, k))
}
function eventActions(d, button) {
  const p = projects[current],
    i = current
  if (!p) return false
  const k = +d.evt
  if (d.view) {
    if (p.view !== d.view) switchView(d.view)
    return true
  }
  if (d.cat !== undefined) {
    p.category = +d.cat
    p.threadTop = null
    project()
    return true
  }
  if (d.jumpmark !== undefined) {
    const row = +d.jumpmark
    if (progressNames[sessions[i][row][1]]) p.open.add(row)
    switchView('detail', row)
    $('#log8').focus({ preventScroll: true })
    return true
  }
  if (d.jumpstep !== undefined) {
    jumpToStep(+d.jumpstep)
    return true
  }
  if (d.snap !== undefined || d.ref !== undefined) {
    p.focus = sessions[i][+(d.snap ?? d.ref)][2]
    if (d.snap !== undefined) switchView('flow')
    else {
      project()
      $('#draft').focus()
    }
    return true
  }
  if (d.clip !== undefined) {
    const e = sessions[i][+d.clip]
    copyText(progressNames[e[1]] ? e[3] + '\n' + e[5] : e[3])
    return true
  }
  if (d.evt !== undefined) {
    const log = $('#log8'),
      top = log.scrollTop,
      idx = button.parentNode.offsetTop,
      open = !p.open.has(k)
    if (open) p.open.add(k)
    else p.open.delete(k)
    paintThread(false, k)
    const node = log.querySelector('[data-row="' + k + '"]')
    log.scrollTop = top + node.offsetTop - idx
    if (open && node.offsetTop + node.clientHeight > log.scrollTop + log.clientHeight - 9)
      log.scrollTop = node.offsetTop - 16
    node.querySelector('button').focus({ preventScroll: true })
    syncScroll()
    return true
  }
  switch (d.act) {
    case 'history':
      switchView('detail', sessions[i].length - 1)
      return true
    case 'search8':
      p.searching = !p.searching
      p.term = ''
      p.threadTop = null
      project()
      if (p.searching) $('#threadSearch').focus()
      return true
    case 'resetThread':
      p.category = 0
      p.searching = false
      p.term = ''
      p.threadTop = null
      project()
      return true
    case 'fullscreen8':
      root.classList.toggle('reading')
      project()
      return true
    case 'first8':
    case 'last8': {
      let log = $('#log8')
      log.scrollTop = d.act === 'first8' ? 0 : log.scrollHeight
      syncScroll()
      return true
    }
    case 'expandAll8': {
      const visible = visibleMessages(i, p).filter((t) => progressNames[sessions[i][t][1]])
      const closing = visible.every((t) => p.open.has(t)),
        log = $('#log8')
      const anchor = [...log.querySelectorAll('article')].find(
        (el) => el.offsetTop + el.clientHeight > log.scrollTop,
      )
      const off = anchor ? anchor.offsetTop - log.scrollTop : 0
      visible.forEach((t) => (closing ? p.open.delete(t) : p.open.add(t)))
      const bottom = p.threadTop === null
      paintThread(false, bottom || !anchor ? undefined : +anchor.dataset.row)
      if (!bottom && anchor)
        log.scrollTop = log.querySelector('[data-row="' + anchor.dataset.row + '"]').offsetTop - off
      syncScroll()
      return true
    }
  }
  return false
}

function navigate(i) {
  if (i >= 0 && !projects[i]) return
  if (i >= 0 && i !== current && prefs.current().opening !== 'last')
    projects[i].view = prefs.current().opening
  if (i >= 0 && !starred(projects[i], i)) starredOnly = false
  if (i < 0) starredOnly = false
  if (searchOn && prefs.current().compact) rail(true, false)
  syncSelectionChanged()
  current = i
  filter = -1
  query = ''
  searchOn = false
  pop.innerHTML = ''
  renderSide()
  if (i >= 0) $('#plist [aria-current]')?.scrollIntoView({ block: 'nearest' })
  root.classList.remove('reading')
  if (i < 0) dashboard()
  else project()
  if (isMirror()) syncNow()
}
// A background project should never replace the active conversation or steal focus.
let composing = false
root.addEventListener('compositionstart', () => {
  composing = true
})
root.addEventListener('compositionend', () => {
  composing = false
  const p = projects[current]
  if (p?.live || p?.synced) requestAnimationFrame(() => refreshLive(p))
})
function refreshSynced(previous, detailChanged) {
  if (!isMirror()) return
  backdrop.waiting(pendingReviews().length)
  const scroll = $('#plist')?.scrollTop ?? 0
  const gridScroll = $('.live-cards')?.scrollTop ?? 0
  current = previous ? projects.indexOf(previous) : -1
  if (previous && current === -1) {
    navigate(-1)
    notify('会话已从同步列表移除。')
    return
  }
  const count = $('.group .number')
  if (count) count.textContent = projects.length
  if (current < 0) {
    renderList()
    dashboard()
    if ($('.live-cards')) $('.live-cards').scrollTop = gridScroll
  } else if (detailChanged) refreshLive(previous)
  else renderList()
  $('#plist').scrollTop = scroll
}
function refreshLive(p) {
  if (p?.synced ? !isMirror() : !isLive()) return
  renderList()
  if (current < 0) return dashboard()
  if (p !== projects[current] || composing) return
  const el = document.activeElement
  const keep = el.id === 'draft' || el.id === 'threadSearch'
  const selection = keep ? [el.selectionStart, el.selectionEnd, el.scrollTop] : null
  project()
  if (keep) {
    const target = $('#' + el.id)
    target?.focus({ preventScroll: true })
    target?.setSelectionRange(selection[0], selection[1])
    if (target) target.scrollTop = selection[2]
  }
}

function send() {
  if (current < 0 || pop.children.length || composing) return
  let p = projects[current],
    data = content[current],
    text = p.draft.trim()
  if (!text) return
  if (p.synced && controlling()) return controlAction('send', p, { notify })
  if (p.synced) return copyText((p.focus < 0 ? '' : '关于' + p.nodes[p.focus][0] + '，') + text)
  if (p.live) return sendLive(p, refreshLive, notify)
  if (p.recorded) return appendNote(p, text)
  const custom = text !== data.example,
    step = p.focus < 0 ? '' : graphData(p, current)[p.focus][0]
  if (!custom) {
    p.rev++
    if (current < 2) {
      p.state = 2
      p.done = p.max
    }
  }
  let answer = custom
    ? '已在本次演示中记下「' +
      (step || p.name) +
      '」的补充要求：' +
      text +
      '\n未连接 DSH，未执行任务。'
    : data.answer
  const turn = { text, answer, step, custom, node: p.focus, model: p.model, mode: p.mode }
  p.log.push(turn)
  sample.appendTurn(p, current, turn)
  p.category = 0
  p.searching = false
  p.term = ''
  p.threadTop = null
  p.draft = ''
  p.focus = -1
  renderSide()
  project()
  if (custom) notify('已记入本项目的演示记录，当前结论保留。未调用模型。')
}

function modal(title, body, extra = '') {
  pop.innerHTML =
    '<section class="modal" role="dialog" aria-modal="true" aria-label="' +
    esc(title) +
    '"><div class="row sb"><h2>' +
    esc(title) +
    '</h2><button data-act="close" aria-label="关闭" class="iconBtn">' +
    icon('x') +
    '</button></div><div class="modalBody">' +
    body +
    '</div>' +
    extra +
    '</section>'
  $('#pop .iconBtn').focus()
}
function notify(msg) {
  let x = $('#notice')
  x.textContent = msg
  x.hidden = false
  clearTimeout(toastId)
  toastId = setTimeout(() => (x.hidden = true), 2800)
}
function dismiss() {
  pop.innerHTML = ''
}
function showOptions(which, p) {
  const list =
    which === 'model' ? ['DeepSeek', 'DeepSeek · 深度思考'] : ['默认权限', '只读', '每步确认']
  modal(
    which === 'model' ? '项目模型' : '权限模式',
    list
      .map(
        (v) =>
          '<button class="option ' +
          (v === p[which] ? 'sel' : '') +
          '" data-key="' +
          which +
          '" data-value="' +
          v +
          '">' +
          v +
          (v === p[which] ? icon('check') : '') +
          '</button>',
      )
      .join('') +
      '<div class="muted small" style="padding:10px 14px">仅用于本项目的界面演示。</div>',
  )
}
let desktopTools
const appOptions = {
  modal,
  notify,
  dismiss,
  icon,
  mark,
  esc,
  redraw: dock,
  onTool: openApp,
  organize: showOrganizer,
}
async function showOrganizer() {
  if (!requirePack('organizer')) return
  if (!canSync)
    return modal(
      '整理桌面',
      '请在 Windows 桌面版中预览分类、勾选文件并确认移动，也可以撤销上次整理。浏览器预览不会读取你的桌面。',
    )
  try {
    const module = await loadOrganizer()
    return await module.openOrganizer({
      ...appOptions,
      request: desktopRequest,
      openLibrary: installed('apps') ? () => desktopTools?.launch('0') : undefined,
    })
  } catch {
    unavailable()
  }
}
function pendingReviews() {
  return isMirror() ? pendingReviewProjects() : []
}
let backdrop = { footer: noop, waiting: noop, open: noop }
const backdropOptions = {
  ...background,
  jump() {
    const waiting = pendingReviews()
    if (!waiting.length) return notify('待审批列表已更新')
    const next = waiting[(waiting.indexOf(projects[current]) + 1) % waiting.length]
    if (next !== projects[current]) navigate(projects.indexOf(next))
    $('#plist [aria-current]')?.scrollIntoView({ block: 'nearest' })
    syncNow()
  },
}
function updateTime() {
  const now = new Date()
  $('#desk-date').textContent =
    now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' }) +
    '　' +
    now.toLocaleDateString('zh-CN', { weekday: 'short' })
  $('#desk-clock').textContent = now.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  })
}
setInterval(updateTime, 15000)
function dock() {
  foot.innerHTML =
    '<div class="demo"><b>' +
    (isMirror() ? 'DSH 会话' : isLive() ? '实时模式' : inLibrary() ? '本地快照' : '示例项目') +
    '</b><span class="row">' +
    dot(isLive() || isMirror() ? 'var(--mint)' : 'var(--orange)') +
    (isMirror()
      ? controlling()
        ? '双向交互'
        : '只读同步'
      : isLive()
        ? '仅对话'
        : inLibrary()
          ? '仅本页可见'
          : '模拟交互') +
    (!isMirror() && following() ? ' · DSH 同步中' : '') +
    '</span></div><div id="dock" class="row">' +
    (desktopTools?.dockHTML?.() || '') +
    '</div><div id="miniMusic" class="row"></div>'
  if (!desktopTools?.dockHTML) $('#dock').remove()
  if (music) music.mountPlayer($('#miniMusic'), icon, openMusic)
  else $('#miniMusic').remove()
  canvas?.refresh()
  updateTime()
  backdrop.footer()
  backdrop.waiting(pendingReviews().length)
}
function openApp(i) {
  dismiss()
  if (i === 1) return navigate(-1)
  if (i === 2) return act('import')
  if (i === 3) {
    if (isLive() && !projects.length) return act('newLive')
    if (isMirror() && !projects.length) return syncNow()
    if (current < 0) navigate(0)
    switchView('detail')
    $('#draft').focus()
    return
  }
  if (i === 8) openMusic(modal)
}
function act(key) {
  const p = projects[current],
    item = content[current]
  switch (key) {
    case 'packs':
      dismiss()
      return openPacks()
    case 'components':
      dismiss()
      return openComponents()
    case 'links':
      if (!installed('moyi') && !installed('kmp')) return openPacks()
      return useCanvas((c) => c.links.open())
    case 'market':
      return showMarket()
    case 'studio':
      return useStudio()
    case 'peek':
      return useCanvas((c) => c.peek.open())
    case 'widgets':
      return useCanvas((c) => c.open(true))
    case 'layout':
      return useCanvas((c) => c.open())
    case 'backdrop':
      if (requirePack('wallpaper')) return backdrop.open()
      return
    case 'home':
      navigate(-1)
      break
    case 'goSync':
      if (!mirror && hasSyncEntry())
        return activateSessions().then((ok) => {
          if (ok && mirror) act('goSync')
        })
      if (!mirror) return
      if (following()) return selectWorkspace(mirror)
      return syncDialog(modal)
    case 'controlMode':
      return syncDialog(modal)
    case 'connectSync':
    case 'connectControl':
    case 'readOnlySync':
      if (!mirror) return
      dismiss()
      if (!isMirror()) selectWorkspace(mirror)
      connectSessions(hue, syncedProject, refreshSynced, key === 'connectControl')
      return dock()
    case 'reviewApproval':
    case 'continueSync':
    case 'stopTurn':
      return controlAction(key, p, { modal, esc, dismiss, notify })
    case 'checkConnection':
      if (isMirror()) return connectionDialog(modal, esc)
      return
    case 'refreshConnection':
      dismiss()
      return syncNow()
    case 'syncNow':
      return syncNow()
    case 'stopSync':
      return modal(
        '断开 DSH 同步？',
        '将清空本页的同步记录和草稿。已提交至 DSH 的任务仍会继续执行。',
        '<div class="row"><button class="btn" data-act="close">取消</button><button class="btn cta" data-act="confirmDisconnect">断开并清空</button></div>',
      )
    case 'confirmDisconnect':
      disconnectSessions()
      return selectWorkspace(live ?? sample)
    case 'goLive':
      return selectWorkspace(live)
    case 'goSample':
      return selectWorkspace(sample)
    case 'goArchive':
      return selectWorkspace(archive)
    case 'newLive':
      if (!live) return
      if (live.projects.length >= 16)
        return notify('每页最多 16 个实时项目。刷新会清空所有项目，请先保存需要的内容。')
      modal(
        '新建实时项目',
        setup,
        '<div class="row"><button class="btn cta" data-act="createLive">创建项目</button><button class="btn" data-act="close">取消</button></div>',
      )
      $('#live-name').focus()
      break
    case 'createLive': {
      const name = $('#live-name').value.trim()
      if (!name) {
        $('#live-name').focus()
        return notify('请输入项目名称。')
      }
      const i = live.projects.length
      createProject(name, $('#live-model').value, hue[i % hue.length])
      if (!isLive()) selectWorkspace(live)
      navigate(i)
      $('#draft').focus()
      break
    }
    case 'stopLive':
      modal(
        '结束这个会话？',
        '正在进行的请求将停止。本页保留消息和用量，结束后无法继续追问。已产生的 API 用量仍可能计费。',
        '<div class="row"><button class="btn" data-act="close">取消</button><button class="btn cta" data-act="confirmStop">结束会话</button></div>',
      )
      break
    case 'confirmStop':
      dismiss()
      endProject(p, refreshLive)
      break
    case 'switch':
      selectWorkspace(inLibrary() ? sample : archive)
      break
    case 'import':
      if (!requirePack('archive')) return
      modal(
        '导入 DSH 会话',
        '请在 DSH 中使用 /export 导出会话，再选择 ZIP 或其中的 session.v4.jsonl。\n\n仅在当前页面内解析。工具参数、文本输出可能含敏感信息，请留意屏幕隐私。刷新页面将清空导入数据和备注。',
        '<div class="row"><button class="btn cta" data-act="choose">选择会话文件</button><button class="btn" data-act="close">取消</button></div>',
      )
      break
    case 'choose':
      dismiss()
      $('#import-log').click()
      break
    case 'forget':
      modal(
        '清空本次导入？',
        '这会清除本页中的所有导入记录和备注，原文件保持不变。',
        '<div class="row"><button class="btn" data-act="close">取消</button><button class="btn cta" data-act="confirmForget">清空</button></div>',
      )
      break
    case 'confirmForget':
      dropNotes()
      break
    case 'close':
      dismiss()
      break
    case 'settings':
      return customize({
        prefs,
        modal,
        dismiss,
        icon,
        apply: applyPreferences,
        focus: focusTimer,
        notify,
        clearStars: () => {
          starredOnly = false
          renderList()
        },
      })
    case 'commands':
      return Promise.all([loadCommands(), ensureCanvas()])
        .then(([commands]) => commandMenu(commands.openCommands))
        .catch(unavailable)
    case 'starFilter':
      starredOnly = !starredOnly
      renderList()
      break
    case 'rail':
      prefs.edit({ compact: !root.classList.contains('compact') })
      return rail(prefs.current().compact)
    case 'search':
      if (!searchOn && root.classList.contains('compact')) rail(false)
      searchOn = !searchOn
      query = ''
      renderSide()
      if (searchOn) $('#find').focus()
      else {
        if (prefs.current().compact) rail(true)
        $('#lookup button').focus()
      }
      break
    case 'clear':
      starredOnly = false
      query = ''
      filter = -1
      searchOn = false
      renderSide()
      if (current < 0) dashboard()
      break
    case 'model':
    case 'mode':
      showOptions(key, p)
      break
    case 'sample':
      if (p.draft.trim() && p.draft !== item.example) {
        modal(
          '保留已有输入？',
          '当前草稿中已有内容。可以保留草稿，或用示例内容替换。',
          '<div class="row"><button class="btn" data-act="close">保留草稿</button><button class="btn cta" data-act="useExample">替换为示例</button></div>',
        )
        break
      }
    case 'useExample':
      dismiss()
      p.draft = item.example
      $('#draft').value = p.draft
      $('#draft').focus()
      $('#send').disabled = false
      renderList()
      break
    case 'send':
      send()
      break
    case 'refer':
      $('#draft').focus()
      break
    case 'original':
      modal(p.name + ' · 原结论', esc(item.summary))
      break
    case 'copy': {
      let text = $('.resultText').textContent
      try {
        navigator.clipboard
          .writeText(text)
          .then(() => notify('已复制到剪贴板'))
          .catch(() => modal('选中并复制', esc(text)))
      } catch {
        modal('选中并复制', esc(text))
      }
      break
    }
    case 'backResult':
      p.focus = -1
      project()
      break
  }
}
root.addEventListener('click', (e) => {
  if (!prefs) return
  if (e.target === pop) {
    dismiss()
    return
  }
  const el = e.target.closest('button')
  if (!el || el.disabled) return
  const d = el.dataset
  if (eventActions(d, el)) return
  if (d.order) return sortCards(d.order)
  if (d.act) return act(d.act)
  if (d.star !== undefined) return toggleStar(+d.star)
  if (d.proj !== undefined) return navigate(+d.proj)
  if (d.app !== undefined) return desktopTools.launch(d.app)
  if (d.time !== undefined) {
    week = !!+d.time
    prefs.edit({ period: week ? 'week' : 'day' })
    dashboard()
    main.querySelector('[data-time="' + d.time + '"]')?.focus({ preventScroll: true })
    return
  }
  if (d.filter !== undefined) {
    filter = filter === +d.filter ? -1 : +d.filter
    const inCard = !!el.closest('#dash')
    renderList()
    if (current < 0) dashboard()
    const origin = inCard ? main : side
    origin.querySelector('[data-filter="' + d.filter + '"]')?.focus({ preventScroll: true })
    return
  }
  let p = projects[current]
  if (!p) return
  if (d.node !== undefined) {
    p.focus = p.focus === +d.node ? -1 : +d.node
    project()
    main.querySelector('[data-node="' + d.node + '"]')?.focus({ preventScroll: true })
    return
  }
  if (d.file !== undefined) {
    let f = [...content[current].files, content[current].result][+d.file]
    modal(f[0], esc(f[1]))
    return
  }
  if (d.key) {
    p[d.key] = d.value
    dismiss()
    project()
  }
})
root.addEventListener('input', (e) => {
  if (e.target.id === 'draft') {
    let p = projects[current],
      before = !!p.draft
    if (p.synced) p.draftRevision++
    p.draft = e.target.value
    $('#send').disabled = sendDisabled(p)
    if (before !== !!p.draft) renderList()
  }
  if (e.target.id === 'threadSearch') {
    projects[current].term = e.target.value
    paintThread(true)
  }
  if (e.target.id === 'find') {
    query = e.target.value
    renderList()
  }
})
document.addEventListener('keydown', (e) => {
  if (e.isComposing || !prefs || canvas?.editing || document.querySelector('dialog[open]')) return
  if (
    !e.defaultPrevented &&
    !e.repeat &&
    !pop.children.length &&
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey
  ) {
    const key = e.key.toLowerCase()
    if ((key === 'q' && !canvas) || (key === 'j' && !studio)) {
      e.preventDefault()
      return act(key === 'q' ? 'peek' : 'studio')
    }
  }
  if (!pop.children.length && (e.ctrlKey || e.metaKey) && !root.classList.contains('reading')) {
    const key = e.key.toLowerCase()
    if (e.shiftKey && key === 'l') {
      e.preventDefault()
      return act('layout')
    }
    if (key === 'j' || key === ',') {
      e.preventDefault()
      return act(key === 'j' ? 'commands' : 'settings')
    }
    if (e.altKey && key === 'p') {
      e.preventDefault()
      if (!e.repeat) openPacks()
      return
    }
    if (e.altKey && key === 'm') {
      e.preventDefault()
      if (!e.repeat) openComponents()
      return
    }
    if (e.altKey && ['1', '2', '3'].includes(key)) {
      e.preventDefault()
      return switchPreset(+key - 1)
    }
  }
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === 'k' &&
    !pop.children.length &&
    !root.classList.contains('reading')
  ) {
    e.preventDefault()
    if (!searchOn) act('search')
    $('#find')?.select()
    return
  }
  if (e.key === 'Enter' && e.target.id === 'live-name') {
    e.preventDefault()
    return act('createLive')
  }
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === 'f' &&
    current >= 0 &&
    !pop.children.length &&
    projects[current].view === 'detail'
  ) {
    e.preventDefault()
    if (!projects[current].searching) eventActions({ act: 'search8' })
    $('#threadSearch').select()
    return
  }
  if (e.key === 'Escape') {
    if (pop.children.length) dismiss()
    else if (current >= 0 && projects[current].view === 'detail' && projects[current].searching)
      eventActions({ act: 'search8' })
    else if (root.classList.contains('reading')) eventActions({ act: 'fullscreen8' })
    else if (searchOn) act('search')
    else if (current >= 0 && projects[current].focus >= 0) act('backResult')
    else if (current >= 0) navigate(-1)
  }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id === 'draft') {
    e.preventDefault()
    if (!e.repeat) send()
  }
  if (e.key === 'Tab' && pop.children.length) {
    const btns = [
        ...pop.querySelectorAll(
          'button:not(:disabled),input:not([hidden]):not(:disabled):not([type=file]),textarea:not(:disabled),select:not(:disabled)',
        ),
      ].filter((el) => el.getClientRects().length),
      idx = btns.indexOf(document.activeElement)
    if (!btns.length) return
    e.preventDefault()
    btns[(idx + (e.shiftKey ? -1 : 1) + btns.length) % btns.length].focus()
  }
})
addEventListener('resize', () => {
  if (current < 0 && prefs) dashboard()
  else canvas?.refresh()
})

const usesCanvas = (profile) =>
  Object.values(profile.frames).some((page) => Object.keys(page).some(allowedCard))
function applyPreferences() {
  const settings = prefs.current()
  if (!canvas && usesCanvas(settings)) void useCanvas((c) => c.refresh())
  applyAppearance(prefs)
  week = settings.period === 'week'
  // Class changes leave the mounted conversation and unsent text intact.
  rail(settings.compact)
  focusTimer?.configure(prefs.state.minutes, prefs.state.rest)
  backdrop.footer()
}
function switchPreset(active) {
  if (!prefs.update({ active })) return
  applyPreferences()
  notify('已切换到「' + slots[active] + '」')
}
function commandMenu(openCommands) {
  const project = projects[current]
  const protect =
    (fn) =>
    (...args) => {
      if (!project || project !== projects[current]) return notify('当前项目已变化，请重新选择。')
      return fn(...args)
    }
  const items = []
  const add = (title, icon, subtitle, run, keywords = '') =>
    items.push({ title, icon, subtitle, run, keywords })
  add('项目总览', 'home', '查看用量与进度', () => navigate(-1))
  if (project) {
    add(
      '任务流程',
      'flow',
      project.name,
      protect(() => switchView('flow')),
    )
    add(
      '会话详情',
      'chat',
      project.name,
      protect(() => switchView('detail')),
    )
    add(
      starred(project, current) ? '取消项目星标' : '标为星标',
      'star',
      project.name,
      protect(() => toggleStar(current)),
    )
  }
  add(
    '组件市场',
    'layout',
    '选择并单独管理每个组件',
    () => openPacks(),
    '组件管理 安装 卸载 Ctrl Alt P',
  )
  add(
    '编辑布局',
    'sliders',
    '拖动组件、调整大小与还原排列',
    () => act('layout'),
    '自定义 排列 窗格',
  )
  add(
    '组件库',
    'layout',
    '添加或移除组件',
    () => act('widgets'),
    '天气 日历 待办 便签 系统资源监控 倒数日',
  )
  if (installed('market'))
    add('主题市场', 'spark', '浏览、一键套用与分享桌面', () => act('market'), '市场 分享 导入')
  if (installed('extensions'))
    add(
      '组件扩展',
      'layout',
      '导入、预览和管理第三方组件',
      () => showMarket('extensions'),
      '组件 导入 扩展',
    )
  if (installed('moyi') || installed('kmp'))
    add(
      '数据同步',
      'exchange',
      '墨忆日记与 KMP 卡盒',
      () => act('links'),
      '双向同步 待办 哪里不会点哪里',
    )
  add(
    '跨屏工作台',
    'layout',
    '管理多显示器布局与共享卡片',
    openComponents,
    '跨屏 移动 复制 联动 共享 备份 Ctrl Alt M',
  )
  if (installed('studio'))
    add('智能联动', 'spark', '用自然语言配置桌面和自动化规则', () => useStudio(), 'Alt J 自动化')
  if (installed('software'))
    add(
      '软件组件',
      'home',
      '把播放器、下载工具和其他应用放到桌面',
      () => useStudio('apps'),
      '网易云音乐 QQ音乐 百度网盘',
    )
  add('组件速览', 'expand', '不改布局，临时打开或放大组件', () => act('peek'), 'Alt Q')
  if (installed('moyi'))
    add('墨忆速记', 'pen', '新建本地日记', () => canvas.personal.writeDiary(), '墨忆日记 心情')
  if (installed('kmp'))
    add(
      '新建知识卡片',
      'doc',
      '保存问题、解答和来源',
      () => canvas.personal.makeCard(),
      'KMP 知识卡盒',
    )
  if (installed('translation')) add('实时翻译', 'cc', '打开项目详情，按需开启翻译', openTranslation)
  if (installed('explain'))
    add(
      '划词讲解',
      'spark',
      '粘贴内容，预览提问草稿',
      () => canvas.personal.explain(),
      'KMP 哪里不会点哪里',
    )
  for (const item of canvas.utilities())
    add('打开' + item.name, item.glyph, '组件速览', () => canvas.peek.open(item.id), item.desc)
  if (installed('scenes'))
    add(
      '动态布局',
      'sliders',
      '按时间、项目状态或屏幕比例切换方案',
      () => {
        act('settings')
        document.querySelector('[data-studio-tab=scenes]')?.click()
      },
      '场景 切换 规则 多屏',
    )
  add('个性化', 'sliders', '外观、布局与组件偏好', () => act('settings'), '设置 主题 颜色')
  if (installed('apps') && desktopTools?.launch)
    add('应用库', 'home', '查找、分类和启动本机应用', () => desktopTools.launch('0'))
  if (installed('dock') && desktopTools?.launch)
    add('Dock 快捷栏', 'layout', '固定、移动和管理 Dock 应用', () => desktopTools.launch('0'))
  if (installed('organizer')) add('整理桌面', 'model', '查看分类与整理预览', showOrganizer)
  if (music) add('本地音乐', 'music', '播放队列和音量', openMusic, '播放器')
  if (focusTimer)
    add(
      focusTimer.label(),
      'clock',
      '专注计时与休息',
      () => {
        if (!prefs.current().timer) {
          prefs.edit({ timer: true })
          applyPreferences()
        }
        focusTimer.toggle()
      },
      '番茄钟 计时器',
    )
  if (installed('archive')) add('导入会话', 'importLog', '从本地导出包打开', () => act('import'))
  if (installed('wallpaper')) add('查看壁纸', 'orbit', '原画与海境设置', () => act('backdrop'))
  if (isLive()) add('新建实时项目', 'plus', '设置模型与项目名称', () => act('newLive'))
  if (hasSyncEntry()) add('同步 DSH', 'chat', '查看同步入口', () => act('goSync'))
  if (live && !isLive()) add('实时项目', 'chat', '切换到实时工作区', () => act('goLive'))
  if (inLibrary()) add('示例项目', 'spark', '切换到示例工作区', () => act('goSample'))
  if (archive.projects.length && projects !== archive.projects)
    add('已导入', 'doc', '切换到本地快照', () => act('goArchive'))
  slots.forEach((name, i) =>
    add(
      '切换到「' + name + '」',
      'sliders',
      'Ctrl + Alt + ' + (i + 1),
      () => switchPreset(i),
      '方案',
    ),
  )
  for (const node of document.querySelectorAll('#dock [data-app]')) {
    const id = node.dataset.app
    if (id.length === 64)
      add(node.getAttribute('aria-label'), 'arrow2', '启动 Dock 应用', () =>
        desktopTools.launch(id),
      )
  }
  // Re-resolve by object identity: a sync poll may reorder or remove a row while the menu is open.
  const links = projects.map((p, i) => ({
    title: p.name,
    subtitle: (starred(p, i) ? '星标 · ' : '') + p.title,
    icon: p.ico,
    kind: 'project',
    run() {
      const n = projects.indexOf(p)
      if (n < 0) return notify('该项目已不在当前列表中。')
      navigate(n)
    },
  }))
  items.splice(1, 0, ...links)
  const insert = protect(insertDraft)
  openCommands({
    modal,
    dismiss,
    icon,
    esc,
    notify,
    items,
    snippets: prefs.state.snippets,
    saveSnippets: (snippets) => prefs.update({ snippets }),
    insert: project && !$('#draft')?.disabled ? insert : null,
  })
}

function insertDraft(text) {
  if (typeof text !== 'string' || !text.trim()) return false
  const target = $('#draft')
  if (!projects[current] || !target || target.disabled || !target.getClientRects().length) {
    notify('请先打开可输入的项目，或复制提问后再使用。')
    return false
  }
  const next = target.value + (target.value && !target.value.endsWith('\n') ? '\n' : '') + text
  if (target.maxLength > 0 && next.length > target.maxLength) {
    notify('加入指令会超出草稿长度，已保留原内容。')
    return false
  }
  target.value = next
  target.dispatchEvent(new Event('input', { bubbles: true }))
  target.focus()
  target.setSelectionRange(next.length, next.length)
  target.scrollTop = target.scrollHeight
  return true
}

let canvas, studio, center, creatingCenter
let creatingCanvas,
  creatingStudio,
  clearThemeUndo = () => {}
const loadDesigner = optional(
  () => import('./canvas.js'),
  'canvas',
  'widgets',
  'peek',
  'widget-flow',
  'frame-inspector',
)
const loadStudio = optional(() => import('./studio-host.js'), 'studio')
const loadMarket = optional(() => import('./market.js'), 'market', 'extensions')
const readyStore = async () => {
  if (!installed('extensions')) return
  const { market } = await import('./market-store.js')
  await market.ready()
  return market
}
function ensureCanvas() {
  return (creatingCanvas ??= Promise.all([loadDesigner(), readyStore()])
    .then(async ([module, market]) => {
      await module.prepareCanvas()
      canvas = module.createCanvas({
        market,
        root,
        prefs,
        resize,
        icon,
        notify,
        footer: () => backdrop.footer(),
        insertDraft,
        software: {
          catalog: () => studio?.software?.catalog() || [],
          sync: (...args) => studio?.software?.sync(...args),
        },
        visibility: prefs.visibility,
      })
      if (!root.inert) canvas.refresh()
      return canvas
    })
    .catch((e) => {
      creatingCanvas = null
      throw e
    }))
}
function unavailable() {
  notify('组件加载失败，请重试或检查安装文件。')
}
function useCanvas(run) {
  if (canvas) return run(canvas)
  return ensureCanvas().then(run).catch(unavailable)
}
function ensureStudio() {
  return (creatingStudio ??= Promise.all([loadStudio(), ensureCanvas()])
    .then(async ([module]) => {
      studio = await module.createStudio({
        icon,
        esc,
        notify,
        desktop: desktopTools,
        prefs,
        switchPreset,
        getCanvas: () => canvas,
      })
      studio.start()
      if (!root.inert) canvas.refresh()
      return studio
    })
    .catch((e) => {
      creatingStudio = null
      throw e
    }))
}
function useStudio(page) {
  if (!page && !installed('studio') && installed('software')) page = 'apps'
  if (!requirePack(page === 'apps' ? 'software' : 'studio')) return
  if (studio) return studio.open(page)
  return ensureStudio()
    .then((s) => s.open(page))
    .catch(unavailable)
}
async function resumeStudio() {
  try {
    const text = canSync
      ? document.querySelector('meta[name=xiyu-studio]')
        ? await desktopRequest('studio.load')
        : null
      : localStorage.getItem('xiyu.studio.v1')
    const state = text && JSON.parse(text)
    return !!(
      (installed('studio') && state?.rules?.length) ||
      (installed('software') && Object.keys(state?.bindings || {}).length)
    )
  } catch {
    return true
  }
}
async function showMarket(
  section = !installed('market') && installed('extensions') ? 'extensions' : 'market',
) {
  if (!requirePack(section)) return
  try {
    const [module] = await Promise.all([
      loadMarket(),
      import('./market-store.js').then(({ market }) => market.ready()),
    ])
    clearThemeUndo = module.clearThemeUndo
    module.openMarket({
      section,
      prefs,
      modal,
      dismiss,
      notify,
      apply: applyPreferences,
      icon,
      esc,
      openLibrary: () => useCanvas((c) => c.open(true)),
    })
  } catch {
    unavailable()
  }
}
const loadCenter = optional(() => import('./components.js'), 'components')
const nativeScreens = canSync && !!document.querySelector('meta[name=xiyu-cross-screen]')
let initialized = false
const crossKey = 'xiyu.cross-screen.v1'
function enabled() {
  if (nativeScreens) return !!prefs.describe?.().multi
  try {
    return localStorage.getItem(crossKey) === '1'
  } catch {
    return false
  }
}
async function setEnabled(on) {
  if (nativeScreens) {
    const active = await desktopRequest('display.multi', { enabled: on })
    void prefs.checkDisplay()
    return active === true
  }
  if (on) localStorage.setItem(crossKey, '1')
  else localStorage.removeItem(crossKey)
  return on
}
function getCenter() {
  return (creatingCenter ??= loadCenter()
    .then(async (m) => {
      center = m.createCenter({
        prefs,
        notify,
        apply: applyPreferences,
        getCanvas: () => canvas,
        editLayout: () => act('layout'),
        native: nativeScreens,
        enabled,
        setEnabled,
      })
      await center.sync()
      return center
    })
    .catch((error) => {
      creatingCenter = null
      throw error
    }))
}
function openComponents() {
  if (marketKey && !installed('crossScreen')) return openPacks('crossScreen')
  getCenter()
    .then((hub) => {
      if (!document.querySelector('dialog[open]')) hub.open()
    })
    .catch(() => notify('跨屏工作台暂时不可用，请检查安装文件。'))
}
function restoreComponents() {
  if (!initialized || (marketKey && !installed('crossScreen'))) return
  if (center) return center.sync()
  if (enabled()) return getCenter().catch(() => notify('跨屏工作台未加载，请在组件库中重试。'))
}
window.addEventListener('storage', (e) => {
  if (prefs && !nativeScreens && (e.key === crossKey || e.key === null)) void restoreComponents()
})
window.addEventListener('xiyu:open-components', openComponents)
function standaloneApps() {
  // Software cards can request one approved app without starting the Dock.
  const known = new Map()
  async function apps() {
    if (!canSync) return []
    const items = await desktopRequest('apps.list')
    known.clear()
    for (const item of items) if (/^[a-f0-9]{64}$/.test(item.id)) known.set(item.id, item)
    return [...known.values()]
  }
  const call = async (method, id) => {
    if (!canSync || !/^[a-f0-9]{64}$/.test(id)) return false
    if (!known.size) await apps()
    return known.has(id) && desktopRequest(method, { id })
  }
  return { apps, appIcon: (id) => call('apps.icon', id), openApp: (id) => call('apps.launch', id) }
}
const marketKey = document.querySelector('meta[name=xiyu-components]')?.content
let cleanupSelection
const featureButtons = ['links-open', 'market-open', 'studio-open', 'mo-open'].map((id) => {
  const node = document.getElementById(id)
  const placeholder = document.createComment(id)
  node.before(placeholder)
  return { id, node, placeholder, title: node.title, label: node.lastChild.textContent }
})
async function initializePacks() {
  const mode = document.querySelector('meta[name=xiyu-packs]')?.content
  const native = mode === 'native' && canSync
  let storage
  if (native) {
    storage = {
      read: () => desktopRequest('packs.load'),
      write: (value, previous) => desktopRequest('packs.save', { value, previous }),
      watch: (update) =>
        window.chrome.webview.addEventListener('message', ({ data }) => {
          if (data?.type === 'xiyu.updated' && data.method === 'packs.save') void update()
        }),
    }
  } else {
    try {
      storage = localPacks(localStorage, !mode)
    } catch {
      storage = {
        read: () => {
          throw Error()
        },
      }
    }
  }
  const hooks = { before: beforeChange, apply: hotChange, notify }
  const { componentClient, localClient } = await import('./component-client.js')
  if (marketKey) {
    let previous = []
    try {
      const { value } = await storage.read()
      if (value) previous = parsePacks(value)
    } catch {
      /* A damaged old list cannot prevent using a verified installation. */
    }
    packages = await componentClient({ ...hooks, key: marketKey, previous })
  } else packages = localClient(await registry(storage, notify, !!mode), hooks)
  registerMetrics(
    () => packages.status.installed,
    () => prefs?.describe?.(),
    packages.traffic,
  )
  await mountEntries()
}
async function mountEntries() {
  const show = {
    'links-open': installed('moyi') || installed('kmp'),
    'market-open': installed('market') || installed('extensions'),
    'studio-open': installed('studio') || installed('software'),
    'mo-open': installed('wallpaper'),
  }
  for (const { node, id, placeholder, title, label } of featureButtons) {
    if (!show[id]) node.remove()
    else {
      if (!node.isConnected) placeholder.after(node)
      node.title = title
      node.lastChild.textContent = label
    }
  }
  if (installed('scenes') || installed('designer')) await sheet('scenes').catch(unavailable)
  document.body.classList.toggle('plain-desk', !installed('wallpaper'))
  root.classList.toggle('without-dock', !installed('dock'))
  const studioButton = $('#studio-open'),
    marketButton = $('#market-open')
  if (studioButton && !installed('studio')) {
    studioButton.lastChild.textContent = '软件'
    studioButton.title = '软件组件 (Alt + J)'
  } else if (studioButton && !installed('software')) studioButton.title = '智能联动 (Alt + J)'
  if (marketButton && !installed('market')) {
    marketButton.lastChild.textContent = '扩展'
    marketButton.title = '组件扩展'
  } else if (marketButton && !installed('extensions')) marketButton.title = '主题市场'
  if (installed('sessions')) {
    if (document.querySelector('meta[name=xiyu-live]')) await activateSessions()
    else if (canSync) await Promise.all([sheet('live'), sheet('mirror')]).catch(unavailable)
  }
}
async function activateSessions() {
  if (liveGraph) return true
  if (!installed('sessions')) return false
  try {
    const api = await loadSessions()
    if (liveGraph) return true
    ;({
      live,
      setup,
      createProject,
      liveComposer,
      sendLive,
      endProject,
      liveGraph,
      liveDashboard,
      overviewOrder,
      mirror,
      mirrorDashboard,
      mirrorComposer,
      following,
      controlling,
      controlAction,
      controlBadge,
      pendingReviewProjects,
      canSubmitSync,
      syncDialog,
      connectionDialog,
      syncSelectionChanged,
      syncNow,
      connectSessions,
      disconnectSessions,
    } = api)
    if (live && !initialized) ({ projects, content, sessions } = live)
    return true
  } catch {
    unavailable()
    return false
  }
}
async function startPacks(changed = null) {
  const affected = (...names) => !changed || names.some((id) => changed.includes(id))
  const launch = async (name, fn) => {
    if (
      installed(name) &&
      (affected(name) || (['apps', 'dock'].includes(name) && affected('apps', 'dock')))
    )
      try {
        await fn()
      } catch {
        unavailable()
      }
  }
  await Promise.all([
    launch(installed('apps') ? 'apps' : 'dock', async () => {
      desktopTools = (await loadApps()).createDesktop(appOptions)
    }),
    launch('wallpaper', async () => {
      backdrop = (await loadBackdrop()).createBackdrop(backdropOptions)
    }),
    launch('focus', async () => {
      focusTimer = (await loadFocus()).createFocus({
        icon,
        notify,
        initial: prefs.state.clock,
        emit: publish,
        save: (clock) => prefs.update({ clock }),
      })
      focusTimer.configure(prefs.state.minutes, prefs.state.rest)
    }),
    launch('music', async () => {
      music = await loadMusic()
      music.configureMusic(prefs.state, prefs.update, notify)
    }),
    launch('translation', async () => {
      ;({ paintTranslation, stopTranslation } = await loadTranslation())
    }),
  ])
  if (!desktopTools && installed('software')) desktopTools = standaloneApps()
  if (
    affected('moyi', 'kmp', 'explain') &&
    (installed('moyi') || installed('kmp') || installed('explain'))
  ) {
    const invoke =
      (key) =>
      (...args) =>
        useCanvas((c) => c.personal[key](...args))
    try {
      cleanupSelection = (await loadSelection()).selectionTools(
        {
          writeDiary: invoke('writeDiary'),
          makeCard: invoke('makeCard'),
          explain: invoke('explain'),
        },
        icon,
      )
    } catch {
      unavailable()
    }
  }
}
const loadPacks = optional(() => import('./pack-center.js'), 'pack-center')
// Leave project nodes, drafts and unrelated controllers alive.
const canvasFeatures = [
  'calendar',
  'tasks',
  'notes',
  'countdown',
  'weather',
  'resources',
  'moyi',
  'kmp',
  'explain',
  'extensions',
  'software',
  'designer',
  'focus',
  'music',
  'dock',
]
const affects = (changes, ...names) => names.some((name) => changes.includes(name))
async function beforeChange(changes, remote, action) {
  if (
    remote &&
    (document.querySelector('dialog[open]:not(#pack-center),#pop > *') ||
      document.body.classList.contains('watching'))
  )
    throw Error('请先完成当前操作。')
  if (canvas?.editing) throw Error('请先完成布局编辑。')
  if (changes.includes('sessions') && (following() || live?.projects.length))
    throw Error('请先断开 DSH 同步或结束临时会话，其他组件仍可随时更改。')
  if (changes.includes('archive') && (importing || archive.projects.length))
    throw Error('请先清空本页临时导入的会话，再更改会话归档。')
  if (changes.includes('crossScreen') && action === 'remove' && enabled())
    throw Error('为保护其他屏幕上的草稿，请先在「管理」里停用跨屏工作台。')
  if (changes.includes('music') && music?.musicPending())
    throw Error('音乐列表尚未保存，请稍后重试。')
  if (changes.includes('wallpaper') && photoBusy()) throw Error('正在保存壁纸，请稍后重试。')
  if (affects(changes, ...canvasFeatures)) {
    const reason = canvas?.blockChange()
    if (reason) throw Error(reason)
    if (canvas && !(await canvas.settled())) throw Error('卡片内容尚未保存，请稍后重试。')
  }
  if (!(await prefs.whenSaved())) throw Error('布局尚未保存，请稍后重试。')
}
async function hotChange(changes, swap) {
  const has = (...names) => affects(changes, ...names)
  const rebuild = has(...canvasFeatures)
  const resetStudio = has('studio', 'software', 'apps', 'dock')
  const refreshApps = has('apps', 'dock')
  const restoreStudio = !!studio
  if (rebuild && creatingCanvas) await creatingCanvas.catch(noop)
  if (resetStudio && creatingStudio) await creatingStudio.catch(noop)
  if (has('crossScreen') && creatingCenter) await creatingCenter.catch(noop)
  if (rebuild && canvas && !(await canvas.settled())) throw Error('请先完成卡片保存。')
  if (has('music')) {
    await music?.dispose()
    music = undefined
  }
  if (resetStudio) {
    await studio?.dispose()
    studio = creatingStudio = undefined
  }
  if (rebuild) {
    canvas?.dispose()
    canvas = creatingCanvas = undefined
  }
  if (has('crossScreen')) {
    center?.dispose()
    center = creatingCenter = undefined
  }
  if (has('wallpaper')) {
    backdrop.dispose?.()
    backdrop = { footer: noop, waiting: noop, open: noop }
    releasePhotos()
  }
  if (has('focus')) {
    focusTimer?.dispose()
    focusTimer = undefined
  }
  if (refreshApps || (has('software') && !desktopTools?.launch)) {
    desktopTools?.dispose?.()
    desktopTools = undefined
  }
  if (has('translation')) {
    stopTranslation()
    paintTranslation = stopTranslation = noop
    $('[data-tutor-translate]')?.remove()
  }
  if (has('sessions')) {
    if (isLive() || isMirror()) selectWorkspace(sample)
    disconnectSessions?.()
    if (disconnectSessions) window.removeEventListener('pagehide', disconnectSessions)
    live =
      liveGraph =
      mirror =
      setup =
      createProject =
      liveComposer =
      sendLive =
      endProject =
      liveDashboard =
        undefined
    following = controlling = () => false
    controlBadge = syncSelectionChanged = noop
    mirrorDashboard =
      mirrorComposer =
      controlAction =
      pendingReviewProjects =
      canSubmitSync =
        undefined
    syncDialog = connectionDialog = syncNow = connectSessions = disconnectSessions = undefined
  }
  if (has('archive')) {
    addFiles = archiveDashboard = localComposer = undefined
    archive = { projects: [] }
  }
  if (has('market', 'extensions')) {
    clearThemeUndo()
    clearThemeUndo = noop
  }
  if (has('moyi', 'kmp', 'explain')) {
    cleanupSelection?.()
    cleanupSelection = undefined
  }
  swap()
  await mountEntries()
  await startPacks(changes)
  if (has('sessions', 'archive', 'focus')) renderSide()
  if (has('dock', 'apps', 'music', 'organizer', 'archive')) dock()
  if (refreshApps) void desktopTools?.start?.()
  if (has('translation') && $('#log8') && current >= 0)
    paintTranslation(
      projects[current],
      $('#log8'),
      sessions[current],
      notify,
      visibleMessages(current, projects[current]),
    )
  if (has('wallpaper') && installed('wallpaper')) void restorePhotos(prefs, notify)
  if (
    resetStudio &&
    (installed('studio') || installed('software')) &&
    (restoreStudio || (await resumeStudio()))
  )
    await ensureStudio()
  if (
    rebuild &&
    !canvas &&
    (studio ||
      usesCanvas(prefs.current()) ||
      ((installed('moyi') || installed('kmp')) &&
        document.querySelector('meta[name=xiyu-resume-links]')))
  )
    await ensureCanvas()
  applyAppearance(prefs)
  prefs.startScenes()
  if (has('crossScreen')) await restoreComponents()
  canvas?.refresh()
  backdrop.footer()
}
function openTranslation() {
  if (!projects.length) return notify('打开一个项目后，可在详情页点「译」开启翻译。')
  if (current < 0) navigate(0)
  switchView('detail')
  const button = $('[data-tutor-translate]')
  button?.focus()
  notify('请在详情页点「译」，确认后才会发送翻译请求。')
}
function openComponent(id) {
  if (!installed(id)) return
  if (canvas?.editing) return notify('请先完成当前布局编辑，再打开组件。')
  switch (id) {
    case 'sessions':
      if (hasSyncEntry()) return act('goSync')
      if (live) return act('goLive')
      return modal(
        'DSH 会话',
        '在 Windows 桌面版中选择「同步 DSH」连接本机。在浏览器中可以使用「会话归档」离线阅读导出记录。',
      )
    case 'archive':
      return act('import')
    case 'apps':
    case 'dock':
      return desktopTools?.launch('0')
    case 'organizer':
      return showOrganizer()
    case 'wallpaper':
      return act('backdrop')
    case 'designer':
      return act('layout')
    case 'scenes':
      act('settings')
      return $('[data-studio-tab=scenes]')?.click()
    case 'music':
      return openMusic()
    case 'market':
    case 'extensions':
      return showMarket(id)
    case 'studio':
      return useStudio()
    case 'software':
      return useStudio('apps')
    case 'translation':
      return openTranslation()
    case 'focus':
      return focusTimer?.editRound()
    default: {
      const card = { moyi: 'moyiWrite', kmp: 'kmpCards', explain: 'kmpAsk' }[id] || id
      return useCanvas((c) => c.peek.open(card))
    }
  }
}
async function openPacks(target) {
  if (!packages || document.querySelector('dialog[open]')) return
  try {
    const module = await loadPacks()
    if (document.querySelector('dialog[open]')) return
    await module.manage({
      packages,
      icon,
      target,
      notify,
      cross: enabled,
      open: openComponent,
      openComponents,
    })
  } catch {
    unavailable()
  }
}
window.addEventListener('xiyu:open-packs', (e) => openPacks(e.detail))
async function startWorkspace() {
  root.inert = true
  await initializePacks()
  prefs = await workspace(workspaceStorage, notify)
  if (canSync && document.querySelector('meta[name="xiyu-displays"]')) {
    prefs = displayWorkspace(prefs, {
      request: desktopRequest,
      notify,
      busy: () =>
        !!(
          canvas?.editing ||
          document.querySelector('dialog[open],#pop > *') ||
          document.body.classList.contains('watching')
        ),
      modeChanged: restoreComponents,
      changed: ({ name }) => {
        restoreComponents()
        if (!initialized) return
        clearThemeUndo()
        prefs.resetScreen?.()
        applyPreferences()
        notify('已切换到' + name + '的布局')
      },
    })
    await prefs.checkDisplay()
    prefs.start()
  }
  prefs = sceneWorkspace(prefs, {
    context: () => {
      const now = new Date(),
        clock = prefs.state.clock
      const has = (state) =>
        projects.some((project) => (controlBadge(project) ?? project).state === state)
      return {
        now,
        width: window.innerWidth,
        height: window.innerHeight,
        focus: installed('focus') && clock?.phase === 'focus' && clock.until > now.getTime(),
        running: has(1),
        waiting: has(0) || pendingReviews().length > 0,
      }
    },
    busy: () =>
      !!(
        canvas?.editing ||
        composing ||
        document.querySelector('dialog[open],#pop > *') ||
        document.body.classList.contains('watching') ||
        document.activeElement?.matches('input,textarea,[contenteditable=true]')
      ),
    apply: () => {
      clearThemeUndo()
      applyPreferences()
    },
    notify,
  })
  await startPacks()
  initialized = true
  if ((installed('studio') || installed('software')) && (await resumeStudio()))
    await ensureStudio().catch(unavailable)
  if (
    !canvas &&
    (usesCanvas(prefs.current()) ||
      ((installed('moyi') || installed('kmp')) &&
        document.querySelector('meta[name=xiyu-resume-links]')))
  )
    await ensureCanvas().catch(unavailable)
  if (installed('wallpaper')) void restorePhotos(prefs, notify)
  applyAppearance(prefs)
  week = prefs.current().period === 'week'
  navigate(-1)
  if (prefs.current().compact) rail(true)
  dock()
  await restoreComponents()
  root.inert = false
  packages.start?.()
  prefs.startScenes()
  void desktopTools?.start?.()
  if (canSync && window.xiyuSurface) await attachPerformance()
}

// Only a cold, recoverable example overview can be replaced by native UI.
// Keep DSH, imported sessions, media, edits and active component work alive.
async function attachPerformance() {
  const bridge = window.chrome.webview
  const modes = new Set(['lean', 'balanced', 'smooth', 'studio'])
  function setSpeed(value) {
    if (!modes.has(value)) return
    document.documentElement.dataset.performance = value
    window.dispatchEvent(new CustomEvent('xiyu:performance', { detail: value }))
  }
  bridge.addEventListener('message', ({ data }) => {
    if (data?.type === 'xiyu.performance') setSpeed(data.speed)
  })
  // The host invokes this read-only function only for an explicit return
  // from the tray. Never include project state or personal text in its reply.
  window.xiyuReturnHome = () => {
    if (
      !initialized ||
      current !== -1 ||
      projects !== sample.projects ||
      live ||
      following() ||
      mirror?.projects?.length ||
      archive.projects.length ||
      importing ||
      composing ||
      searchOn ||
      starredOnly ||
      query ||
      filter !== -1 ||
      photoBusy() ||
      studio ||
      (canvas && (!canvas.readyToLeave?.() || canvas.blockChange())) ||
      packages.pending ||
      packages.busy ||
      !prefs.readyToLeave() ||
      root.inert ||
      document.querySelector('dialog[open],#pop > *') ||
      document.body.classList.contains('watching') ||
      document.activeElement?.matches('input,textarea,[contenteditable=true]') ||
      sample.projects.some((p) => p.draft || p.rev || p.log.length)
    )
      return null
    return nativeOverview(packages.status.installed)
  }
  const { speed, action } = (await desktopRequest('surface.ready').catch(() => null)) || {}
  setSpeed(speed)
  if (!action) return
  // Never replay a pointer location or text in the page. Native routes may
  // only navigate or open a known panel. No execution, approvals or sends.
  if (/^project[0-3]$/.test(action) && projects === sample.projects) return navigate(+action.at(-1))
  if (/^slot[0-2]$/.test(action)) return switchPreset(+action.at(-1))
  if (action.startsWith('component:') && installed(action.slice(10))) {
    return openComponent(action.slice(10))
  }
  if (action === 'resources') {
    await openComponent('resources')
    // The monitor script is lazy. Only expand the same card that opened
    // this preview, and stop immediately if the user switches or closes it.
    const preview = document.querySelector('#utility-peek[open][data-view="resources"]')
    if (!preview) return
    const observer = new MutationObserver(expand)
    const timer = setTimeout(stop, 5000)
    function stop() {
      clearTimeout(timer)
      observer.disconnect()
    }
    function expand() {
      if (!preview.open || preview.dataset.view !== 'resources') return stop()
      const more = preview.querySelector('#widget-resources .rs-more')
      if (!more) return
      stop()
      more.click()
    }
    observer.observe(preview, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'data-view'],
    })
    return expand()
  }
  if (
    [
      'packs',
      'links',
      'market',
      'components',
      'studio',
      'peek',
      'widgets',
      'layout',
      'backdrop',
      'goSync',
      'import',
      'settings',
      'commands',
      'rail',
      'search',
    ].includes(action)
  )
    act(action)
}
void startWorkspace()
