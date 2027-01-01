const period = 2000
const duration = 60000
const pct = (value) => Math.round(value) + '%'
const gib = (bytes) => (bytes / 1024 ** 3).toFixed(1)

function capacity(key, label) {
  return `<div class="rs-cap rs-${key}">
    <div><span>${label}</span><b>—</b><small>—</small></div>
    <div class="rs-track" aria-hidden="true"><i></i></div>
  </div>`
}

function drawCapacity(el, used, total) {
  const valid =
    Number.isFinite(used) && Number.isFinite(total) && total > 0 && used >= 0 && used <= total
  const ratio = valid ? (100 * used) / total : 0
  el.querySelector('b').textContent = valid ? pct(ratio) : '—'
  el.querySelector('small').textContent = valid
    ? (el.getAttribute('aria-pressed') === 'true'
        ? '可用 ' + gib(total - used)
        : gib(used) + ' / ' + gib(total)) + ' GiB'
    : '—'
  el.title = valid
    ? '已用 ' + gib(used) + ' GiB　·　可用 ' + gib(total - used) + ' GiB'
    : '暂无读数'
  el.querySelector('i').style.width = ratio + '%'
}

function browserPanel(root) {
  root.insertAdjacentHTML(
    'beforeend',
    `
    <div class="rs-browser">
      <div><span>可用逻辑线程</span><b></b></div>
      <div><span>视口尺寸</span><b></b></div>
      <div><span>设备像素比</span><b></b></div>
    </div>
    <small>Windows 桌面版支持 CPU、内存和磁盘监控</small>`,
  )
  const [threads, viewport, scale] = root.querySelectorAll('.rs-browser b')
  threads.textContent = navigator.hardwareConcurrency || '—'
  const render = () => {
    viewport.textContent = window.innerWidth + ' × ' + window.innerHeight
    scale.textContent = Number(window.devicePixelRatio.toFixed(2)) + '×'
  }
  render()
  return {
    dispose() {
      window.removeEventListener('resize', render)
    },
    setActive(active) {
      if (active) {
        render()
        window.addEventListener('resize', render)
      } else window.removeEventListener('resize', render)
    },
  }
}

