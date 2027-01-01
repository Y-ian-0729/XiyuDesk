import {
  changeGroup,
  cleanGroups,
  expandGroups,
  groupOrder,
  groupPath,
  inScope,
  layerOrder,
  unitKey,
} from './layers.js'
import { optional } from './modules.js'
import { allowedCard, installed } from './packs.js'
import { createUtilities, createCatalog } from './widgets.js'
import {
  alignBox,
  aspect,
  applyFinish,
  finishDefaults,
  dragBox,
  frameBounds,
  presentation,
  ratioCode,
  restoreBox,
  scaleBox,
  squareOnly,
} from './frame-geometry.js'
import { arrange, freeSpace } from './widget-layout.js'
import { fitWidgetSize, sizePicker, widgetSizes } from './widget-sizes.js'

// Keep rendering saved finishes and layer order available on a basic desktop.
// Editing tools and their styles are fetched only for installed designers.
const loadTools = optional(
  () =>
    Promise.all([
      import('./layer-panel.js'),
      import('./frame-inspector.js'),
      import('./multi-geometry.js'),
    ]),
  'designer',
  'layers',
)
let tools
export async function prepareCanvas() {
  if (!installed('designer')) return
  const [layers, inspector, geometry] = await loadTools()
  tools = { ...layers, ...inspector, ...geometry }
}

const available = (item) => allowedCard(item.id)
const inactive = (records) =>
  Object.fromEntries(Object.entries(records || {}).filter(([id]) => !allowedCard(id)))

// Component bounds are stored as fractions of the logical desktop, independent
// of Windows display scaling. Editing adds transparent handles over the actual
// components. It never clones a session, the audio element or a draft.
const $ = (selector) => document.querySelector(selector)
const pages = {
  home: '项目总览',
  live: '会话总览',
  welcome: '开始页面',
  flow: '任务流程',
  detail: '会话详情',
}
const pageKey = () =>
  $('#dash')
    ? 'home'
    : $('.live-stats')
      ? 'live'
      : $('.graph')
        ? 'flow'
        : $('.threadPane')
          ? 'detail'
          : 'welcome'
const dimensions = (compact, page) => ({
  // [selector, label, comfortable width and height, minimum width and height, max scale]
  brand: ['#mast .brand', '工作台标识', 284, 42, 196, 33, 1.55],
  tools: ['.quick-actions', '快捷操作与市场', 228, 42, 153, 32, 1.6],
  search: ['#lookup', '项目搜索', 246, 43, 173, 33, 1.55],
  clock: ['.desk-time', '日期与时间', 186, 30, 140, 25, 3],
  controls: ['.desk-tools', '桌面工具', 419, 43, 293, 35, 1.5],
  side: ['.railCore', '项目栏', compact ? 71 : 263, 262, compact ? 57 : 198, 189],
  focus: [
    '#focus-widget',
    '专注计时',
    compact ? 69 : 248,
    compact ? 92 : 106,
    compact ? 55 : 175,
    74,
    2.5,
  ],
  status: ['#sideFooter', '项目筛选', 240, 59, 177, 46, 1.5],
  header: ['#right > .hdr', '项目工具栏', 1040, 69, 728, 48, 1.3],
  usage: [
    '.usage,.live-usage',
    'Token 用量',
    page === 'live' ? 510 : 590,
    page === 'live' ? 274 : 368,
    362,
    210,
  ],
  dial: [
    '.orbits,.live-rounds',
    page === 'live' ? '执行概况' : '进度仪表',
    page === 'live' ? 562 : 420,
    page === 'live' ? 272 : 420,
    page === 'live' ? 338 : 208,
    page === 'live' ? 176 : 208,
    2.4,
  ],
  cards: [
    '.distribution,.live-projects',
    page === 'live' ? '会话列表' : '项目动态',
    973,
    272,
    570,
    173,
  ],
  graph: ['.graph', '任务流程图', 633, 620, 377, 368],
  summary: ['.result', '结论与近期过程', 484, 365, 322, 244],
  composer: [
    '.entry',
    '消息输入框',
    page === 'detail' ? 985 : 487,
    page === 'detail' ? 121 : 197,
    page === 'detail' ? 652 : 308,
    page === 'detail' ? 91 : 136,
  ],
  thread: ['.threadCore', '会话消息', 907, 352, 577, 235],
  index: ['.stepsCore', '消息定位', 258, 268, 179, 190],
  welcome: ['.live-welcome,.sync-empty', '开始面板', 1080, 610, 672, 380],
  footer: [
    '#foot .demo',
    '连接状态',
    $('#mo-art') ? 162 : 89,
    56,
    $('#mo-art') ? 118 : 68,
    43,
    1.7,
  ],
  dock: ['#dock', '应用 Dock', 403, 75, 230, 51, 1.8],
  music: ['#miniMusic', '音乐播放器', 242, 60, 177, 42, 2.1],
})
const ratio = (n, size) => Math.round((10000 * n) / size)
const pack = ([x, y, w, h], W) => [
  ratio(x, W),
  ratio(y, 1000),
  ratio(x + w, W) - ratio(x, W),
  ratio(y + h, 1000) - ratio(y, 1000),
]
const unpack = ([x, y, w, h], W) => [(x * W) / 10000, y / 10, (w * W) / 10000, h / 10]
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const collides = ([x, y, w, h], [a, b, c, d]) =>
  Math.min(x + w, a + c) - Math.max(x, a) > 3 && Math.min(y + h, b + d) - Math.max(y, b) > 3
const cursors = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const px = (n) => n + 'px'
const from = (entries, callback) => Object.fromEntries(entries.map((e) => [e.id, callback(e)]))
const action = (id, text, title = text) =>
  '<button type="button" data-cmd="' +
  id +
  '" title="' +
  title +
  '" aria-label="' +
  title +
  '">' +
  text +
  '</button>'

