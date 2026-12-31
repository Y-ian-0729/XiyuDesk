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
  el.querySelector('small').textContent = valid ? gib(used) + ' / ' + gib(total) + ' GiB' : '—'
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
    setActive(active) {
      if (active) {
        render()
        window.addEventListener('resize', render)
      } else window.removeEventListener('resize', render)
    },
  }
}

export function createResources({ node, icon, sample }) {
  const native = typeof sample === 'function'
  node.innerHTML = `<div class="rs-panel">
    <div class="rs-head"><b>${icon('pulse', 19)}系统资源</b>
    ${native ? '<button type="button"></button>' : '<small>浏览器预览</small>'}</div>
    </div>`
  const root = node.querySelector('.rs-panel')
  if (!native) return browserPanel(root)
  root.insertAdjacentHTML(
    'beforeend',
    `
    <div class="rs-cpu">
      <div><span>CPU</span><b>—</b></div>
      <div class="rs-chart">
        <svg viewBox="0 0 180 52" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 2H180 M0 26H180 M0 50H180" stroke="#bddcff2b" stroke-dasharray="3 3"/>
          <polygon fill="currentColor" opacity=".1"/>
          <polyline stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round"/>
          <circle cx="177" cy="26" r="2.6" fill="currentColor" visibility="hidden"/>
        </svg>
        <small></small>
      </div>
    </div>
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
    find('.rs-chart small').textContent = failed
      ? '暂不可用 · 稍后重试'
      : valid
        ? '最近 60 秒'
        : data && data.cpu === null && ready
          ? '暂无 CPU 读数'
          : '正在采样'
    drawCapacity(find('.rs-mem'), data?.memoryUsed, data?.memoryTotal)
    drawCapacity(find('.rs-disk'), data?.diskTotal - data?.diskFree, data?.diskTotal)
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
      render(reading)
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
    if (allowed === running) return
    running = allowed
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
    if (failed) {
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
  new MutationObserver(sync).observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
  window.chrome?.webview?.addEventListener?.('message', ({ data }) => {
    if (data?.type !== 'xiyu.motion' || typeof data.paused !== 'boolean') return
    covered = data.paused
    sync()
  })
  label()
  return {
    setActive(value) {
      active = Boolean(value)
      sync()
    },
  }
}