export function createResources({
  node,
  icon,
  sample,
  diagnostics,
  request,
  activeCard = () => false,
}) {
  const native = typeof sample === 'function'
  node.innerHTML = `<div class="rs-panel">
    <div class="rs-head"><b>${icon('pulse', 19)}系统资源</b>
    ${native ? '<button type="button"></button>' : '<small>浏览器预览</small>'}</div>
    </div>`
  const root = node.querySelector('.rs-panel')
  const display = diagnostics
    ? monitor({
        root,
        icon,
        diagnostics,
        request,
        native,
        activeCard,
        sample,
        onMode: () => {
          if (native) sync()
        },
      })
    : null
  if (!native) {
    const panel = browserPanel(root)
    let visible = false
    const syncBrowser = () => display?.sync(visible && !document.hidden)
    document.addEventListener('visibilitychange', syncBrowser)
    return {
      setActive(on) {
        panel.setActive(on)
        visible = on
        syncBrowser()
      },
      dispose() {
        document.removeEventListener('visibilitychange', syncBrowser)
        display?.dispose()
        panel.dispose()
      },
    }
  }
  root.insertAdjacentHTML(
    'beforeend',
    `
    <div class="rs-cpu">
      <div><span>CPU</span><b>—</b></div>
      <div class="rs-chart" tabindex="0" aria-label="CPU 最近 60 秒，方向键逐点查看，Esc 返回">
        <svg viewBox="0 0 180 52" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 2H180 M0 26H180 M0 50H180" stroke="#bddcff2b" stroke-dasharray="3 3"/>
          <polygon fill="currentColor" opacity=".1"/>
          <polyline stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round"/>
          <circle cx="177" cy="26" r="2.6" fill="currentColor" visibility="hidden"/>
        </svg>
        <small></small>
      </div>
    </div>
    <div class="rs-stats"><div><small>近一分钟平均</small><b>—</b></div><div><small>峰值</small><b>—</b></div><div><small>最低</small><b>—</b></div></div>
    ${capacity('mem', '内存')}
    ${capacity('disk', '系统盘')}`,
  )

  const find = (selector) => root.querySelector(selector)
  const toggle = find('button')
  const history = []
  let ready = false,
    active = false,
    paused = false,
    covered = false,
    failed = false
  let running = false,
    pending = false,
    timer = 0,
    epoch = 0

  let inspection, lastReading
  const chart = find('.rs-chart'),
    caption = find('.rs-chart small')
  const stats = root.querySelectorAll('.rs-stats b')
  const timeline = find('.rs-chart svg')
  function capacities() {
    const data = lastReading
    drawCapacity(find('.rs-mem'), data?.memoryUsed, data?.memoryTotal)
    drawCapacity(find('.rs-disk'), data?.diskTotal - data?.diskFree, data?.diskTotal)
  }
  for (const cap of root.querySelectorAll('.rs-cap')) {
    cap.tabIndex = 0
    cap.setAttribute('role', 'button')
    cap.setAttribute('aria-pressed', 'false')
    cap.setAttribute('aria-description', '切换已用与可用容量')
    cap.onclick = () => {
      cap.setAttribute('aria-pressed', String(cap.getAttribute('aria-pressed') !== 'true'))
      capacities()
    }
    cap.onkeydown = (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        cap.click()
      }
    }
  }
  function inspect(at) {
    inspection = at
    const entry = history.find((r) => r.at === at)
    if (!entry) {
      inspection = undefined
      caption.textContent = caption.dataset.summary || '等待采样'
      chart.style.removeProperty('--position')
      chart.removeAttribute('data-inspect')
      return
    }
    const elapsed = (history.at(-1).at - at) / 1000
    caption.textContent =
      (elapsed > 0 ? Math.round(elapsed) + ' 秒前' : '最新') + ' · ' + pct(entry.cpu)
    chart.toggleAttribute('data-inspect', true)
    chart.style.setProperty('--position', (177 - (174 * elapsed) / 60) / 1.8 + '%')
  }
  timeline.onpointermove = (e) => {
    if (!history.length) return
    const rect = timeline.getBoundingClientRect()
    const time =
      history.at(-1).at - ((177 - (180 * (e.clientX - rect.left)) / rect.width) / 174) * duration
    inspect(history.reduce((a, b) => (Math.abs(a.at - time) <= Math.abs(b.at - time) ? a : b)).at)
  }
  chart.onpointerleave = chart.onblur = () => inspect()
  chart.onkeydown = (e) => {
    if (e.key === 'Escape' && inspection !== undefined) {
      e.preventDefault()
      inspect()
      return
    }
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || !history.length) return
    e.preventDefault()
    const end = history.length - 1
    const index = inspection === undefined ? end : history.findIndex((r) => r.at === inspection)
    const step = e.key === 'ArrowLeft' ? -1 : 1
    inspect(
      history[
        e.key === 'Home' ? 0 : e.key === 'End' ? end : Math.max(0, Math.min(end, index + step))
      ].at,
    )
  }

  function render(data) {
    const cpu = data?.cpu
    const valid = Number.isFinite(cpu) && cpu >= 0 && cpu <= 100
    find('.rs-cpu b').textContent = valid ? pct(cpu) : '—'
    const now = performance.now()
    if (valid) history.push({ cpu, at: now })
    else history.length = 0
    // Position readings by elapsed time. Slow replies must not skew the time axis.
    while (history.length && now - history[0].at > duration) history.shift()
    const x = (at) => (177 - ((now - at) * 174) / duration).toFixed(2)
    const points = history
      .map((sample) => x(sample.at) + ',' + (49 - sample.cpu * 0.46).toFixed(2))
      .join(' ')
    find('polyline').setAttribute('points', points)
    find('polygon').setAttribute(
      'points',
      history.length > 1 ? points + ' 177,50 ' + x(history[0].at) + ',50' : '',
    )
    const dot = find('circle')
    dot.setAttribute('visibility', valid ? 'visible' : 'hidden')
    if (valid) dot.setAttribute('cy', 49 - cpu * 0.46)
    const values = history.map((r) => r.cpu)
    const measures = [
      values.reduce((a, b) => a + b, 0) / values.length,
      Math.max(...values),
      Math.min(...values),
    ]
    stats.forEach((node, i) => {
      node.textContent = values.length ? pct(measures[i]) : '—'
    })
    chart.title = values.length
      ? '最近 60 秒 · 均值 ' + pct(measures[0]) + ' · 峰值 ' + pct(measures[1]) + ' · 方向键查看'
      : '暂无读数'
    caption.dataset.summary = failed
      ? '暂不可用 · 稍后重试'
      : valid
        ? '最近 60 秒'
        : data && data.cpu === null && ready
          ? '暂无 CPU 读数'
          : '正在采样'
    inspect(inspection)
    display?.reading(data)
    lastReading = data
    capacities()
  }

  function label() {
    toggle.title = paused ? '继续监控' : failed ? '立即重试' : '暂停监控'
    toggle.setAttribute('aria-label', toggle.title)
    toggle.innerHTML = paused
      ? '已暂停' + icon('play', 15)
      : failed
        ? '立即重试'
        : '每 2 秒' + icon('pause', 15)
  }

  async function poll() {
    if (!running || pending) return
    const started = epoch
    pending = true
    try {
      const reading = await sample()
      if (started !== epoch) return
      if (!reading || !Number.isFinite(reading.memoryTotal) || !Number.isFinite(reading.diskTotal))
        throw new Error()
      if (failed) {
        failed = false
        label()
      }
      if (display) diagnostics.measure('resources', render, [reading])
      else render(reading)
      ready = true
    } catch {
      if (started !== epoch) return
      failed = true
      label()
      render(null)
    } finally {
      pending = false
      if (running) timer = window.setTimeout(poll, started !== epoch ? 0 : failed ? 10000 : period)
    }
  }

  function sync() {
    const allowed =
      active &&
      !paused &&
      !covered &&
      !document.hidden &&
      !document.body.classList.contains('watching')
    display?.sync(allowed)
    const basic = allowed && (!display || display.basic())
    if (basic === running) return
    running = basic
    epoch++
    window.clearTimeout(timer)
    if (running) {
      history.length = 0
      failed = ready = false
      label()
      render(null)
      void poll()
    }
  }
  toggle.onclick = () => {
    if (failed && running) {
      window.clearTimeout(timer)
      void poll()
      return
    }
    paused = !paused
    label()
    sync()
  }
  find('.rs-chart small').textContent = '等待采样'
  document.addEventListener('visibilitychange', sync)
  const observer = new MutationObserver(sync)
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
  const bridge = window.chrome?.webview
  const onMotion = ({ data }) => {
    if (data?.type !== 'xiyu.motion' || typeof data.paused !== 'boolean') return
    covered = data.paused
    sync()
  }
  bridge?.addEventListener?.('message', onMotion)
  label()
  return {
    dispose() {
      display?.dispose()
      active = false
      sync()
      window.clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
      bridge?.removeEventListener?.('message', onMotion)
    },
    releaseIdle() {
      if (!active && !paused) {
        history.length = 0
        inspection = lastReading = undefined
        display?.releaseIdle?.()
      }
    },
    setActive(value) {
      active = Boolean(value)
      sync()
    },
  }
}
// Detailed views are shipped in the resources component only. An old host
// can still run the original card. Never infer memory from the package size.
const parts = {
  sessions: 'DSH 会话',
  archive: '会话归档',
  calendar: '日历',
  tasks: '待办事项',
  notes: '便签',
  countdown: '倒数日',
  focus: '专注计时',
  moyi: '墨忆日记',
  kmp: '知识卡盒',
  explain: '划词讲解',
  translation: '实时翻译',
  apps: '应用库',
  dock: 'Dock 快捷栏',
  organizer: '整理桌面',
  music: '本地音乐',
  weather: '天气',
  resources: '系统资源监控',
  wallpaper: '壁纸与海境',
  designer: '专业布局设计',
  scenes: '动态布局',
  studio: '智能联动',
  software: '软件接入',
  market: '主题市场',
  extensions: '组件扩展',
  crossScreen: '跨屏工作台',
}
const valid = (n) => Number.isFinite(n) && n >= 0
const percent = (n) => (valid(n) ? +n.toFixed(2) + '%' : '—')
function size(n, suffix = '') {
  if (!valid(n)) return '—'
  const i = Math.min(3, Math.max(0, Math.floor(Math.log2(n || 1) / 10)))
  return +(n / 1024 ** i).toFixed(i === 0 ? 0 : 1) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][i] + suffix
}
const rate = (n) => size(n, '/s')
const ms = (n) => (valid(n) ? (n === 0 ? '0' : n < 0.01 ? '<0.01' : +n.toFixed(2)) + ' ms/s' : '—')
const temp = (n) => (valid(n) ? Number(n.toFixed(1)) + ' °C' : '—')
const value = (n) => (valid(n) ? String(n) : '—')
const safe = (text) =>
  String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const clock = (at) => new Date(at).toTimeString().slice(0, 8)
