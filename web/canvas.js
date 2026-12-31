import { createUtilities, createCatalog } from './widgets.js'
import { arrange, freeSpace } from './widget-layout.js'
import { fitWidgetSize, sizePicker, widgetSizes } from './widget-sizes.js'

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
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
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

// Align moving edges and centres against other components and the desktop.
// Adjacent edges also suggest a twelve-unit gutter. Alt suppresses all guides.
function magnet(points, stops, limit) {
  let best = 6,
    offset = 0,
    mark = null
  for (const p of points) {
    for (const s of [0, limit / 2, limit, ...stops]) {
      if (Math.abs(s - p) < best) {
        best = Math.abs(s - p)
        offset = s - p
        mark = s
      }
    }
  }
  return [offset, mark]
}

export function createCanvas({ root, prefs, resize, icon, notify, footer, insertDraft, software }) {
  const utilities = createUtilities({
    software,
    root,
    icon,
    notify,
    insertDraft,
    layout(id) {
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
      const node = root.querySelector(selector)
      if (!node) continue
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
        note.title = note.textContent.trim()
        if (note.textContent.includes('同步中'))
          item.minW = Math.max(item.minW, Math.ceil(d[2] * 0.88))
      }
      item.base = bound(item, d)
      result.push(item)
    }
    return result.concat(utilities.items)
  }
  function bound(item, rect) {
    let [x, y, w, h] = rect
    w = clamp(w, item.minW, W)
    h = clamp(h, item.minH, 1000)
    if (item.dial) w = h = Math.min(w, h)
    return [clamp(x, 0, W - w), clamp(y, 0, 1000 - h), w, h]
  }
  function place(item, box) {
    const { node, mw, mh, cap, id } = item
    const [x, y, w, h] = box
    const z = Math.min(cap, w / mw, h / mh)
    node.dataset.widget = id
    for (const [k, v] of Object.entries({
      fx: px(x),
      fy: px(y),
      fw: px(w / z),
      fh: px(h / z),
      fz: z,
    }))
      node.style.setProperty('--' + k, v)
    if (item.hit) {
      item.hit.toggleAttribute('data-room', y > 33 && h > 140)
      item.hit.toggleAttribute('data-narrow', w < 100 || h < 35)
      Object.assign(item.hit.style, { left: px(x), top: px(y), width: px(w), height: px(h) })
    }
  }
  function reconcile(boxes) {
    pieces = catalog.filter((p) => boxes[p.id])
    for (const p of catalog) p.node.toggleAttribute('data-widget-off', !boxes[p.id])
    utilities.sync(boxes, !!editor)
    rescue.hidden = !!editor || !!boxes.controls
    if (editor) {
      if (!byId(editor.id)) editor.id = pieces[0]?.id
      handles()
      editor.library.update(catalog, boxes)
    }
  }
  function paint(boxes) {
    for (const item of pieces) place(item, boxes[item.id] || item.base)
    root.classList.add('freeboard')
    if (editor) report()
  }
  function refresh() {
    const page = pageKey()
    if (editor && editor.page !== page) {
      finish(false)
      notify('页面已变化，已退出布局编辑。')
      return
    }
    current = page
    const saved = prefs.current().frames[current]
    const previousWidth = W
    if (root.classList.contains('reading') || (!editor && !saved)) {
      const cleared = root.classList.contains('freeboard')
      root.classList.remove('freeboard')
      utilities.sync({}, false)
      rescue.hidden = true
      if (cleared) footer()
      return
    }
    catalog = defaults()
    const source = editor ? editor.boxes : saved
    const boxes = from(catalog, (item) => {
      const value = source?.[item.id]
      return value === 0
        ? 0
        : value
          ? bound(item, editor ? unpack(pack(value, previousWidth), W) : unpack(value, W))
          : item.dormant
            ? 0
            : item.base
    })
    if (editor) {
      if (previousWidth !== W || (editor.drag && !boxes[editor.drag.id])) {
        editor.removed = {}
        editor.drag = null
        editor.before = []
        editor.after = []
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
          ? bound(item, unpack(saved[item.id], W))
          : base[item.id],
    )
    const bar = document.createElement('div'),
      layer = document.createElement('div'),
      help = document.createElement('div')
    editor = {
      page: current,
      boxes,
      id,
      library: createCatalog(icon, pages[current], toggle, () => library(false)),
      removed: {},
      base,
      bar,
      layer,
      help,
      before: [],
      after: [],
      snap: true,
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
      action('snap', icon('model', 17) + '吸附', '对齐吸附，按住 Alt 暂时停用') +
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
      '<span class="board-size"><b></b><span></span><small></small></span><div class="board-presets"></div><span class="board-tip">拖动移动 · 拉边缩放<span class="key-tip">　方向键微调 · Alt + 方向键缩放</span></span><span class="board-warn" role="status"></span>'
    editor.sizes = sizePicker(help.querySelector('.board-presets'), setSize)
    for (const el of [$('#work'), $('#mast'), $('#foot')]) el.inert = true
    document.body.append(bar, help, editor.library.panel)
    bar.querySelector('[data-cmd=library]').setAttribute('aria-controls', 'widget-library')
    library(showLibrary)
    root.append(layer)
    bar.querySelector('[data-cmd=snap]').setAttribute('aria-pressed', 'true')
    bar.onclick = (e) => command(e.target.closest('[data-cmd]')?.dataset.cmd)
    $('#board-select').onchange = (e) => choose(e.target.value, true)
    reconcile(boxes)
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
      layer.innerHTML = '<i class="guide line-x" hidden></i><i class="guide line-y" hidden></i>'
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
  function choose(id, focus = false) {
    if (!editor || !byId(id)) return
    editor.id = id
    $('#board-select').value = id
    for (const p of pieces) p.hit.setAttribute('aria-pressed', String(id === p.id))
    if (focus) byId(id).hit.focus({ preventScroll: true })
    report()
  }
  function report() {
    const { boxes, bar, id, help } = editor
    const [x, y, w, h] = boxes[id] || []

    const item = byId(id)
    const size = help.querySelector('.board-size')
    size.querySelector('b').textContent = item?.name || '点击组件库，添加第一个组件'
    size.querySelector('span').textContent = item ? Math.round(w) + ' × ' + Math.round(h) : ''
    size.querySelector('small').textContent = item
      ? 'X ' + Math.round(x) + '　Y ' + Math.round(y)
      : ''
    editor.sizes.update(item, W, w, h)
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
    editor.overlaps = hit.size > 0
    help.querySelector('.board-warn').textContent = hit.size ? hit.size + ' 个组件有重叠' : ''
    bar.querySelector('[data-cmd=undo]').disabled = !editor.before.length
    bar.querySelector('[data-cmd=redo]').disabled = !editor.after.length
    const save = bar.querySelector('[data-cmd=save]')
    save.textContent = editor.confirm ? '仍然保存' : '保存布局'
    save.toggleAttribute('data-warning', !!editor.confirm)
  }
  function snapshot() {
    return { boxes: { ...editor.boxes }, id: editor.id, reset: editor.reset }
  }
  function record(old) {
    if (equal(old.boxes, editor.boxes) && old.reset === editor.reset) return
    editor.before.push(old)
    if (editor.before.length > 80) editor.before.shift()
    editor.after = []
    editor.confirm = false
    report()
  }
  function library(on) {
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
  function setSize(size) {
    if (!editor || !editor.id || editor.drag || editor.layer.inert || !size) return
    const { id, boxes } = editor
    const [, , w, h] = boxes[id]
    if (Math.abs(w - size.w) < 0.5 && Math.abs(h - size.h) < 0.5) return
    const old = snapshot()
    const item = byId(id)
    boxes[id] = bound(item, fitWidgetSize(id, size, boxes, W))
    editor.reset = false
    place(item, boxes[id])
    record(old)
  }
  function autoArrange() {
    const values = arrange(catalog, editor.boxes, W, current, root.classList.contains('compact'))
    editor.boxes = from(catalog, (p) => (values[p.id] ? bound(p, values[p.id]) : 0))
  }
  function apply(old) {
    reconcile(editor.boxes)
    if (old) record(old)
    paint(editor.boxes)
    choose(editor.id)
  }
  function toggle(ids) {
    if (!editor || editor.drag || !ids.length) return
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
        editor.boxes[id] = box || item.base || [0, 0, item.mw, item.mh]
        editor.id = id
      }
    }
    if (reflow) autoArrange()
    editor.reset = false
    apply(old)
    if (reflow) notify('已自动排布，可按 Ctrl + Z 撤销')
  }
  // Apply a reviewed collection as one layout operation. Reserve a side column
  // for explicit corner placements before searching for less disruptive gaps.
  function compose(plan) {
    if (!plan.length) return
    open()
    if (!editor) throw new Error('请退出全屏阅读或布局编辑后重试')
    const old = snapshot()
    const requests = plan.map((w) => ({ ...w, item: catalog.find((p) => p.id === w.id) }))
    if (requests.some((w) => !w.item)) {
      finish(false)
      throw new Error('组件列表已经变化，请重新预览')
    }
    let reflow = false
    const dimensions = ({ item, size }) =>
      widgetSizes(item, W).find((d) => d.key === (size || 'standard'))
    for (const req of requests) {
      const { item, id, position, size } = req
      if (editor.boxes[id] && !position && !size) continue
      editor.boxes[id] = 0
      const dim = dimensions(req)
      const space = freeSpace({ ...item, mw: dim.w, mh: dim.h }, editor.boxes, W)
      if (!space) reflow = true
      editor.boxes[id] = space || [46, 105, dim.w, dim.h]
    }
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
    for (const req of requests) if (req.position || req.size) boxes[req.id] = 0
    for (const req of requests) {
      const { id, item, position: pos, size } = req
      if (!pos && !size) continue
      const { w, h } = dimensions(req)
      const anchor = old.boxes[id] || [W - 46 - w, 105]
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
      boxes[id] = bound(item, fitWidgetSize(id, { w, h }, boxes, W))
    }
    editor.id = plan[0].id
    apply(old)
    // Keep the normal overlap warning and handles available on crowded desktops.
    if (!editor.overlaps) finish(true)
    return !!editor
  }
  function preview(on) {
    if (on && !editor.library.panel.hidden) library(false)
    document.body.classList.toggle('board-preview', on)
    const toggle = editor.bar.querySelector('[data-cmd=preview]')
    toggle.textContent = on ? '继续编辑' : '预览'
    toggle.setAttribute('aria-pressed', String(on))
    editor.layer.inert = on
  }
  function command(cmd) {
    if (!editor || !cmd || editor.drag) return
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
      Object.assign(editor, before.pop())
      apply()
    } else if (cmd === 'reset') {
      const old = snapshot()
      editor.boxes = { ...editor.base }
      editor.reset = true
      apply(old)
    }
    report()
  }
  function finish(save) {
    const { boxes, reset, page, bar, help, layer } = editor
    if (save) {
      const frames = { ...prefs.current().frames }
      if (reset) delete frames[page]
      else {
        const result = { ...frames[page] }
        for (const p of catalog) {
          if (boxes[p.id]) result[p.id] = pack(boxes[p.id], W)
          else if (p.extra || p.dormant) delete result[p.id]
          else result[p.id] = 0
        }
        frames[page] = result
      }
      if (!prefs.edit({ frames })) return
    }
    editor.library.panel.remove()
    editor = null
    document.removeEventListener('keydown', keys, true)
    bar.remove()
    help.remove()
    layer.remove()
    document.body.classList.remove('arranging', 'board-preview', 'catalog-open')
    for (const el of [$('#work'), $('#mast'), $('#foot')]) el.inert = false
    resize()
    refresh()
    footer()
    const trigger = rescue.hidden ? $('#layout-open') : rescue
    trigger.focus({ preventScroll: true })
    if (save) notify(reset ? '已恢复本页默认布局' : '已应用「' + pages[page] + '」布局')
  }

  function begin(e) {
    const hit = e.target.closest('[data-frame]')
    if (!hit || !e.isPrimary || e.button !== 0 || editor.drag) return
    e.preventDefault()
    const id = hit.dataset.frame
    if (e.target.closest('[data-remove-widget]')) return toggle([id])
    choose(id, true)
    const stops = [[], []]
    for (const p of pieces) {
      if (p.id === id) continue
      const a = editor.boxes[p.id]
      for (const i of [0, 1])
        stops[i].push(a[i], a[i] + a[i + 2] / 2, a[i] + a[i + 2], a[i] - 12, a[i] + a[i + 2] + 12)
    }
    editor.drag = {
      id,
      edge: e.target.dataset.edge || '',
      sx: e.clientX,
      sy: e.clientY,
      pointer: e.pointerId,
      old: snapshot(),
      unit: scale(),
      stops,
    }
    editor.layer.setPointerCapture(e.pointerId)
  }
  function change(item, original, edge, dx, dy, stops) {
    const [a, b, c, d] = original
    const east = edge.includes('e'),
      south = edge.includes('s'),
      west = edge.includes('w'),
      north = edge.includes('n')
    let x = a,
      y = b,
      w = c,
      h = d
    const moving = !edge
    if (stops) {
      const [offX, lineX] = magnet(
        (moving ? [a, a + c / 2, a + c] : east ? [a + c] : west ? [a] : []).map((v) => v + dx),
        stops[0],
        W,
      )
      const [offY, lineY] = magnet(
        (moving ? [b, b + d / 2, b + d] : south ? [b + d] : north ? [b] : []).map((v) => v + dy),
        stops[1],
        1000,
      )
      dx += offX
      dy += offY
      guides(lineX, lineY)
    } else guides()
    if (moving) {
      x += dx
      y += dy
    } else {
      if (east || west) w = clamp(c + (east ? dx : -dx), item.minW, east ? W - a : a + c)
      if (south || north) h = clamp(d + (south ? dy : -dy), item.minH, south ? 1000 - b : b + d)
      if (item.dial) {
        const size = Math.abs(w - c) > Math.abs(h - d) ? w : h
        w = h = Math.min(size, west ? a + c : W - a, north ? b + d : 1000 - b)
      }
      if (west) x = a + c - w
      if (north) y = b + d - h
    }
    editor.boxes[item.id] = bound(item, [x, y, w, h])
    editor.confirm = false
    editor.reset = false
    place(item, editor.boxes[item.id])
    report()
  }
  function guides(x, y) {
    const gx = editor.layer.querySelector('.line-x'),
      gy = editor.layer.querySelector('.line-y')
    gx.hidden = x == null
    gy.hidden = y == null
    if (x != null) gx.style.left = px(x)
    if (y != null) gy.style.top = px(y)
  }
  function move(e) {
    const drag = editor?.drag
    if (!drag || drag.pointer !== e.pointerId) return
    const { id, sx, sy, unit, old, edge, stops } = drag
    if (!drag.moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 2) return
    drag.moved = true
    change(
      byId(id),
      old.boxes[id],
      edge,
      (e.clientX - sx) / unit,
      (e.clientY - sy) / unit,
      editor.snap && !e.altKey ? stops : null,
    )
  }
  function end(e) {
    const drag = editor?.drag
    if (!drag || e.pointerId !== drag.pointer) return
    move(e)
    editor.drag = null
    guides()
    if (drag.moved) record(drag.old)
    if (editor.layer.hasPointerCapture(e.pointerId)) editor.layer.releasePointerCapture(e.pointerId)
  }
  function cancelDrag() {
    const d = editor?.drag
    if (!d) return
    editor.drag = null
    Object.assign(editor, d.old)
    guides()
    paint(editor.boxes)
    if (editor.layer.hasPointerCapture(d.pointer)) editor.layer.releasePointerCapture(d.pointer)
  }
  function keys(e) {
    if (!editor) return
    e.stopPropagation()
    const k = e.key.toLowerCase()
    const ctrl = e.ctrlKey || e.metaKey
    if (e.isComposing) return
    if (e.target.matches?.('.shelf-find input') && !['tab', 'escape'].includes(k)) return
    if (k === 'escape') {
      e.preventDefault()
      if (editor.drag) cancelDrag()
      else if (editor.layer.inert) preview(false)
      else if (!editor.library.panel.hidden) library(false)
      else finish(false)
      return
    }
    if (editor.drag) return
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
      toggle([editor.id])
      return
    }
    if (k === 'tab') {
      const nodes = [
        ...document.querySelectorAll(
          '#board-tools button:enabled,#board-tools select:enabled, body:not(.board-preview) #board-help .board-presets:not([hidden]) button,#board-edit:not([inert]) .frame,#widget-library:not([hidden]) :is(input,button:enabled)',
        ),
      ]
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
      const item = byId(editor.id),
        old = snapshot(),
        amount = e.shiftKey ? 10 : 1
      const dx = k === 'arrowleft' ? -amount : k === 'arrowright' ? amount : 0
      const dy = k === 'arrowup' ? -amount : k === 'arrowdown' ? amount : 0
      change(item, old.boxes[item.id], e.altKey ? 'se' : '', dx, dy)
      record(old)
    }
  }
  return {
    open,
    compose,
    configure: utilities.configure,
    personal: utilities.personal,
    links: utilities.links,
    peek: utilities.peek,
    utilities: () => utilities.items,
    refresh,
    get editing() {
      return !!editor
    },
  }
}