export function createCanvas({
  root,
  prefs,
  resize,
  icon,
  notify,
  footer,
  insertDraft,
  software,
  market,
  visibility,
}) {
  let disposed = false
  const designer = installed('designer') && !!tools
  // Layout only owns these attributes and variables. Leave application content,
  // active input values and inline styles changed by the session UI intact.
  const prior = new WeakMap()
  const attributes = [
    'data-widget',
    'data-widget-off',
    'data-condition-off',
    'data-material',
    'data-face',
    'data-rotated',
    'data-fit',
    'data-format',
    'data-shape',
  ]
  const variables = [
    '--fx',
    '--fy',
    '--fw',
    '--fh',
    '--fz',
    '--frame-angle',
    '--component-opacity',
    '--component-level',
  ]
  function remember(node) {
    if (prior.has(node)) return
    const attrs = attributes.map((key) => node.getAttribute(key))
    const vars = variables.map((key) => [
      node.style.getPropertyValue(key),
      node.style.getPropertyPriority(key),
    ])
    prior.set(node, () => {
      attributes.forEach((key, i) =>
        attrs[i] === null ? node.removeAttribute(key) : node.setAttribute(key, attrs[i]),
      )
      variables.forEach((key, i) =>
        vars[i][0] ? node.style.setProperty(key, ...vars[i]) : node.style.removeProperty(key),
      )
    })
  }
  const utilities = createUtilities({
    software,
    market,
    root,
    icon,
    notify,
    insertDraft,
    layout(id) {
      if (!allowedCard(id)) return
      open()
      if (!editor) return
      if (!editor.boxes[id]) toggle([id])
      choose(id, true)
    },
  })
  const rescue = document.createElement('button')
  rescue.hidden = true
  rescue.id = 'widget-rescue'
  rescue.title = '组件库 (Ctrl + Shift + L)'
  rescue.innerHTML = icon('plus', 17) + '组件库'
  rescue.onclick = () => open(true)
  root.append(rescue)
  let editor,
    catalog = [],
    pieces = [],
    current,
    W = 1600
  const scale = () => root.getBoundingClientRect().height / 1000
  const byId = (key) => pieces.find((x) => x.id === key)
  function defaults() {
    root.classList.remove('freeboard')
    const compact = root.classList.contains('compact')
    W = root.offsetWidth
    const bounds = root.getBoundingClientRect(),
      unit = bounds.height / 1000
    const rect = (node) => node.getBoundingClientRect()
    const result = []
    for (const [id, [selector, name, mw, mh, minW, minH, cap = 1.12]] of Object.entries(
      dimensions(compact, current),
    )) {
      if (!allowedCard(id)) continue
      const node = root.querySelector(selector)
      if (!node) continue
      remember(node)
      let { left, top, right, bottom } = rect(node)
      // These three wrappers are display:contents in the responsive presets.
      if (id === 'side') {
        const nav = rect($('#side .nav')),
          list = rect($('#plist'))
        left = nav.left
        top = nav.top
        right = nav.right
        bottom = list.bottom
      } else if (id === 'thread') {
        const head = rect($('.convoHead')),
          log = rect($('.threadOuter'))
        left = head.left
        top = head.top
        right = log.right
        bottom = log.bottom
      } else if (id === 'index' && $('.stepDirectory')) {
        const steps = rect($('.stepDirectory')),
          task = rect($('.task8'))
        left = steps.left
        top = steps.top
        right = steps.right
        bottom = task.bottom
      }
      if (right <= left || bottom <= top) {
        // A per-view choice can override the profile's default visibility.
        if (id === 'focus' || id === 'music') {
          const base = id === 'music' ? [W - 46 - mw, 916, mw, mh] : [46, 676, mw, mh]
          result.push({ id, node, name, mw, mh, minW, minH, cap, base, dormant: true })
        }
        continue
      }
      const d = [
        (left - bounds.left) / unit,
        (top - bounds.top) / unit,
        (right - left) / unit,
        (bottom - top) / unit,
      ]
      const dial = id === 'dial' && current === 'home'
      const item = { id, node, name, mw, mh, minW, minH, cap, dial }
      if (id === 'dock') {
        item.mw = d[2]
        item.mh = d[3]
      }
      if (id === 'footer') {
        const note = node.querySelector('span')
        if (!prior.has(note)) {
          const title = note.getAttribute('title')
          prior.set(note, () =>
            title === null ? note.removeAttribute('title') : note.setAttribute('title', title),
          )
        }
        note.title = note.textContent.trim()
        if (note.textContent.includes('同步中'))
          item.minW = Math.max(item.minW, Math.ceil(d[2] * 0.88))
      }
      item.base = frameBounds(item, d, W)
      result.push(item)
    }
    return result.concat(utilities.items.filter(available))
  }

  const forms = () => (editor ? editor.forms : prefs.current().forms?.[current] || {})
  const surfaces = new Map()
  const bound = (item, box) => frameBounds(item, box, W, forms()[item.id])
  function surface(item, box, model) {
    let face = surfaces.get(item.id)
    item.node.toggleAttribute('data-face', model.surface)
    if (!model.surface) {
      face?.remove()
      surfaces.delete(item.id)
      return
    }
    if (!face) {
      face = document.createElement('div')
      face.className = 'frame-surface'
      face.dataset.surface = item.id
      face.setAttribute('aria-hidden', 'true')
      root.insertBefore(face, root.firstChild)
      surfaces.set(item.id, face)
    }
    const [x, y, w, h] = model.faceBox
    applyPaint(face, model, item.level)
    face.style.setProperty('--tint', item.color || 'var(--mint)')
    Object.assign(face.style, {
      left: px(x),
      top: px(y),
      width: px(w),
      height: px(h),
      borderRadius: px(model.shape === 'auto' ? Math.min(20, w / 10, h / 10) : model.radius),
    })
  }
  function cleanSurfaces(boxes) {
    for (const [key, face] of surfaces)
      if (!boxes?.[key]) {
        face.remove()
        surfaces.delete(key)
      }
  }
  function applyPaint(node, model, level) {
    node.dataset.material = model.material
    node.style.setProperty('--component-opacity', model.opacity)
    node.style.setProperty('--component-level', level)
    applyFinish(node, model)
  }
  function place(item, box) {
    const { node, id } = item
    const model = presentation(item, box, forms()[id])
    const [x, y, w, h] = box
    const { z, rect } = model
    applyPaint(node, model, item.level)
    surface(item, box, model)
    node.dataset.fit = model.fit
    node.dataset.format = model.format
    node.dataset.shape = model.shape
    node.dataset.widget = id
    for (const [k, v] of Object.entries({
      fx: px(rect[0]),
      fy: px(rect[1]),
      fw: px(rect[2]),
      fh: px(rect[3]),
      fz: z,
    }))
      node.style.setProperty('--' + k, v)
    if (item.hit) {
      item.hit.style.setProperty('--component-level', item.level)
      item.hit.style.borderRadius = model.shape === 'auto' ? '' : px(model.radius)
      item.hit.toggleAttribute('data-room', y > 33 && h > 140)
      item.hit.toggleAttribute('data-narrow', w < 100 || h < 35)
      Object.assign(item.hit.style, { left: px(x), top: px(y), width: px(w), height: px(h) })
    }
  }
  function reconcile(boxes) {
    cleanSurfaces(boxes)
    pieces = catalog.filter((p) => boxes[p.id])
    const order = layerOrder(pieces, forms())
    for (const p of pieces) p.level = order.indexOf(p.id) + 1
    for (const p of catalog) p.node.toggleAttribute('data-widget-off', !boxes[p.id])
    utilities.sync(boxes, !!editor)
    rescue.hidden = !!editor || !!boxes.controls
    if (editor) {
      if (!byId(editor.id)) editor.id = pieces[0]?.id
      editor.order = order
      if (!inScope(editor.forms[editor.id], editor.scope)) editor.scope = null
      editor.ids = designer
        ? expandGroups(
            editor.ids.includes(editor.id) ? editor.ids : [editor.id],
            order,
            editor.forms,
            editor.scope,
          )
        : editor.id
          ? [editor.id]
          : []
      if (designer) {
        editor.bar.querySelector('[data-cmd=layers]').disabled = !pieces.length
        if (!pieces.length && !editor.layers.panel.hidden) openLayers(false)
        if (!pieces.length && !editor.inspector.panel.hidden) inspect(false)
        editor.bar.querySelector('[data-cmd=inspect]').disabled = !pieces.length
      }
      handles()
      editor.library.update(catalog, boxes)
    }
  }
  function paint(boxes) {
    for (const item of pieces) place(item, boxes[item.id] || item.base)
    root.classList.add('freeboard')
    if (editor) report()
    visibility?.(forms(), boxes)
  }
  function refresh() {
    if (disposed) return
    const page = pageKey()
    if (editor && editor.page !== page) {
      finish(false)
      notify('页面已变化，已退出布局编辑。')
      return
    }
    current = page
    const saved = prefs.current().frames[current]
    const previousWidth = W
    if (
      root.classList.contains('reading') ||
      (!editor && (!saved || !Object.keys(saved).some(allowedCard)))
    ) {
      const cleared = root.classList.contains('freeboard')
      root.classList.remove('freeboard')
      cleanSurfaces()
      utilities.sync({}, false)
      rescue.hidden = true
      if (cleared) footer()
      visibility?.({}, {})
      return
    }
    if (editor?.drag && root.offsetWidth !== previousWidth) cancelDrag()
    catalog = defaults()
    // Reproject the last intentional edit, never the previous resize event.
    // Dragging a window between displays must not shrink a locked card each time.
    if (editor && previousWidth !== W)
      editor.reference ??= { width: previousWidth, boxes: { ...editor.boxes } }
    const basis = editor?.reference
    const source = editor ? basis?.boxes || editor.boxes : saved
    const boxes = from(catalog, (item) => {
      const value = source?.[item.id]
      return value === 0
        ? 0
        : value
          ? editor && (basis?.width ?? previousWidth) === W
            ? value
            : restoreBox(
                item,
                editor ? unpack(pack(value, basis?.width ?? previousWidth), W) : unpack(value, W),
                W,
                forms()[item.id],
              )
          : item.dormant
            ? 0
            : item.base
    })
    if (editor) {
      if (editor.drag && !boxes[editor.drag.id]) {
        editor.drag = null
        guides()
      }
      if (previousWidth !== W) {
        editor.confirm = false
        editor.removed = {}
      }
      editor.boxes = boxes
      editor.base = from(catalog, (p) => (p.dormant ? 0 : p.base))
    }
    reconcile(boxes)
    paint(boxes)
    footer()
  }
  function open(showLibrary = false) {
    if (
      disposed ||
      editor ||
      root.classList.contains('reading') ||
      document.body.classList.contains('watching') ||
      $('#pop').childElementCount
    )
      return
    current = pageKey()
    const saved = prefs.current().frames[current]
    document.body.classList.add('arranging')
    resize()
    catalog = defaults()
    const id = {
      home: 'usage',
      live: 'usage',
      flow: 'graph',
      detail: 'thread',
      welcome: 'welcome',
    }[current]
    const base = from(catalog, (item) => (item.dormant ? 0 : item.base))
    const boxes = from(catalog, (item) =>
      saved?.[item.id] === 0
        ? 0
        : saved?.[item.id]
          ? restoreBox(item, unpack(saved[item.id], W), W, forms()[item.id])
          : base[item.id],
    )
    const bar = document.createElement('div'),
      layer = document.createElement('div'),
      help = document.createElement('div')
    editor = {
      page: current,
      boxes,
      id,
      forms: { ...forms() },
      ids: [],
      multi: false,
      layers:
        designer &&
        tools.layerPanel({
          command: layerCommand,
          select: (id, add) => choose(id, false, add || editor.multi),
          describe: prefs.describe,
        }),
      inspector:
        designer && tools.frameInspector({ icon, edit: editFrame, hide: () => inspect(false) }),
      library: createCatalog(icon, pages[current], toggle, (crossScreen) => {
        // A fresh catalog can hand off to the cross-screen panel. Keep all active edits intact.
        if (
          crossScreen &&
          showLibrary &&
          !editor.before.length &&
          !editor.after.length &&
          !editor.drag
        )
          finish(false)
        else library(false)
      }),
      removed: {},
      base,
      bar,
      layer,
      help,
      before: [],
      after: [],
      snap: designer,
      reset: false,
    }
    bar.id = 'board-tools'
    bar.setAttribute('aria-label', '布局编辑')
    bar.setAttribute('role', 'group')
    const sep = '<span class="board-sep"></span>'
    bar.innerHTML =
      '<div class="board-title">' +
      icon('layout', 18) +
      ' 编辑布局 <span>' +
      pages[current] +
      '</span></div>' +
      sep +
      action('library', icon('plus', 17) + '组件库', '添加或移除本页组件') +
      action('arrange', '自动排布', '自动排列本页可见组件，可撤销') +
      '<select aria-label="选择组件" id="board-select"></select>' +
      (designer
        ? action('layers', tools.glyph('layers', 17) + '图层', '图层与排列 (L)') +
          action('inspect', icon('sliders', 16) + '属性', '位置与外观 (P) · 也可双击组件') +
          action(
            'snap',
            icon('model', 17) + '吸附',
            '自动匹配边缘、中线、尺寸及相邻间距，按住 Alt 暂停',
          )
        : '') +
      sep +
      action('undo', icon('reset', 18), '撤销 (Ctrl + Z)') +
      action('redo', icon('reset', 18), '重做 (Ctrl + Y)') +
      action('reset', '恢复默认', '恢复本页默认布局，可撤销') +
      action('preview', '预览', '隐藏编辑标记') +
      sep +
      action('cancel', '取消', '取消编辑 (Esc)') +
      action('save', '保存布局', '保存布局 (Ctrl + Enter)')
    layer.id = 'board-edit'
    layer.setAttribute('role', 'group')
    layer.setAttribute('aria-label', '移动或调整组件')
    help.id = 'board-help'
    help.innerHTML =
      '<span class="board-size"><b></b><span></span><small></small></span><div class="board-presets"></div><span class="board-tip">双击属性 · Shift 等比缩放<span class="key-tip">　方向键微调 · Alt + 方向键缩放</span></span><span class="board-warn" role="status"></span>'
    editor.sizes = sizePicker(help.querySelector('.board-presets'), setSize)
    for (const el of [$('#work'), $('#mast'), $('#foot')]) el.inert = true
    document.body.append(bar, help, editor.library.panel)
    if (designer) {
      document.body.append(editor.inspector.panel, editor.layers.panel)
      const layerButton = bar.querySelector('[data-cmd=layers]')
      layerButton.setAttribute('aria-controls', 'board-layers')
      layerButton.setAttribute('aria-expanded', 'false')
      layerButton.setAttribute('aria-keyshortcuts', 'L')
      const inspectButton = bar.querySelector('[data-cmd=inspect]')
      inspectButton.setAttribute('aria-controls', 'frame-inspector')
      inspectButton.setAttribute('aria-expanded', 'false')
      inspectButton.setAttribute('aria-keyshortcuts', 'P')
      bar.querySelector('[data-cmd=snap]').setAttribute('aria-pressed', 'true')
    }
    bar.querySelector('[data-cmd=library]').setAttribute('aria-controls', 'widget-library')
    library(showLibrary)
    root.append(layer)
    bar.onclick = (e) => command(e.target.closest('[data-cmd]')?.dataset.cmd)
    $('#board-select').onchange = (e) => choose(e.target.value, true)
    reconcile(boxes)
    if (designer)
      layer.addEventListener('dblclick', (e) => {
        const target = e.target.closest('[data-frame]')
        if (
          !target ||
          !editor ||
          editor.drag ||
          e.target.closest('[data-edge],[data-remove-widget]')
        )
          return
        choose(target.dataset.frame)
        inspect(true)
      })
    layer.addEventListener('pointerdown', begin)
    layer.addEventListener('pointermove', move)
    layer.addEventListener('pointerup', end)
    layer.addEventListener('pointercancel', cancelDrag)
    layer.addEventListener('lostpointercapture', cancelDrag)
    layer.addEventListener('focusin', (e) => {
      const id = e.target.dataset.frame
      if (id && editor && editor.id !== id) choose(id)
    })
    document.addEventListener('keydown', keys, true)
    paint(boxes)
    choose(editor.id)
    if (!showLibrary) $('#board-select').focus({ preventScroll: true })
    window.dispatchEvent(new CustomEvent('xiyu:editor', { detail: 'open' }))
  }
  function handles() {
    const { layer, id } = editor
    const list = $('#board-select')
    list.disabled = !pieces.length
    const names = JSON.stringify(pieces.map((p) => [p.id, p.name]))
    if (list.dataset.set !== names) {
      list.replaceChildren(...pieces.map((p) => new Option(p.name, p.id)))
      if (!pieces.length) list.add(new Option('未添加组件', ''))
      list.dataset.set = names
      list.value = id
      const grips = cursors
        .map(
          (edge) =>
            '<i class="grip" data-edge="' +
            edge +
            '" style="--gx:' +
            (edge.includes('e') ? 100 : edge.includes('w') ? 0 : 50) +
            '%;--gy:' +
            (edge.includes('s') ? 100 : edge.includes('n') ? 0 : 50) +
            '%;cursor:' +
            edge +
            '-resize"></i>',
        )
        .join('')
      const markup =
        '<span class="tag">' +
        icon('layout', 14) +
        '</span>' +
        '<span title="移除组件 (Delete)" data-remove-widget>−</span>' +
        grips
      layer.innerHTML = designer
        ? '<i class="guide line-x" hidden></i><i class="guide line-y" hidden></i><div class="gap-lines" aria-hidden="true" hidden><i></i><i></i><i></i><i></i></div><div class="marquee" hidden></div><div class="cluster" hidden>' +
          grips +
          '</div>'
        : ''
      for (const p of pieces) {
        // Names can come from an imported extension. Only the fixed handles
        // use HTML. Labels and identifiers are assigned as plain text.
        const frame = document.createElement('button')
        frame.type = 'button'
        frame.className = 'frame'
        frame.dataset.frame = p.id
        frame.setAttribute('aria-label', p.name)
        frame.innerHTML = markup
        frame.querySelector('.tag').append(p.name)
        layer.append(frame)
      }
    }
    const frames = layer.querySelectorAll('[data-frame]')
    pieces.forEach((p, i) => {
      p.hit = frames[i]
      p.hit.setAttribute('aria-pressed', String(id === p.id))
    })
  }
  function choose(id, focus = false, add = false, keep = false) {
    if (!editor || !byId(id)) return
    if (editor.tracking && editor.id !== id) {
      record(editor.tracking)
      editor.tracking = null
    }
    if (!inScope(editor.forms[id], editor.scope)) {
      editor.scope = null
      add = keep = false
    }
    const group = designer ? expandGroups([id], editor.order, editor.forms, editor.scope) : [id]
    let ids = group
    if (designer && add) {
      const rest = editor.ids.filter((key) => !group.includes(key))
      if (editor.ids.includes(id)) {
        ids = rest.length ? rest : group
        if (!ids.includes(id)) id = ids.at(-1)
      } else ids = [...rest, ...group]
    } else if (keep && editor.ids.includes(id)) ids = editor.ids
    editor.ids = ids
    editor.id = id
    $('#board-select').value = id
    if (focus) byId(id).hit.focus({ preventScroll: true })
    report()
  }
  const locked = (ids = editor.ids) => ids.some((id) => editor.forms[id]?.locked)
  function openLayers(on) {
    if (on && (!editor.id || editor.layer.inert)) return
    if (on && designer && !editor.inspector.panel.hidden) inspect(false)
    if (on && !editor.library.panel.hidden) library(false)
    editor.layers.panel.hidden = !on
    editor.bar.querySelector('[data-cmd=layers]').setAttribute('aria-expanded', String(on))
    document.body.classList.toggle('layers-open', on)
    resize()
    if (on) report()
    else byId(editor.id)?.hit?.focus({ preventScroll: true })
  }
  function explain(text) {
    if (!designer || editor.layers.panel.hidden) notify(text)
    else editor.layers.message(text)
  }
  function groupProps(form = {}) {
    return Object.fromEntries(
      Object.entries(form).filter(([k]) =>
        ['level', 'locked', 'group', 'parents', 'visibleWhen', 'fromMinute', 'toMinute'].includes(
          k,
        ),
      ),
    )
  }
  function updateProperty(ids, key, value) {
    for (const id of ids) {
      const next = { ...editor.forms[id] }
      if (value == null) delete next[key]
      else next[key] = value
      putStyle(id, next)
    }
  }
  function transform(action, boxes, dx, dy, edge) {
    return tools.transformSelection({
      ids: editor.ids,
      forms: editor.forms,
      items: pieces,
      boxes,
      W,
      primary: editor.id,
      scope: editor.scope,
      action,
      dx,
      dy,
      edge,
    })
  }
  function enterGroup(leaving) {
    const path = groupPath(editor.forms[editor.id])
    if (leaving) {
      if (!editor.scope) return
      editor.scope = path[path.indexOf(editor.scope) + 1] || null
    } else {
      const key = unitKey(editor.forms[editor.id], editor.scope)
      if (!key || editor.ids.some((id) => unitKey(editor.forms[id], editor.scope) !== key)) return
      editor.scope = key
    }
    choose(editor.id)
  }
  function layerCommand(action, target, source) {
    if (!designer || !editor || editor.drag || editor.layer.inert) return
    if (action === 'close') return openLayers(false)
    if (action === 'multi') {
      editor.multi = !editor.multi
      report()
      return
    }
    if (action === 'enter' || action === 'leave') return enterGroup(action === 'leave')
    if (action === 'all') {
      editor.ids = editor.order.filter((id) => inScope(editor.forms[id], editor.scope))
      report()
      return
    }
    if (source && !editor.ids.includes(source)) choose(source)
    if (target && !inScope(editor.forms[target], editor.scope))
      return explain('请先返回上层，再调整组外组件。')
    const { order, ids, forms } = editor
    if (!ids.length) return
    const old = snapshot()
    if (action === 'lock' || action === 'pin') {
      const group = target ? expandGroups([target], order, forms, editor.scope) : ids
      updateProperty(group, 'locked', locked(group) ? null : true)
    } else if (action === 'group' || action === 'ungroup') {
      const changed = changeGroup(forms, ids, editor.scope, action === 'ungroup')
      if (changed.error) return explain(changed.error)
      editor.forms = changed.forms
      if (action === 'group' && locked(ids)) updateProperty(ids, 'locked', true)
    } else if (['front', 'back', 'up', 'down', 'above', 'below'].includes(action)) {
      const next = groupOrder(order, ids, action, target, forms, editor.scope)
      if (equal(next, order)) return
      next.forEach((id, i) => updateProperty([id], 'level', i + 1))
    } else {
      const result = transform(action, editor.boxes)
      if (result.error) return explain(result.error)
      editor.boxes = result.boxes
    }
    editor.reset = false
    apply(old)
  }
  function showSelection() {
    const { ids, id, layer, boxes, forms, order, multi, scope } = editor
    const many = ids.length > 1
    const pinned = locked()
    layer.toggleAttribute('data-many', many)
    const cluster = layer.querySelector('.cluster')
    if (cluster) {
      cluster.hidden = !many
      if (many) {
        const [x, y, w, h] = tools.selectionBounds(ids, boxes)
        Object.assign(cluster.style, { left: px(x), top: px(y), width: px(w), height: px(h) })
        cluster.toggleAttribute('data-locked', pinned)
      }
    }
    for (const item of pieces) {
      item.hit.toggleAttribute('data-lead', item.id === id)
      item.hit.toggleAttribute('data-outside', !inScope(forms[item.id], scope))
      item.hit.toggleAttribute('data-locked', !!forms[item.id]?.locked)
      item.hit.setAttribute('aria-pressed', String(ids.includes(item.id)))
    }
    if (!designer) {
      editor.help.querySelector('.board-tip').textContent = pinned
        ? '位置已锁定，安装专业设计器后可解锁'
        : '拖动边框调整大小 · Shift 等比缩放'
      return
    }
    editor.layers.update({ ids, primary: id, order, forms, items: pieces, multi, scope })
    editor.help.querySelector('.board-tip').textContent = scope
      ? '编辑组 ' + scope + ' · Esc 返回上层'
      : many
        ? '拖动选区 · Ctrl + G 组合 · K 锁定'
        : 'Ctrl 点选 · 双击属性 · Shift 等比缩放'
  }
  function report() {
    const { boxes, bar, id, help } = editor
    const [x, y, w, h] = boxes[id] || []

    showSelection()
    const item = byId(id)
    const size = help.querySelector('.board-size')
    size.querySelector('b').textContent =
      editor.ids.length > 1
        ? '已选 ' + editor.ids.length + ' 项'
        : item?.name || '点击组件库，添加第一个组件'
    size.querySelector('span').textContent = item ? Math.round(w) + ' × ' + Math.round(h) : ''
    size.querySelector('small').textContent = item
      ? 'X ' + Math.round(x) + '　Y ' + Math.round(y)
      : ''
    editor.sizes.update(item, W, w, h)
    for (const b of help.querySelectorAll('.board-presets button'))
      b.disabled = locked() || editor.ids.length > 1
    const hit = new Set()
    for (let i = 0; i < pieces.length; i++)
      for (let j = i + 1; j < pieces.length; j++) {
        const a = pieces[i].id,
          b = pieces[j].id
        if (collides(boxes[a], boxes[b])) {
          hit.add(a)
          hit.add(b)
        }
      }
    for (const p of pieces) p.hit.classList.toggle('hit', hit.has(p.id))
    if (designer)
      editor.inspector.update(item, boxes[id], W, editor.forms[id] || {}, hit.has(id), {
        count: editor.ids.length,
        locked: locked(),
        single: !!editor.singleFinish,
        styles: editor.ids.map((key) => editor.forms[key] || {}),
      })
    editor.overlaps = hit.size > 0
    help.querySelector('.board-warn').textContent = hit.size ? hit.size + ' 个组件有重叠' : ''
    bar.querySelector('[data-cmd=undo]').disabled = !editor.before.length
    bar.querySelector('[data-cmd=redo]').disabled = !editor.after.length
    const save = bar.querySelector('[data-cmd=save]')
    save.textContent = editor.confirm ? '仍然保存' : '保存布局'
    save.toggleAttribute('data-warning', !!editor.confirm)
  }
  function snapshot() {
    return {
      width: W,
      reference: editor.reference,
      boxes: { ...editor.boxes },
      forms: { ...editor.forms },
      removed: { ...editor.removed },
      id: editor.id,
      ids: [...editor.ids],
      scope: editor.scope,
      reset: editor.reset,
    }
  }
  function record(old) {
    if (
      equal(old.boxes, editor.boxes) &&
      equal(old.forms, editor.forms) &&
      old.reset === editor.reset
    )
      return
    editor.reference = null
    editor.before.push(old)
    if (editor.before.length > 80) editor.before.shift()
    editor.after = []
    editor.confirm = false
    report()
  }
  function inspect(on) {
    if (on && designer && !editor.layers.panel.hidden) openLayers(false)
    if (on && (!editor.id || editor.layer.inert)) return
    if (on && !editor.library.panel.hidden) library(false)
    editor.inspector.panel.hidden = !on
    editor.bar.querySelector('[data-cmd=inspect]').setAttribute('aria-expanded', String(on))
    document.body.classList.toggle('inspecting-frame', on)
    resize()
    if (on) report()
    else byId(editor.id)?.hit?.focus({ preventScroll: true })
  }
  function library(on) {
    if (on && designer && !editor.layers.panel.hidden) openLayers(false)
    if (on && designer && !editor.inspector.panel.hidden) inspect(false)
    const { panel } = editor.library
    const toggle = editor.bar.querySelector('[data-cmd=library]')
    toggle.setAttribute('aria-expanded', String(on))
    document.body.classList.toggle('catalog-open', on)
    panel.hidden = !on
    resize()
    if (on) {
      const active =
        panel.querySelector('[data-tab][aria-pressed=true]') ||
        panel.querySelector('[data-tab=extra]')
      active.focus({ preventScroll: true })
    } else toggle.focus({ preventScroll: true })
  }
  // Build immutable style values so snapshots can share all untouched entries.
  // This routine is shared by direct edits and reviewed language commands.
  function properties(item, prior, box, changes) {
    const style = { ...prior }
    const { shape, fit, aspect: ratio, zoom, radius } = changes
    if (changes.rotate != null) {
      if (changes.rotate === 0) delete style.rotate
      else style.rotate = changes.rotate
    }
    if (shape) {
      if (shape === 'auto') delete style.shape
      else style.shape = shape
      if (shape !== 'custom') delete style.radius
      if (shape === 'circle') delete style.ratio
    }
    if (fit) {
      if (fit === 'auto') delete style.fit
      else style.fit = fit
      if (fit === 'contain' && style.zoom > 100) delete style.zoom
    }
    if (radius != null) {
      style.radius = radius
      style.shape = 'custom'
    }
    if (zoom != null) {
      if (zoom === 100) delete style.zoom
      else style.zoom = zoom
    }
    if (ratio != null && !item.dial) {
      if (style.shape === 'circle' && !shape && ratio !== 'lock' && ratio !== 10000)
        style.shape = 'round'
      if (style.shape !== 'circle') {
        if (!ratio || ratio === 'free') delete style.ratio
        else style.ratio = ratio === 'lock' ? ratioCode(box) : ratio
      }
    }
    return style
  }
  function putStyle(id, style) {
    if (Object.keys(style).length) editor.forms[id] = style
    else delete editor.forms[id]
  }
  function editFrame(key, value, phase) {
    if (!designer || !editor || editor.drag || editor.layer.inert || !editor.id) return
    const { id, boxes } = editor,
      item = byId(id),
      box = boxes[id]
    if (key === 'scope') {
      editor.singleFinish = value === 'single'
      report()
      return
    }
    const old = editor.tracking || snapshot()
    if (phase === 'preview') editor.tracking = old
    else editor.tracking = null
    const prev = editor.forms[id] || {}
    if (key === 'visibility') {
      const { visibleWhen, fromMinute, toMinute, ...rest } = prev
      putStyle(id, { ...rest, ...value })
      editor.reset = false
      editor.confirm = false
      if (phase !== 'preview') record(old)
      report()
      return
    }
    if (Object.hasOwn(finishDefaults, key)) {
      const targets = editor.singleFinish ? [id] : editor.ids
      updateProperty(targets, key, value === finishDefaults[key] ? null : value)
      editor.reset = false
      editor.confirm = false
      for (const target of targets) place(byId(target), boxes[target])
      if (phase !== 'preview') record(old)
      report()
      return
    }
    if (locked() && !['fit', 'zoom'].includes(key)) return explain('请先解除位置锁定。')
    let next = box,
      style = prev
    if (key === 'avoid') {
      next = fitWidgetSize(id, { w: box[2], h: box[3] }, boxes, W)
      if (pieces.some((p) => p.id !== id && collides(boxes[p.id], next))) {
        editor.inspector.noSpace()
        return
      }
    } else if (key === 'align') next = alignBox(box, W, value)
    else if (key === 'scale') next = scaleBox(item, box, W, value)
    else if (['x', 'y', 'w', 'h'].includes(key)) {
      const changed = box.slice()
      changed['xywh'.indexOf(key)] = value
      next = frameBounds(item, changed, W, prev, key === 'w' ? 'w' : 'h')
    } else if (key === 'reset') {
      style = groupProps(prev)
      const target = item.base || [box[0], box[1], item.mw, item.mh]
      next = frameBounds(item, target, W)
    } else {
      if (key === 'paste') {
        style = { ...value, ...groupProps(prev) }
        if (item.dial) delete style.ratio
      } else {
        if (key === 'lock') {
          key = 'aspect'
          value = prev.ratio ? 'free' : 'lock'
        }
        style = properties(item, prev, box, { [key]: value })
      }
      if (aspect(item, style, W) !== aspect(item, prev, W))
        next = frameBounds(item, box, W, style, 'area', 0.5, 0.5)
    }
    putStyle(id, style)
    boxes[id] = next
    editor.reset = false
    editor.confirm = false
    place(item, next)
    if (phase !== 'preview') record(old)
    report()
  }
  function setSize(size) {
    if (
      !editor ||
      !editor.id ||
      editor.drag ||
      editor.layer.inert ||
      !size ||
      locked() ||
      editor.ids.length > 1
    )
      return
    const { id, boxes } = editor
    const [, , w, h] = boxes[id]
    if (Math.abs(w - size.w) < 0.5 && Math.abs(h - size.h) < 0.5) return
    const old = snapshot()
    const item = byId(id)
    const [, , width, height] = frameBounds(
      item,
      [0, 0, size.w, size.h],
      W,
      editor.forms[id],
      'area',
    )
    boxes[id] = fitWidgetSize(id, { w: width, h: height }, boxes, W)
    editor.reset = false
    place(item, boxes[id])
    record(old)
  }
  function protectPositions(original) {
    // Auto-layout and reviewed commands must leave locked cards and groups intact.
    const anchors = Object.keys(original).filter(
      (id) =>
        original[id] && editor.boxes[id] && (editor.forms[id]?.locked || editor.forms[id]?.group),
    )
    if (!anchors.length) return
    for (const id of anchors) editor.boxes[id] = original[id]
    for (const p of catalog) {
      const box = editor.boxes[p.id]
      if (!box || anchors.includes(p.id) || !anchors.some((id) => collides(box, editor.boxes[id])))
        continue
      editor.boxes[p.id] = fitWidgetSize(p.id, { w: box[2], h: box[3] }, editor.boxes, W)
    }
  }
  function autoArrange() {
    const before = editor.boxes
    const values = arrange(catalog, editor.boxes, W, current, root.classList.contains('compact'))
    editor.boxes = from(catalog, (p) => (values[p.id] ? bound(p, values[p.id]) : 0))
    protectPositions(before)
  }
  function apply(old) {
    reconcile(editor.boxes)
    if (old) record(old)
    paint(editor.boxes)
    choose(editor.id, false, false, true)
  }
  function toggle(ids) {
    if (!editor || editor.drag || !ids.length || !ids.every(allowedCard)) return
    if (ids.some((id) => editor.boxes[id] && editor.forms[id]?.locked))
      return explain('请先解锁选中组件再移除。')
    const old = snapshot()
    let reflow = false
    for (const id of ids) {
      const item = catalog.find((p) => p.id === id)
      if (!item) continue
      if (editor.boxes[id]) {
        editor.removed[id] = editor.boxes[id]
        editor.boxes[id] = 0
      } else {
        const box = freeSpace(item, editor.boxes, W, editor.removed[id])
        if (!box) reflow = true
        editor.boxes[id] = bound(item, box || item.base || [0, 0, item.mw, item.mh])
        editor.id = id
      }
    }
    // Detach removed cards before they can leave a dangling parent or reuse
    // a group number after being added again. Undo restores the entire tree.
    for (const id of ids) {
      if (editor.boxes[id] || !editor.forms[id]?.group) continue
      const { group, parents, ...style } = editor.forms[id]
      putStyle(id, style)
    }
    cleanGroups(editor.forms)
    if (reflow) autoArrange()
    editor.ids = []
    editor.reset = false
    apply(old)
    if (reflow) notify('已自动排布，可按 Ctrl + Z 撤销')
  }
  // Apply a reviewed collection as one layout operation. Reserve a side column
  // for explicit corner placements before searching for less disruptive gaps.
  function compose(plan) {
    if (!plan.length) return
    if (!plan.every(available)) throw new Error('需要的组件尚未安装。')
    if (
      !designer &&
      plan.some((w) => w.shape || w.fit || w.aspect || w.zoom || w.radius || w.rotate || w.scale)
    )
      throw new Error('调整外观或缩放比例需要安装专业设计器。')
    open()
    if (!editor) throw new Error('请退出全屏阅读或布局编辑后重试')
    const old = snapshot()
    const requests = plan.map((w) => ({ ...w, item: catalog.find((p) => p.id === w.id) }))
    if (requests.some((w) => !w.item)) {
      finish(false)
      throw new Error('组件列表已经变化，请重新预览')
    }
    if (
      requests.some(
        (r) =>
          editor.boxes[r.id] &&
          (editor.forms[r.id]?.locked || editor.forms[r.id]?.group) &&
          (r.position || r.aspect || r.scale || r.shape || r.size),
      )
    ) {
      finish(false)
      throw new Error('目标组件已锁定或属于组合，请在图层中解锁或解组后调整。')
    }
    let reflow = false
    for (const req of requests) {
      const { item, id, position, size, scale, shape, aspect: ar } = req
      const prior = editor.boxes[id]
      const preset = widgetSizes(item, W).find((d) => d.key === (size || 'standard'))
      const initial =
        prior && !size ? prior : [prior?.[0] ?? 46, prior?.[1] ?? 105, preset.w, preset.h]
      const style = properties(item, editor.forms[id], initial, req)
      putStyle(id, style)
      const bounded = frameBounds(
        item,
        initial,
        W,
        style,
        shape === 'circle' || typeof ar === 'number' ? 'area' : 'h',
        0.5,
        0.5,
      )
      const desired = scale ? scaleBox(item, bounded, W, scale) : bounded
      req.dim = { w: desired[2], h: desired[3] }
      req.desired = desired
      req.sizing = !!position || !!size || !!scale || !!ar || shape === 'circle'
      if (prior) continue
      const space = freeSpace({ ...item, mw: desired[2], mh: desired[3] }, editor.boxes, W)
      if (!space) reflow = true
      editor.boxes[id] = bound(item, space || desired)
    }
    const dimensions = ({ dim }) => dim
    const sides = requests.filter((r) => /[lr]$/.test(r.position || ''))
    const sideWidth = (edge) =>
      Math.max(
        0,
        ...sides.filter((r) => r.position.endsWith(edge)).map((r) => dimensions(r).w + 16),
      )
    const left = sideWidth('l'),
      right = sideWidth('r'),
      rest = W - left - right
    const leftCards = sides.filter((r) => r.position.endsWith('l'))
    const rail = leftCards.length === 1 ? leftCards[0] : null
    const share = rail && rail.position.length === 2 && left >= 220 && dimensions(rail).h <= 360
    if (
      sides.length &&
      (rest >= 1010 || (share && rest >= 740 && ['home', 'live'].includes(current)))
    ) {
      const reduced = { ...editor.boxes }
      for (const r of sides) reduced[r.id] = 0
      if (share) {
        const h = dimensions(rail).h + 16
        let top = 105 + (rail.position === 'tl' ? h : 0)
        let bottom = 879 - (rail.position === 'bl' ? h : 0)
        const put = (id, y, height) => {
          const item = catalog.find((p) => p.id === id)
          editor.boxes[id] = bound(item, [46, y, left - 16, height])
          reduced[id] = 0
        }
        for (const [key, height] of [
          ['status', 62],
          ['focus', 110],
        ])
          if (reduced[key]) {
            bottom -= height
            put(key, bottom, height)
            bottom -= 16
          }
        if (reduced.side) put('side', top, bottom - top)
      }
      const arranged = arrange(catalog, reduced, rest, current, root.classList.contains('compact'))
      for (const p of catalog) {
        const box = arranged[p.id]
        if (
          !box ||
          ['brand', 'tools', 'clock', 'search', 'controls', 'dock', 'music', 'footer'].includes(
            p.id,
          )
        )
          continue
        const [x, y, w, h] = box
        editor.boxes[p.id] = bound(p, [x + left, y, w, h])
      }
    } else if (reflow) autoArrange()
    const boxes = editor.boxes
    const arrangedBoxes = { ...boxes }
    for (const req of requests) if (req.sizing) boxes[req.id] = 0
    // Place explicit positions first. A size-only request should use its
    // allocated cell instead of taking a reserved corner from another widget.
    for (const req of requests
      .slice()
      .sort((a, b) => Number(!!b.position) - Number(!!a.position))) {
      const { id, item, position: pos } = req
      if (!req.sizing) continue
      const { w, h } = dimensions(req)
      const anchor = old.boxes[id] ? req.desired : arrangedBoxes[id] || [W - 46 - w, 105]
      const x = !pos
        ? anchor[0]
        : pos.endsWith('l')
          ? 46
          : pos.endsWith('r')
            ? W - 46 - w
            : (W - w) / 2
      const y = !pos
        ? anchor[1]
        : pos.startsWith('t')
          ? 105
          : pos.startsWith('b')
            ? 879 - h
            : (984 - h) / 2
      boxes[id] = [x, y, w, h]
      let adjusted = bound(item, fitWidgetSize(id, { w, h }, boxes, W))
      const slot = arrangedBoxes[id]
      if (
        !pos &&
        !old.boxes[id] &&
        slot &&
        !req.size &&
        !req.scale &&
        Object.entries(boxes).some(([key, b]) => key !== id && b && collides(adjusted, b))
      ) {
        adjusted = frameBounds(item, slot, W, editor.forms[id], 'inside', 0.5, 0.5)
      }
      boxes[id] = adjusted
    }
    editor.reset = false
    protectPositions(old.boxes)
    editor.id = plan[0].id
    apply(old)
    // Keep the normal overlap warning and handles available on crowded desktops.
    if (!editor.overlaps) finish(true)
    return !!editor
  }
  function preview(on) {
    if (on && designer) {
      editor.restoreLayers = !editor.layers.panel.hidden
      if (editor.restoreLayers) openLayers(false)
      editor.restorePanel = !editor.inspector.panel.hidden
      if (editor.restorePanel) inspect(false)
    }
    if (on && !editor.library.panel.hidden) library(false)
    document.body.classList.toggle('board-preview', on)
    const toggle = editor.bar.querySelector('[data-cmd=preview]')
    toggle.textContent = on ? '继续编辑' : '预览'
    toggle.setAttribute('aria-pressed', String(on))
    editor.layer.inert = on
    if (!on && editor.restoreLayers) {
      editor.restoreLayers = false
      openLayers(true)
    }
    if (!on && editor.restorePanel) {
      editor.restorePanel = false
      inspect(true)
    }
    visibility?.(forms(), editor.boxes)
  }
  function command(cmd) {
    if (!editor || !cmd || editor.drag) return
    if (!designer && ['inspect', 'layers', 'snap'].includes(cmd)) return
    if (cmd === 'cancel') return finish(false)
    if (cmd === 'save') {
      if (editor.overlaps && !editor.confirm && !editor.reset) {
        editor.confirm = true
        report()
        return
      }
      return finish(true)
    }
    if (cmd === 'preview') return preview(!editor.layer.inert)
    preview(false)
    editor.confirm = false
    if (cmd === 'layers') return openLayers(editor.layers.panel.hidden)
    if (cmd === 'inspect') return inspect(editor.inspector.panel.hidden)
    if (cmd === 'library') return library(editor.library.panel.hidden)
    if (cmd === 'arrange') {
      const old = snapshot()
      autoArrange()
      editor.reset = false
      apply(old)
      return
    }
    if (cmd === 'snap') {
      editor.snap = !editor.snap
      editor.bar.querySelector('[data-cmd=snap]').setAttribute('aria-pressed', String(editor.snap))
    } else if (cmd === 'undo' || cmd === 'redo') {
      const before = cmd === 'undo' ? editor.before : editor.after
      const after = cmd === 'undo' ? editor.after : editor.before
      if (!before.length) return
      after.push(snapshot())
      const state = before.pop()
      if (state.width !== W) {
        state.reference ??= { width: state.width, boxes: { ...state.boxes } }
        state.boxes = from(catalog, (p) => {
          const box = state.reference.boxes[p.id]
          if (box === undefined) return p.dormant ? 0 : p.base
          return box
            ? restoreBox(p, unpack(pack(box, state.reference.width), W), W, state.forms[p.id])
            : 0
        })
        state.removed = {}
      }
      Object.assign(editor, state)
      apply()
    } else if (cmd === 'reset') {
      const old = snapshot()
      editor.boxes = { ...editor.base }
      editor.forms = inactive(prefs.current().forms?.[editor.page])
      editor.ids = []
      editor.removed = {}
      editor.reset = true
      apply(old)
    }
    report()
  }
  function finish(save) {
    const { boxes, reset, page, bar, help, layer } = editor
    if (save) {
      const frames = { ...prefs.current().frames }
      if (reset) {
        const keep = inactive(frames[page])
        if (Object.keys(keep).length) frames[page] = keep
        else delete frames[page]
      } else {
        const result = { ...frames[page] }
        for (const p of catalog) {
          if (boxes[p.id]) result[p.id] = pack(boxes[p.id], W)
          else if (p.extra || p.dormant) delete result[p.id]
          else result[p.id] = 0
        }
        frames[page] = result
      }
      const nextForms = { ...prefs.current().forms }
      // Preserve disabled packs across a normal save, a reset and any undo in between.
      const styles = Object.fromEntries(
        Object.entries(editor.forms).filter(([id]) => frames[page]?.[id]),
      )
      cleanGroups(styles)
      if (Object.keys(styles).length) nextForms[page] = styles
      else delete nextForms[page]
      if (!prefs.edit({ frames, forms: nextForms })) return
    }
    if (!disposed)
      window.dispatchEvent(new CustomEvent('xiyu:editor', { detail: save ? 'save' : 'cancel' }))
    if (designer) {
      editor.layers.panel.remove()
      editor.inspector.panel.remove()
    }
    editor.library.panel.remove()
    editor = null
    document.removeEventListener('keydown', keys, true)
    bar.remove()
    help.remove()
    layer.remove()
    document.body.classList.remove(
      'arranging',
      'board-preview',
      'catalog-open',
      'inspecting-frame',
      'layers-open',
    )
    for (const el of [$('#work'), $('#mast'), $('#foot')]) if (el) el.inert = false
    if (disposed) return
    prefs.checkDisplay?.()
    resize()
    refresh()
    footer()
    const trigger = rescue.hidden ? $('#layout-open') : rescue
    trigger.focus({ preventScroll: true })
    if (save) notify(reset ? '已恢复本页默认布局' : '已应用「' + pages[page] + '」布局')
  }

  function begin(e) {
    const hit = e.target.closest('[data-frame]')
    const cluster = e.target.closest('.cluster')
    if (!e.isPrimary || e.button !== 0 || editor.drag || editor.layer.inert) return
    e.preventDefault()
    const add = designer && (e.ctrlKey || e.metaKey || e.shiftKey || editor.multi)
    if (!hit && !cluster) {
      if (!designer || !pieces.length) return
      const bounds = root.getBoundingClientRect()
      editor.drag = {
        marquee: true,
        sx: e.clientX,
        sy: e.clientY,
        pointer: e.pointerId,
        handle: editor.layer,
        old: snapshot(),
        unit: scale(),
        bounds,
        add,
      }
      editor.layer.setPointerCapture(e.pointerId)
      return
    }
    const id = hit?.dataset.frame || editor.id
    if (e.target.closest('[data-remove-widget]'))
      return toggle(editor.ids.includes(id) ? editor.ids : [id])
    const edge = e.target.dataset.edge || ''
    if (hit && add && !edge) {
      const selected = editor.ids.includes(id)
      choose(id, true, true)
      if (selected || editor.multi) return
    } else if (hit) choose(id, true, false, true)
    if (locked()) {
      if (!add && hit && editor.ids.length > 1) choose(id, true)
      if (locked())
        return explain(
          designer ? '已锁定位置，按 K 解锁。' : '已锁定位置，安装专业设计器后可解锁。',
        )
    }
    const stops =
      designer && tools.guideTargets(editor.ids, editor.boxes, editor.forms, editor.scope)
    editor.drag = {
      id,
      edge,
      collapse: !edge && !add && editor.ids.length > 1,
      sx: e.clientX,
      sy: e.clientY,
      pointer: e.pointerId,
      handle: e.target.closest('[data-edge]') || hit,
      old: snapshot(),
      unit: scale(),
      stops,
    }
    // Capture on the actual handle so the browser can still dispatch a double
    // click to the selected frame after the two pointer releases.
    editor.drag.handle.setPointerCapture(e.pointerId)
  }
  function change(item, original, edge, dx, dy, stops, proportional) {
    if (locked()) return
    const many = editor.ids.length > 1
    const initial = editor.drag?.old.boxes || editor.boxes
    const bounds = many ? tools.selectionBounds(editor.ids, initial) : original
    let gx, gy
    if (stops) {
      // Hold the magnetic zone near five device pixels at normal zoom.
      const tolerance = Math.min(9, Math.max(3, 5 / editor.drag.unit))
      gx = tools.snapAxis(stops[0], 0, W, bounds, edge, dx, dy, tolerance)
      gy = tools.snapAxis(stops[1], 1, 1000, bounds, edge, dx, dy, tolerance)
      dx += gx?.offset ?? 0
      dy += gy?.offset ?? 0
    }
    let box
    if (many) {
      const result = transform(edge ? 'resize' : 'move', initial, dx, dy, edge)
      if (result.error) return explain(result.error)
      editor.boxes = result.boxes
      box = tools.selectionBounds(editor.ids, editor.boxes)
    } else {
      box = dragBox(item, original, W, editor.forms[item.id], edge, dx, dy, proportional)
      editor.boxes[item.id] = box
    }
    const exact = (i, g) => (g && Math.abs(box[i] + g.anchor * box[i + 2] - g.at) < 0.2 ? g : null)
    guides(exact(0, gx), exact(1, gy))
    editor.confirm = false
    editor.reset = false
    for (const key of editor.ids) place(byId(key), editor.boxes[key])
    report()
  }
  function guides(x, y) {
    if (!designer) return
    const { layer } = editor
    const marks = layer.querySelector('.gap-lines')
    marks.hidden = !x?.segments.length && !y?.segments.length
    for (const axis of [0, 1]) {
      const line = layer.querySelector(axis ? '.line-y' : '.line-x')
      const guide = axis ? y : x
      const inline =
        guide?.kind === 'equal' &&
        guide.segments.every((segment) => segment.to - segment.from >= (axis ? 34 : 48))
      line.hidden = !guide || inline
      if (guide) {
        line.style[axis ? 'top' : 'left'] = px(guide.at)
        line.dataset.kind = guide.kind
        line.dataset.label = guide.label
        line.toggleAttribute('data-edge-flip', guide.at > (axis ? 1000 : W) - 120)
      }
      if (marks.hidden) continue
      for (const i of [0, 1]) {
        const mark = marks.children[2 * axis + i],
          seg = guide?.segments[i]
        mark.hidden = !seg
        if (!seg) continue
        mark.dataset.axis = axis ? 'y' : 'x'
        if (inline) mark.dataset.gap = Math.round(seg.to - seg.from)
        else delete mark.dataset.gap
        Object.assign(mark.style, {
          left: px(axis ? seg.cross : seg.from),
          top: px(axis ? seg.from : seg.cross),
          width: px(axis ? 1.5 : seg.to - seg.from),
          height: px(axis ? seg.to - seg.from : 1.5),
        })
      }
    }
  }
  function move(e) {
    const drag = editor?.drag
    if (!drag || drag.pointer !== e.pointerId) return
    const { id, sx, sy, unit, old, edge, stops } = drag
    if (!drag.moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 2) return
    drag.moved = true
    if (drag.marquee) {
      const { bounds, add } = drag
      const limit = (a, max) => Math.min(max, Math.max(0, a))
      const x1 = limit((sx - bounds.left) / unit, W),
        x2 = limit((e.clientX - bounds.left) / unit, W)
      const y1 = limit((sy - bounds.top) / unit, 1000),
        y2 = limit((e.clientY - bounds.top) / unit, 1000)
      const rect = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x1 - x2), Math.abs(y1 - y2)]
      const mark = editor.layer.querySelector('.marquee')
      mark.hidden = false
      Object.assign(mark.style, {
        left: px(rect[0]),
        top: px(rect[1]),
        width: px(rect[2]),
        height: px(rect[3]),
      })
      const keys = editor.order.filter(
        (key) => inScope(editor.forms[key], editor.scope) && collides(rect, editor.boxes[key]),
      )
      const ids = expandGroups(
        add ? [...old.ids, ...keys] : keys,
        editor.order,
        editor.forms,
        editor.scope,
      )
      editor.ids = ids.length ? ids : old.ids
      editor.id = editor.ids.includes(old.id) ? old.id : editor.ids.at(-1)
      $('#board-select').value = editor.id
      report()
      return
    }
    change(
      byId(id),
      old.boxes[id],
      edge,
      (e.clientX - sx) / unit,
      (e.clientY - sy) / unit,
      editor.snap && !e.altKey ? stops : null,
      e.shiftKey,
    )
  }
  function end(e) {
    const drag = editor?.drag
    if (!drag || e.pointerId !== drag.pointer) return
    move(e)
    editor.drag = null
    guides()
    if (drag.marquee) {
      editor.layer.querySelector('.marquee').hidden = true
      if (!drag.moved && editor.id) choose(editor.id)
    } else if (drag.moved) record(drag.old)
    else if (drag.collapse) choose(drag.id, true)
    if (drag.handle.hasPointerCapture(e.pointerId)) drag.handle.releasePointerCapture(e.pointerId)
  }
  function cancelDrag() {
    const d = editor?.drag
    if (!d) return
    editor.drag = null
    Object.assign(editor, d.old)
    $('#board-select').value = editor.id
    if (designer) editor.layer.querySelector('.marquee').hidden = true
    guides()
    paint(editor.boxes)
    if (d.handle.hasPointerCapture(d.pointer)) d.handle.releasePointerCapture(d.pointer)
  }
  function keys(e) {
    if (!editor || document.querySelector('dialog[open]')) return
    if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'm' && !e.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) window.dispatchEvent(new Event('xiyu:open-components'))
      return
    }
    e.stopPropagation()
    const k = e.key.toLowerCase()
    const ctrl = e.ctrlKey || e.metaKey
    if (e.isComposing) return
    if (e.target.matches?.('.shelf-find input') && !['tab', 'escape'].includes(k)) return
    if (k === 'escape') {
      e.preventDefault()
      if (editor.drag) cancelDrag()
      else if (editor.layer.inert) preview(false)
      else if (editor.scope && editor.inspector.panel.hidden && editor.library.panel.hidden)
        enterGroup(true)
      else if (designer && !editor.layers.panel.hidden) openLayers(false)
      else if (designer && !editor.inspector.panel.hidden) inspect(false)
      else if (!editor.library.panel.hidden) library(false)
      else finish(false)
      return
    }
    if (editor.drag) return
    const field = e.target.closest?.('#frame-inspector :is(input, select)')
    if (field && k !== 'tab' && !(field.type === 'range' && ctrl && ['z', 'y'].includes(k))) {
      if (k === 'enter' && (ctrl || (field.tagName !== 'SELECT' && field.type !== 'color'))) {
        e.preventDefault()
        field.blur()
        if (ctrl) command('save')
      }
      return
    }
    if (designer && !editor.layer.inert && !field && !e.altKey) {
      const key = ctrl
        ? {
            a: 'all',
            g: e.shiftKey ? 'ungroup' : 'group',
            '[': e.shiftKey ? 'back' : 'down',
            ']': e.shiftKey ? 'front' : 'up',
            '{': 'back',
            '}': 'front',
          }[k]
        : { k: 'lock', l: 'layers' }[k]
      if (key) {
        e.preventDefault()
        if (!e.repeat) key === 'layers' ? command(key) : layerCommand(key)
        return
      }
    }
    if (designer && k === 'p' && !ctrl && !e.altKey && !e.repeat && !editor.layer.inert) {
      e.preventDefault()
      command('inspect')
      return
    }
    if (ctrl && ['z', 'y', 'enter'].includes(k)) {
      e.preventDefault()
      if (!e.repeat) command(k === 'enter' ? 'save' : k === 'y' || e.shiftKey ? 'redo' : 'undo')
      return
    }
    if (
      !ctrl &&
      !e.altKey &&
      !e.shiftKey &&
      editor.id &&
      !editor.layer.inert &&
      /^[1-4]$/.test(k)
    ) {
      e.preventDefault()
      if (!e.repeat) editor.sizes.pick(Number(k) - 1)
      return
    }
    if (k === 'delete' && editor.id && !editor.layer.inert && !e.repeat) {
      e.preventDefault()
      toggle(editor.ids)
      return
    }
    if (k === 'tab') {
      const nodes = [
        ...document.querySelectorAll(
          '#board-tools button:enabled,#board-tools select:enabled, body:not(.board-preview) #board-help .board-presets:not([hidden]) button,#board-edit:not([inert]) .frame,#widget-library:not([hidden]) :is(input,button:enabled),#frame-inspector:not([hidden]) :is(input:enabled,select:enabled,button:enabled),#board-layers:not([hidden]) button:enabled,[data-editor-tool] button:enabled',
        ),
      ].filter((node) => node.getClientRects().length)
      if (!nodes.length) return
      e.preventDefault()
      nodes[
        (nodes.indexOf(document.activeElement) + nodes.length + (e.shiftKey ? -1 : 1)) %
          nodes.length
      ].focus()
      return
    }
    if (
      editor.id &&
      k.startsWith('arrow') &&
      !editor.layer.inert &&
      e.target.tagName !== 'SELECT'
    ) {
      e.preventDefault()
      if (locked())
        return explain(
          designer ? '已锁定位置，按 K 解锁。' : '已锁定位置，安装专业设计器后可解锁。',
        )
      const item = byId(editor.id),
        old = snapshot(),
        amount = e.shiftKey ? 10 : 1
      const dx = k === 'arrowleft' ? -amount : k === 'arrowright' ? amount : 0
      const dy = k === 'arrowup' ? -amount : k === 'arrowdown' ? amount : 0
      change(item, old.boxes[item.id], e.altKey ? 'se' : '', dx, dy)
      record(old)
    }
  }
  // Optional editing tools receive a detached snapshot with no live DOM or content.
  // Use the same geometry, selection and history as direct edits.
  function editPort(readOnly = false) {
    const session = editor
    const ready = () =>
      !readOnly && editor === session && !session.layer.inert && !session.drag && !session.tracking
    if (!editor || (editor.layer.inert && !readOnly)) return null
    if (editor.drag)
      return editor.drag.edge || editor.drag.marquee
        ? null
        : { drag: editor.drag.pointer, cancelDrag }
    if (!readOnly && !ready()) return null
    return {
      ids: [...editor.ids],
      page: editor.page,
      reset: editor.reset,
      names: from(catalog, (p) => p.name),
      frames: from(catalog, (p) => (editor.boxes[p.id] ? pack(editor.boxes[p.id], W) : 0)),
      // Reserve dormant group numbers when receiving another screen's selection.
      // Only the visible catalog contributes selectable IDs and outbound frames.
      forms: structuredClone(editor.forms),
      remove(ids) {
        if (!ready() || locked(ids) || ids.some((id) => !editor.boxes[id])) return false
        toggle(ids)
        return true
      },
      insert({ frames, forms }) {
        const ids = Object.keys(frames)
        if (
          !ready() ||
          !ids.length ||
          locked(ids) ||
          ids.some((id) => !catalog.some((p) => p.id === id) || editor.forms[id]?.group)
        )
          return false
        const old = snapshot()
        for (const id of ids) {
          const item = catalog.find((p) => p.id === id)
          putStyle(id, forms[id] || {})
          editor.boxes[id] = restoreBox(item, unpack(frames[id], W), W, forms[id])
        }
        editor.scope = null
        editor.reset = false
        editor.id = ids[0]
        editor.ids = ids
        apply(old)
        return true
      },
    }
  }
  return {
    blockChange() {
      if (disposed) return ''
      return editor ? '请先完成布局编辑。' : utilities.blockChange()
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (editor) finish(false)
      utilities.dispose()
      cleanSurfaces()
      rescue.remove()
      root.classList.remove('freeboard')
      visibility?.({}, {})
      for (const node of root.querySelectorAll('[data-widget],[data-widget-off],#foot .demo span'))
        prior.get(node)?.()
      pieces = []
      catalog = []
    },
    editPort,
    open,
    compose,
    configure(item, ...args) {
      if (!allowedCard(item.id)) throw new Error('需要的组件尚未安装。')
      return utilities.configure(item, ...args)
    },
    personal: utilities.personal,
    links: utilities.links,
    readyToLeave: () => !editor && !disposed && utilities.readyToLeave?.(),
    settled: utilities.settled,
    peek: utilities.peek,
    utilities: () => utilities.items.filter(available),
    refresh,
    get editing() {
      return !!editor
    },
  }
}