const appFields = [
  ['cpu', 'CPU', percent],
  ['memory', '内存', size],
  ['read', 'I/O 读取', rate],
  ['write', 'I/O 写入', rate],
  ['gpu', 'GPU', percent],
  ['count', '进程', value],
]
const partFields = [
  ['script', '脚本耗时', ms],
  ['calls', '调用', value],
  ['cache', '解压缓存', size],
  ['speed', '正文速率', rate],
  ['bytes', '累计正文', size],
]
const surfaces = [
  ['cpu', 'CPU', percent, '#6de6c9'],
  ['ram', '内存', percent, '#a2b5ff'],
  ['diskActive', '磁盘活动', percent, '#f2b977'],
  ['download', '网络下载', rate, '#7dc9ff'],
  ['gpu', 'GPU', percent, '#c8abfe'],
  ['heat', '温度', temp, '#f9a98b'],
]
const labels = ['整机', '应用', '组件', '回放']
const displayFor = (spec, row) => spec[2](row?.[spec[0]])
const sorting = (key, dir) => (a, b) =>
  !valid(a[key])
    ? !valid(b[key])
      ? a.name.localeCompare(b.name, 'zh')
      : 1
    : !valid(b[key])
      ? -1
      : (a[key] - b[key]) * dir || a.name.localeCompare(b.name, 'zh')
const maxSamples = 90
export function partRows(installed, local, remote, previous, onScreen) {
  const rows = []
  for (const [id, meta] of Object.entries(installed)) {
    if (!Object.hasOwn(parts, id)) continue
    const views = []
    let calls = 0,
      script = 0,
      tracked = false
    for (const page of local) {
      if (page.versions?.[id] && page.versions[id] !== meta.version) continue
      const old = previous?.local.find((p) => p.key === page.key)
      const current = page.counts?.[id]
      const last = old?.counts?.[id]
      const elapsed = page.at - old?.at
      if (
        !current ||
        !old ||
        elapsed <= 0 ||
        elapsed > 15000 ||
        (old.versions?.[id] && old.versions[id] !== meta.version)
      )
        continue
      const n = current.calls - (last?.calls || 0)
      const t = ((current.ms - (last?.ms || 0)) * 1000) / elapsed
      if (!valid(t) || !valid(n)) continue
      tracked = true
      script += t
      calls += n
      views.push({ screen: page.name, ms: t, calls: n })
    }
    const traffic = remote?.traffic?.[id]
    const bytes = traffic?.sent + traffic?.received
    const prior = previous?.remote?.traffic?.[id]
    const delta = bytes - (prior?.sent + prior?.received)
    const dt = local[0].at - previous?.local[0]?.at
    rows.push({
      id,
      name: parts[id],
      version: meta.version,
      size: meta.size || null,
      script: tracked ? script : null,
      calls: tracked ? calls : null,
      state: calls > 0 ? '有活动' : onScreen(id) ? '本屏显示' : tracked ? '本次空闲' : '已安装',
      cache: remote?.cache?.[id] ?? null,
      views,
      sent: traffic?.sent,
      received: traffic?.received,
      speed: dt > 0 && dt <= 15000 && valid(delta) ? (delta * 1000) / dt : null,
      bytes: valid(bytes) ? bytes : null,
    })
  }
  return rows
}
function appRows(snapshot) {
  if (!Array.isArray(snapshot?.apps)) throw Error()
  return snapshot.apps
    .filter(
      (x) => typeof x.name === 'string' && typeof x.id === 'string' && Array.isArray(x.processes),
    )
    .map((x) => ({ ...x, count: x.processes.length }))
}
function linePath(values) {
  const peak = Math.max(1, ...values.filter(valid))
  let last = false,
    d = ''
  values.forEach((v, i) => {
    if (valid(v))
      d +=
        (last ? ' L' : ' M') +
        ((1000 * i) / Math.max(1, values.length - 1)).toFixed(2) +
        ' ' +
        (95 - (v / peak) * 84).toFixed(2)
    last = valid(v)
  })
  return d
}
function drawLine(values, color) {
  const d = linePath(values)
  return (
    '<svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 24H1000M0 59H1000M0 95H1000" vector-effect="non-scaling-stroke" stroke="#96b9dc30" stroke-dasharray="4 6" stroke-width="1"/><path d="' +
    d +
    '" vector-effect="non-scaling-stroke" stroke-width="2" stroke="' +
    color +
    '" fill="none" stroke-linejoin="round"/></svg>'
  )
}
// All user and native names are text nodes. A sample only writes changed
// values. Keyed nodes survive reordering, including the active row button.
function setText(el, value) {
  if (el.textContent !== value) el.textContent = value
}
function setAttr(el, key, value) {
  const text = String(value)
  if (el.getAttribute(key) !== text) el.setAttribute(key, text)
}
function keyed(parent, rows, key, tag, markup, update) {
  const prior = new Map()
  for (const node of parent.children) prior.set(node.dataset.id, node)
  let cursor = parent.firstElementChild
  for (const row of rows) {
    const id = String(row[key])
    let node = prior.get(id)
    if (node) prior.delete(id)
    else {
      node = document.createElement(tag)
      node.dataset.id = id
      node.innerHTML = markup
    }
    if (node !== cursor) parent.insertBefore(node, cursor)
    cursor = node.nextElementSibling
    update(node, row)
  }
  for (const stale of prior.values()) stale.remove()
}
function updateStats(el, cards) {
  if (!el.firstElementChild)
    el.innerHTML =
      '<div class="rm-stat"><small></small><strong></strong><small></small></div>'.repeat(
        cards.length,
      )
  cards.forEach((values, i) =>
    values.forEach((value, j) => setText(el.children[i].children[j], value)),
  )
}
function deskStats(snapshot) {
  const group = snapshot?.desk
  return [
    ['汐屿进程组 CPU', percent(group?.cpu), '按整机归一'],
    [
      snapshot?.memoryKind === 'workingSet' ? '工作集 · 含共享' : '专用工作集',
      size(group?.memory),
      group ? group.processes.length + ' 个进程' : '暂无宿主读数',
    ],
    ['I/O 读取', rate(group?.read), '进程组总计'],
    ['I/O 写入', rate(group?.write), '进程组总计'],
  ]
}

function monitor({ root, icon, diagnostics, request, native, activeCard, sample, onMode }) {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'rs-more'
  btn.textContent = '详情'
  btn.title = '查看整机、运行应用与组件资源占用'
  root.querySelector('.rs-head').append(btn)
  const history = [[], [], []],
    watched = [null, new Set(), new Set()]
  let tab = native ? 0 : 2,
    latest = 0,
    enabled = false,
    frozen = false,
    disposed = false,
    token = 0,
    timer,
    observer,
    controller
  let dialog,
    busy = false,
    previous,
    reading,
    system,
    failed = false,
    pageIndex = 0
  let delay = 2000,
    query = '',
    filter = false,
    selected,
    axis = 0,
    replay = 0,
    pinned = null
  let sorts = [null, ['cpu', -1], ['script', -1]]
  const compact = document.createElement('div')
  compact.className = 'rm-compact'
  compact.hidden = true
  root.append(compact)
  const $ = (sel) => dialog?.querySelector(sel)
  const run = (fn, ...args) => diagnostics.measure('resources', fn, args)
  const fields = (which) => (which === 1 ? appFields : partFields)
  const canPoll = () => !disposed && enabled && !frozen && (dialog?.open ? tab !== 3 : !!pinned)
  function stop() {
    clearTimeout(timer)
    timer = null
    token++
    controller?.abort()
    controller = null
    observer?.close()
    observer = null
    previous = undefined
  }
  function schedule() {
    stop()
    if (!disposed) onMode()
    if (!canPoll()) return
    const next = dialog?.open ? tab : pinned.tab
    if (next === 2) observer = diagnostics.observe()
    void poll()
  }
  async function poll() {
    if (busy || !canPoll()) return
    const epoch = token
    const kind = dialog?.open ? tab : pinned.tab
    busy = true
    controller = new AbortController()
    let validData = false
    try {
      const info = kind === 0 ? 'hardware' : kind === 1 ? 'apps' : 'desk'
      const [payload, remote, basic] = await Promise.all([
        native ? request('system.' + info).catch(() => null) : null,
        kind === 2 && diagnostics.traffic
          ? diagnostics
              .traffic(AbortSignal.any([controller.signal, AbortSignal.timeout(3600)]))
              .catch(() => null)
          : null,
        kind === 0 && native ? sample().catch(() => null) : null,
      ])
      if (epoch !== token || !canPoll()) return
      if (kind === 0) reading = basic
      run(receive, kind, payload, remote)
      validData = true
    } catch {
      if (epoch === token) {
        failed = true
        if (dialog?.open) render()
        else compact.textContent = '暂时无法读取 · 稍后重试'
      }
    } finally {
      busy = false
      if (canPoll())
        timer = setTimeout(
          poll,
          epoch !== token ? 0 : validData ? (dialog?.open ? delay : Math.max(delay, 2000)) : 6000,
        )
    }
  }
  function receive(kind, payload, remote) {
    const at = Date.now()
    let list = [],
      screens = 1
    if (kind === 1) list = appRows(payload)
    if (kind === 2) {
      const local = observer.read()
      screens = local.length
      list = partRows(diagnostics.status(), local, remote, previous, activeCard)
      previous = { local, remote }
    }
    if (kind === 0) {
      const heat = payload?.gpuTemperature ?? payload?.diskTemperature
      system = {
        ...payload,
        heat,
        cpu: reading?.cpu,
        ram: reading?.memoryTotal ? (100 * reading.memoryUsed) / reading.memoryTotal : null,
      }
    }
    const stamp = payload?.at || at
    const frame = {
      at: stamp,
      rows: list,
      payload,
      system: kind === 0 ? system : null,
      screens,
      cache: !!remote,
    }
    failed = false
    if (!dialog?.open && pinned && kind === 1)
      frame.rows = frame.rows.filter((row) => row.id === pinned.id)
    if (kind === 1) {
      frame.payload = {
        memoryKind: payload.memoryKind,
        unavailable: payload.unavailable,
        truncated: payload.truncated,
      }
    }
    if (kind === 0 || stamp !== history[kind].at(-1)?.at || kind === 2) {
      // Store bounded snapshots. Detailed process trees are kept only for the
      // newest reading. Never serialize names or activity to storage.
      const prior = history[kind].at(-1)
      if (prior && kind === 2) {
        // The replay uses only the ranking values. Release child processes
        // and per-window measurements immediately after the latest frame.
        prior.payload = null
        prior.rows = prior.rows.map(({ id, name, script, calls, cache, speed, bytes }) => ({
          id,
          name,
          script,
          calls,
          cache,
          speed,
          bytes,
        }))
      }
      if (prior && kind === 1) {
        const { memoryKind } = prior.payload
        prior.payload = { memoryKind }
        if (prior.rows.length > 20) {
          prior.rows = prior.rows.sort(sorting('cpu', -1)).slice(0, 20)
          prior.capped = true
        }
        prior.rows = prior.rows.map(({ id, name, cpu, memory, read, write, gpu, count }) => ({
          id,
          name,
          cpu,
          memory,
          read,
          write,
          gpu,
          count,
        }))
      }
      history[kind].push(frame)
      if (history[kind].length > maxSamples) history[kind].shift()
    } else history[kind][history[kind].length - 1] = frame
    latest = kind
    if (dialog?.open) render()
    renderPin()
  }
  function renderPin() {
    const active = pinned && history[pinned.tab].at(-1)
    compact.hidden = !pinned
    root.classList.toggle('rs-following', !!pinned)
    if (!pinned) {
      if (compact.firstChild) compact.replaceChildren()
      return
    }
    if (!compact.firstElementChild)
      compact.innerHTML = '<div><b></b><button data-release>恢复整机</button></div>'
    setText(compact.querySelector('div > b'), pinned.name)
    const hit = active?.rows.find((r) => r.id === pinned.id)
    if (!hit) {
      if (!compact.querySelector(':scope > small')) {
        compact.querySelector('section')?.remove()
        compact.insertAdjacentHTML('beforeend', '<small>当前未运行或暂时不可见</small>')
      }
      return
    }
    const use =
      pinned.tab === 1
        ? ['CPU', '内存', 'I/O 读取', 'I/O 写入']
        : ['脚本耗时', '解压缓存', '正文速率', '累计正文']
    let section = compact.querySelector('section')
    if (!section) {
      compact.querySelector(':scope > small')?.remove()
      section = document.createElement('section')
      section.innerHTML = '<span><small></small><b></b></span>'.repeat(use.length)
      compact.append(section)
    }
    use.forEach((name, i) => {
      const field = fields(pinned.tab).find((f) => f[1] === name)
      const cell = section.children[i]
      setText(cell.firstElementChild, name)
      setText(cell.lastElementChild, displayFor(field, hit))
    })
  }
  compact.onclick = (e) => {
    if (!e.target.closest('[data-release]')) return
    history[pinned.tab].length = 0
    pinned = null
    renderPin()
    schedule()
  }
  function show() {
    if (disposed || dialog?.open) return
    dialog = document.createElement('dialog')
    dialog.id = 'resource-monitor'
    dialog.setAttribute('aria-labelledby', 'rm-title')
    dialog.innerHTML =
      '<div class="rm-top"><div><b id="rm-title">' +
      icon('activity', 22) +
      '系统资源监控</b><small>本机只读 · 本次工作台</small></div><nav>' +
      labels
        .map(
          (s, i) =>
            '<button data-tab="' +
            i +
            '" ' +
            (!native && i < 2 ? 'disabled title="需要 Windows 桌面版"' : '') +
            '>' +
            s +
            '</button>',
        )
        .join('') +
      '</nav><div class="rm-controls"><select aria-label="采样间隔"><option value="1000">1 秒</option><option value="2000">2 秒</option><option value="4000">4 秒</option></select><button data-freeze></button><button data-exit title="关闭" aria-label="关闭资源监控">' +
      icon('x', 18) +
      '</button></div></div><div class="rm-content"></div><div class="rm-foot"><span role="status"></span><button data-clear>清除本次记录</button></div>'
    document.body.append(dialog)
    dialog.onkeydown = (e) => {
      e.stopPropagation()
    }
    dialog.onclick = (e) => {
      e.stopPropagation()
      click(e)
    }
    for (const name of ['change', 'input', 'submit', 'keyup'])
      dialog.addEventListener(name, (e) => e.stopPropagation())
    dialog.oncancel = (e) => {
      e.preventDefault()
      close()
    }
    dialog.onclose = () => {
      if (dialog && !dialog.open) close()
    }
    const select = $('select')
    select.value = String(delay)
    select.onchange = () => {
      delay = Number(select.value)
      schedule()
    }
    dialog.showModal()
    activate(pinned?.tab ?? tab)
  }
  function close() {
    if (!dialog) return
    const old = dialog
    dialog = null
    old.close()
    old.remove()
    frozen = false
    if (!pinned || pinned.tab !== 1) history[1].length = 0
    else
      for (const frame of history[1]) {
        frame.rows = frame.rows.filter((row) => row.id === pinned.id)
        const { memoryKind, unavailable, truncated } = frame.payload
        frame.payload = { memoryKind, unavailable, truncated }
      }
    if (!pinned || pinned.tab !== 2) history[2].length = 0
    history[0].length = 0
    if (!pinned) latest = 0
    if (tab === 3) tab = native ? 0 : 2
    schedule()
  }
  function activate(next) {
    tab = next
    pageIndex = 0
    filter = false
    query = ''
    selected = pinned?.tab === next ? pinned.id : undefined
    failed = false
    frozen = false
    for (const el of dialog.querySelectorAll('[data-tab]'))
      el.setAttribute('aria-pressed', String(+el.dataset.tab === tab))
    const box = $('.rm-content')
    if (tab === 1 || tab === 2) {
      box.innerHTML =
        '<div class="rm-stats"></div><div class="rm-split"><section class="rm-main"><div class="rm-tools"><b></b><button data-watchlist>仅关注</button><input type="search" autocomplete="off" maxlength="72" placeholder="搜索名称" aria-label="搜索名称"></div><div class="rm-tbl"><table><thead></thead><tbody></tbody></table></div><div class="rm-pages" hidden><button data-page="-1">上一页</button><span></span><button data-page="1">下一页</button></div></section><aside></aside></div>'
      $('.rm-tools input').oninput = (e) => {
        pageIndex = 0
        query = e.target.value.trim().toLowerCase()
        $('.rm-tbl').scrollTop = 0
        render()
      }
    } else box.innerHTML = ''
    if (tab === 3) {
      replay = history[latest].length - 1
    }
    render()
    schedule()
  }

  function overview(frame) {
    const values = frame?.system || {}
    const details = [
      '整机使用率',
      size(reading?.memoryUsed) + ' / ' + size(reading?.memoryTotal),
      '写入 ' + rate(values.diskWrite),
      '上传 ' + rate(values.upload),
      '专用显存 ' + size(values.gpuMemory),
      valid(values.gpuTemperature)
        ? '显卡核心'
        : valid(values.diskTemperature)
          ? '系统盘'
          : '无可用读数',
    ]
    const caption = [
      '整机 CPU 忙碌时间，逻辑处理器合计归一为 100%。',
      '可用物理内存 ' + size(reading?.memoryTotal - reading?.memoryUsed),
      '物理盘读取 ' +
        rate(values.diskRead) +
        '　·　写入 ' +
        rate(values.diskWrite) +
        '　·　系统盘剩余 ' +
        size(reading?.diskFree),
      '物理网卡下载 ' +
        rate(values.download) +
        '　·　上传 ' +
        rate(values.upload) +
        '。进程 I/O 同时包含文件和设备访问，不等同于网速。',
      '各显卡最忙引擎　·　合计专用显存 ' +
        size(values.gpuMemory) +
        '　·　共享显存 ' +
        size(values.gpuShared),
      'GPU ' +
        temp(values.gpuTemperature) +
        '　·　系统盘 ' +
        temp(values.diskTemperature) +
        '　·　CPU 封装暂无可靠读数。',
    ]
    if (!$('.rm-grid')) {
      $('.rm-content').innerHTML =
        '<div class="rm-grid">' +
        surfaces
          .map(
            (f, i) =>
              '<button style="--ink:' +
              f[3] +
              '" data-axis="' +
              i +
              '"><span><i></i>' +
              f[1] +
              '</span><div><b></b>' +
              drawLine([], f[3]) +
              '</div><small></small></button>',
          )
          .join('') +
        '</div><section class="rm-graph"><header><b></b><small></small></header>' +
        drawLine([], surfaces[axis][3]) +
        '<small></small><p></p></section>'
    }
    const chosen = surfaces[axis]
    const grid = $('.rm-grid')
    let trace
    surfaces.forEach((spec, i) => {
      const button = grid.children[i]
      const line = history[0].map((entry) => entry.system[spec[0]])
      if (axis === i) trace = line
      setAttr(button, 'aria-pressed', axis === i)
      setText(button.querySelector('b'), displayFor(spec, values))
      setText(button.querySelector('small'), details[i])
      setAttr(button.querySelector('path:last-child'), 'd', linePath(line))
    })
    const ok = trace.filter(valid)
    const avg = ok.reduce((s, v) => s + v, 0) / ok.length
    setText($('.rm-graph header b'), chosen[1] + '趋势')
    setText(
      $('.rm-graph header small'),
      '均值 ' + chosen[2](avg) + '　·　峰值 ' + chosen[2](Math.max(...ok)),
    )
    const path = $('.rm-graph path:last-child')
    setAttr(path, 'd', linePath(trace))
    setAttr(path, 'stroke', chosen[3])
    setText(
      $('.rm-graph > small'),
      trace.length > 1 ? clock(history[0][0].at) + '　—　' + clock(frame.at) : '等待连续读数',
    )
    setText($('.rm-graph p'), caption[axis])
  }
  function detail(row, frame) {
    const aside = $('.rm-split aside')
    if (!row) {
      if (aside.childElementCount !== 2)
        aside.innerHTML = '<h3>选择一项查看明细</h3><p>可按名称搜索，或切换到关注列表。</p>'
      return
    }
    const isApp = tab === 1
    const following = pinned?.id === row.id && pinned.tab === tab
    const key = sorts[tab][0]
    const spec = fields(tab).find((f) => f[0] === key)
    const series = history[tab].slice(-40).map((f) => f.rows.find((r) => r.id === row.id)?.[key])
    if (!aside.querySelector('.rm-actions')) {
      aside.innerHTML =
        '<h3></h3><small></small><div class="rm-actions"><button data-star></button><button data-pin></button></div>' +
        '<div class="rm-trace"><small></small></div><h4></h4>' +
        (isApp
          ? '<div class="rm-processes"></div><p></p>'
          : '<div class="rm-data"></div>' +
            '<p>脚本耗时为每秒已登记回调的执行时间，扣除嵌套调用。解压缓存只计本机服务已解压的脚本与样式。共享渲染、堆内存等保留在进程组总量中。</p>' +
            '<p>外网仅计成功的天气、主题社区、讲解和翻译请求正文。按本次服务运行及连续安装期间累计，排除回环、缓存命中和外部应用。</p>')
    }
    setText(aside.firstElementChild, row.name)
    setText(
      aside.children[1],
      isApp
        ? row.count + ' 个进程' + (row.partial ? ' · 部分读数' : '')
        : row.state + ' · ' + row.version,
    )
    const star = $('[data-star]'),
      pin = $('[data-pin]')
    const watchedNow = watched[tab].has(row.id)
    setAttr(star, 'aria-pressed', watchedNow)
    setText(star, watchedNow ? '已关注' : '＋ 关注')
    setAttr(pin, 'aria-pressed', following)
    setText(pin, following ? '恢复整机卡片' : '卡片跟踪')
    const trace = $('.rm-trace')
    setText(trace.firstElementChild, spec[1] + '　' + displayFor(spec, row))
    const ready = series.filter(valid).length >= 2
    const prev = trace.children[1]
    if (prev?.matches('svg') !== ready) {
      prev?.remove()
      trace.insertAdjacentHTML(
        'beforeend',
        ready ? drawLine(series, '#78ddcb') : '<small class="rm-warming">等待连续有效读数</small>',
      )
    } else if (ready) setAttr(prev.lastElementChild, 'd', linePath(series))
    if (isApp) {
      setText(aside.querySelector('h4'), '进程明细')
      keyed(
        $('.rm-processes'),
        row.processes.slice().sort(sorting('cpu', -1)),
        'pid',
        'div',
        '<strong></strong><small></small><small></small>',
        (node, p) => {
          setText(node.children[0], p.name)
          setText(
            node.children[1],
            'PID ' + p.pid + '　·　CPU ' + percent(p.cpu) + '　·　' + size(p.memory),
          )
          setText(
            node.children[2],
            '读 ' + rate(p.read) + '　写 ' + rate(p.write) + '　GPU ' + percent(p.gpu),
          )
        },
      )
      setText(
        aside.lastElementChild,
        '通用 I/O 包含文件、网络及设备操作，无法单独推算应用网速。' +
          (row.partial ? ' 部分子进程尚无完整样本。' : ''),
      )
      return
    }
    setText(aside.querySelector('h4'), '同步脚本 · ' + frame.screens + ' 个窗口')
    const lines = row.views.map((v) => [v.screen, ms(v.ms)])
    if (!lines.length) lines.push(['本轮还未观测到已登记的调用。', ''])
    lines.push(
      ['解压缓存', size(row.cache)],
      ['安装文件', size(row.size)],
      ['外网发送', size(row.sent)],
      ['外网接收', size(row.received)],
    )
    const list = $('.rm-data')
    if (list.childElementCount !== lines.length)
      list.innerHTML = '<div class="rm-line"><span></span><b></b></div>'.repeat(lines.length)
    lines.forEach(([k, v], i) => {
      setText(list.children[i].firstElementChild, k)
      setText(list.children[i].lastElementChild, v)
    })
  }
  function refreshList(frame) {
    const isApp = tab === 1
    const rows = frame?.rows || []
    const [key, dir] = sorts[tab]
    const matches = rows
      .filter(
        (row) =>
          (!filter || watched[tab].has(row.id)) &&
          (!query ||
            row.name.toLowerCase().includes(query) ||
            row.processes?.some(
              (p) => p.name?.toLowerCase().includes(query) || String(p.pid).includes(query),
            )),
      )
      .sort(sorting(key, dir))
    const limit = 28
    const pages = Math.max(1, Math.ceil(matches.length / limit))
    pageIndex = Math.max(0, Math.min(pages - 1, pageIndex))
    const shown = matches.slice(pageIndex * limit, (pageIndex + 1) * limit)
    $('.rm-pages').hidden = pages < 2
    setText($('.rm-pages span'), pageIndex + 1 + ' / ' + pages)
    $('[data-page="-1"]').disabled = pageIndex === 0
    $('[data-page="1"]').disabled = pageIndex === pages - 1
    const focused = matches.find((row) => row.id === selected) || shown[0]
    selected = focused?.id
    setText(
      $('.rm-tools b'),
      (isApp ? '应用' : '已安装') + ' ' + matches.length + ' / ' + rows.length,
    )
    setAttr($('[data-watchlist]'), 'aria-pressed', filter)
    const payload = frame?.payload
    updateStats(
      $('.rm-stats'),
      isApp
        ? [
            [
              '运行应用',
              rows.length + ' 个',
              rows.reduce((a, r) => a + r.count, 0) + ' 个可见进程',
            ],
            ['最高 CPU', percent(Math.max(-1, ...rows.map((r) => r.cpu ?? -1))), '按整机归一'],
            [
              '最高内存',
              size(Math.max(...rows.map((r) => r.memory ?? -1))),
              payload?.memoryKind === 'workingSet' ? '工作集 · 含共享' : '专用工作集',
            ],
            [
              '关注中',
              watched[tab].size + ' 个',
              payload?.unavailable ? '跳过 ' + payload.unavailable + ' 个受限进程' : '当前登录会话',
            ],
          ]
        : deskStats(payload),
    )
    const specs = fields(tab)
    const header = $('thead')
    if (!header.firstElementChild)
      header.innerHTML =
        '<tr><th>' +
        (isApp ? '应用' : '组件') +
        '</th>' +
        specs.map(([field]) => '<th><button data-by="' + field + '"></button></th>').join('') +
        '</tr>'
    specs.forEach(([k, n], i) => {
      const button = header.rows[0].cells[i + 1].firstElementChild
      setAttr(button, 'aria-pressed', key === k)
      setText(button, n + (key === k ? (dir < 0 ? ' ↓' : ' ↑') : ''))
    })
    const body = $('tbody')
    const focus = body.contains(document.activeElement) ? document.activeElement : null
    if (shown.length) {
      keyed(
        body,
        shown,
        'id',
        'tr',
        '<td><button></button><small></small></td>' + '<td></td>'.repeat(specs.length),
        (tr, row) => {
          tr.classList.toggle('chosen', selected === row.id)
          const name = tr.cells[0].firstElementChild
          setAttr(name, 'data-row', row.id)
          setAttr(name, 'title', row.name)
          setText(name, (watched[tab].has(row.id) ? '★ ' : '') + row.name)
          setText(
            tr.cells[0].lastElementChild,
            isApp ? row.count + ' 个进程' + (row.partial ? ' · 部分' : '') : row.state,
          )
          specs.forEach((f, i) => {
            const td = tr.cells[i + 1]
            td.classList.toggle('hot', key === f[0])
            setText(td, displayFor(f, row))
          })
        },
      )
      if (focus?.isConnected && document.activeElement !== focus)
        focus.focus({ preventScroll: true })
    } else {
      if (!body.querySelector('.rm-empty'))
        body.innerHTML = '<tr><td colspan="' + (specs.length + 1) + '" class="rm-empty"></td></tr>'
      setText(
        body.firstElementChild.firstElementChild,
        failed
          ? '应用采样不可用，请检查 Windows 宿主版本。'
          : !frame
            ? '正在读取…'
            : filter
              ? '暂无符合条件的关注项'
              : '未找到匹配项',
      )
    }
    detail(focused, frame)
  }
  function playhead() {
    const list = history[latest]
    const frame = list[replay]
    if (!frame) return
    const spec =
      latest === 0 ? surfaces[axis] : fields(latest).find((f) => f[0] === sorts[latest][0])
    const values = (f) =>
      latest === 0 ? f.system[spec[0]] : Math.max(-1, ...f.rows.map((row) => row[spec[0]] ?? -1))
    $('.rm-record').innerHTML =
      '<header><b>' +
      labels[latest] +
      ' · ' +
      spec[1] +
      (latest ? '最高值' : '') +
      '</b><span>' +
      clock(frame.at) +
      '</span></header>' +
      drawLine(list.map(values), '#71e6cd') +
      '<div class="rm-times"><small>' +
      clock(list[0].at) +
      '</small><small>' +
      clock(list.at(-1).at) +
      '</small></div>'
    $('.rm-past').innerHTML =
      '<b>' +
      clock(frame.at) +
      '　' +
      (latest ? '用量排行' : '硬件读数') +
      '</b>' +
      (latest === 0
        ? surfaces
            .map(
              (f) =>
                '<div class="rm-line"><span>' +
                f[1] +
                '</span><b>' +
                displayFor(f, frame.system) +
                '</b></div>',
            )
            .join('')
        : frame.rows
            .slice()
            .sort(sorting(spec[0], -1))
            .slice(0, 10)
            .map(
              (row) =>
                '<div class="rm-line"><span>' +
                safe(row.name) +
                '</span><b>' +
                displayFor(spec, row) +
                '</b></div>',
            )
            .join('')) +
      (frame.capped ? '<small>此历史样本只保留当时 CPU 最高的 20 个应用。</small>' : '')
  }
  function render() {
    if (!dialog?.open) return
    const frame = history[tab]?.at(-1)
    $('[data-freeze]').disabled = tab === 3
    setText($('[data-freeze]'), tab === 3 ? '回放中' : frozen ? '继续' : '暂停')
    $('select').disabled = tab === 3
    const msg =
      tab === 3
        ? '拖动时间轴查看历史读数 · 仅保存在本窗口内存'
        : frozen
          ? '采样已暂停'
          : !enabled
            ? '当前窗口已暂停采样'
            : failed
              ? '采样暂不可用，正在重试 · 请检查宿主版本'
              : !frame
                ? '正在等待第一份样本…'
                : clock(frame.at) +
                  '　' +
                  (tab === 1
                    ? (frame.payload.truncated ? '已达到进程上限 · ' : '') +
                      'I/O 为全部读写　·　— 表示暂无读数'
                    : tab === 2
                      ? frame.cache
                        ? '脚本按窗口统计，缓存与网络全局只计一次'
                        : '仅显示可用读数 · 缓存及流量需新版服务'
                      : '— 表示正在采样或硬件暂不支持')
    setText($('.rm-foot span'), msg)
    if (tab === 0) {
      overview(frame)
    } else if (tab < 3) refreshList(frame)
    else {
      const list = history[latest]
      $('.rm-content').innerHTML =
        '<div class="rm-choices">' +
        labels
          .slice(0, 3)
          .map(
            (name, index) =>
              '<button data-source="' +
              index +
              '" aria-pressed="' +
              (index === latest) +
              '" ' +
              (history[index].length ? '' : 'disabled') +
              '>' +
              name +
              ' · ' +
              history[index].length +
              '</button>',
          )
          .join('') +
        '</div>' +
        (list.length
          ? '<section class="rm-graph"><div class="rm-record"></div><input aria-label="历史读数" type="range" min="0" max="' +
            (list.length - 1) +
            '" value="' +
            replay +
            '"></section><section class="rm-past"></section>'
          : '<p>先打开一个监控页面，采样后即可回放。每页最多保留 90 份快照。</p>')
      if (list.length) {
        $('input[type=range]').oninput = (e) => {
          replay = e.target.valueAsNumber
          playhead()
        }
        playhead()
      }
    }
  }
  function click(e) {
    const target = e.target.closest('button,tr[data-id]')
    if (!target || target.disabled) return
    const a = target.dataset
    if (a.exit !== undefined) return close()
    if (a.tab !== undefined) return activate(+a.tab)
    if (a.freeze !== undefined) {
      frozen = !frozen
      schedule()
      render()
      return
    }
    if (a.clear !== undefined) {
      for (const list of history) list.length = 0
      replay = 0
      watched[1].clear()
      watched[2].clear()
      pinned = null
      filter = false
      query = ''
      selected = null
      if ($('.rm-tools input')) $('.rm-tools input').value = ''
      renderPin()
      schedule()
      render()
      return
    }
    if (a.axis !== undefined) axis = +a.axis
    if (a.source !== undefined) {
      latest = +a.source
      replay = history[latest].length - 1
    }
    if (a.page !== undefined) {
      pageIndex += Number(a.page)
      selected = null
      $('.rm-tbl').scrollTop = 0
    }
    if (a.by || a.watchlist !== undefined) {
      pageIndex = 0
      $('.rm-tbl').scrollTop = 0
    }
    if (a.by) sorts[tab] = [a.by, sorts[tab][0] === a.by ? -sorts[tab][1] : -1]
    if (a.watchlist !== undefined) filter = !filter
    if (a.star !== undefined) {
      const set = watched[tab]
      if (set.has(selected)) set.delete(selected)
      else set.add(selected)
    }
    if (a.row || a.id) {
      selected = a.row || a.id
      $('.rm-split aside').scrollTop = 0
    }
    if (a.pin !== undefined) {
      const row = history[tab].at(-1)?.rows.find((row) => row.id === selected)
      if (!row) return
      pinned =
        pinned?.id === row.id && pinned.tab === tab ? null : { tab, id: row.id, name: row.name }
      renderPin()
      return close()
    }
    render()
  }
  btn.onclick = show
  return {
    basic: () => !dialog?.open && !pinned,
    releaseIdle() {
      if (dialog?.open || pinned) return
      reading = system = previous = undefined
      for (const list of history) list.length = 0
    },
    reading(data) {
      reading = data
    },
    sync(on) {
      if (on === enabled) return
      enabled = on
      schedule()
      if (dialog?.open) render()
    },
    dispose() {
      disposed = true
      stop()
      close()
      compact.onclick = btn.onclick = null
      for (const list of history) list.length = 0
    },
  }
}
