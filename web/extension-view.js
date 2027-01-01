import * as activity from './modules.js'
activity.registerCalls?.('extensions')
import { validateExtension } from './extensions.js'

const pad = (value) => String(value).padStart(2, '0')
const glyphs = { 'world-clock': 'world', timer: 'clock', checklist: 'list' }

function worldClock({ root, actions, config, refresh }) {
  let short = false
  const format = document.createElement('button')
  format.type = 'button'
  format.className = 'xw-toggle'
  format.onclick = () => {
    short = !short
    refresh()
  }
  actions.append(format)
  const list = document.createElement('div')
  list.className = 'xw-cities'
  root.append(list)
  let zones
  const prepare = () =>
    config.zones.map(({ label, timeZone }) => {
      const row = document.createElement('div')
      row.className = 'xw-city'
      row.title = timeZone
      row.innerHTML =
        '<i aria-hidden="true"></i><div><strong></strong><small></small></div><time></time>'
      row.querySelector('strong').textContent = label
      list.append(row)
      return {
        row,
        day: row.querySelector('small'),
        time: row.querySelector('time'),
        clock: new Intl.DateTimeFormat('en-US', {
          timeZone,
          hourCycle: 'h23',
          hour: '2-digit',
          minute: '2-digit',
        }),
        date: new Intl.DateTimeFormat('zh-CN', {
          timeZone,
          month: 'numeric',
          day: 'numeric',
          weekday: 'short',
        }),
      }
    })
  const tick = (now) => {
    zones ??= prepare()
    format.textContent = short ? '12H' : '24H'
    format.setAttribute('aria-label', short ? '切换到 24 小时制' : '切换到 12 小时制')
    for (const { row, day, time, clock, date } of zones) {
      const hm = clock.format(now),
        hour = Number(hm.slice(0, 2))
      row.toggleAttribute('data-night', hour < 6 || hour >= 18)
      const parts = Object.fromEntries(date.formatToParts(now).map((p) => [p.type, p.value]))
      day.textContent = parts.month + '月' + parts.day + '日 · ' + parts.weekday
      time.dateTime = hm
      time.textContent = short
        ? (hour < 12 ? '上午 ' : '下午 ') + (hour % 12 || 12) + hm.slice(2)
        : hm
    }
    return 60000 - (now % 60000) + 20
  }
  tick.preview = () => {
    if (!zones) tick(Date.now())
  }
  tick.releaseIdle = () => {
    zones = null
    list.replaceChildren()
  }
  return tick
}

function timer({ root, actions, config, icon, notify, refresh }) {
  let rest = false,
    until = 0,
    remaining = config.minutes * 60000
  const duration = () => 60000 * (rest ? config.breakMinutes : config.minutes)
  actions.innerHTML =
    '<button type="button" class="xw-icon" aria-label="重置计时">' + icon('reset', 17) + '</button>'
  const body = document.createElement('div')
  body.className = 'xw-timer'
  body.innerHTML =
    '<div class="xw-face">' +
    '<svg viewBox="0 0 100 100" fill="none" aria-hidden="true">' +
    '<circle cx="50" cy="50" r="46" stroke="currentColor" stroke-opacity=".14" stroke-width="5"/>' +
    '<circle cx="50" cy="50" r="46" stroke="currentColor" stroke-width="5" pathLength="100" stroke-linecap="round" transform="rotate(-90 50 50)"/>' +
    '</svg><b role="timer"></b><small></small></div>' +
    '<div class="xw-controls"><button type="button" class="xw-start"></button><button type="button" class="xw-phase"></button></div>'
  root.append(body)
  const ring = body.querySelector('circle:last-child'),
    value = body.querySelector('b'),
    caption = body.querySelector('small')
  const start = body.querySelector('.xw-start'),
    phase = body.querySelector('.xw-phase')
  phase.hidden = !config.breakMinutes
  function reset() {
    until = 0
    remaining = duration()
    refresh()
  }
  actions.querySelector('button').onclick = reset
  phase.onclick = () => {
    rest = !rest
    reset()
  }
  start.onclick = () => {
    if (until) {
      remaining = Math.max(0, until - Date.now())
      until = 0
    } else {
      if (!remaining) remaining = duration()
      until = Date.now() + remaining
    }
    refresh()
  }
  let previous
  return (now, announce) => {
    if (until) {
      remaining = Math.max(0, Math.min(duration(), until - now))
      if (!remaining) {
        until = 0
        if (announce) notify(rest ? '休息时间结束' : '这一轮专注已完成')
      }
    }
    const seconds = Math.ceil(remaining / 1000)
    value.textContent = pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60)
    ring.setAttribute('stroke-dasharray', String((100 * remaining) / duration()) + ' 100')
    const label = until
      ? '暂停'
      : !remaining
        ? '再来一轮'
        : remaining === duration()
          ? '开始'
          : '继续'
    if (previous !== label) {
      previous = label
      start.innerHTML = icon(until ? 'pause' : 'play', 16) + label
    }
    phase.disabled = !!until
    phase.textContent = rest ? '切回专注' : '切换休息'
    caption.textContent =
      (!remaining ? '已结束' : rest ? '休息' : '专注') + ' · ' + duration() / 60000 + ' 分钟'
    return until ? ((remaining - 1) % 1000) + 1 : 0
  }
}

function checklist({ root, actions, config, icon }) {
  const checked = new Set()
  actions.innerHTML =
    '<span role="status"></span><button type="button" class="xw-icon" aria-label="重置清单">' +
    icon('reset', 17) +
    '</button>'
  const status = actions.querySelector('span'),
    reset = actions.querySelector('button')
  const bar = document.createElement('div'),
    list = document.createElement('div')
  bar.className = 'xw-meter'
  list.className = 'xw-items'
  root.append(bar, list)
  const rows = config.items.map((label, index) => {
    const dot = document.createElement('i')
    bar.append(dot)
    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.innerHTML = '<i>' + icon('check', 14, 2.4) + '</i><span></span>'
    toggle.querySelector('span').textContent = label
    list.append(toggle)
    toggle.onclick = () => {
      if (checked.has(index)) checked.delete(index)
      else checked.add(index)
      paint()
    }
    return { toggle, dot }
  })
  function paint() {
    status.textContent = checked.size + ' / ' + rows.length
    reset.disabled = !checked.size
    rows.forEach(({ toggle, dot }, i) => {
      toggle.setAttribute('aria-pressed', String(checked.has(i)))
      dot.toggleAttribute('data-fill', i < checked.size)
    })
  }
  reset.onclick = () => {
    checked.clear()
    paint()
  }
  paint()
}

// Only fixed local views are instantiated. Manifest text is always assigned
// through textContent, never interpreted as templates, selectors or handlers.
export function createExtensionView({ node, manifest, icon, notify }) {
  const data = validateExtension(manifest)
  if (!data) throw new TypeError('组件格式无效')
  const root = document.createElement('div')
  root.className = 'xw-root'
  root.innerHTML =
    '<div class="xw-head">' +
    icon(glyphs[data.type], 20) +
    '<strong></strong><div class="xw-actions"></div></div>'
  const title = root.querySelector('strong'),
    actions = root.querySelector('.xw-actions')
  title.textContent = data.name
  title.title = data.name
  root.inert = true
  node.replaceChildren(root)
  let active = false,
    disposed = false,
    running = false,
    timeout
  const factory = { 'world-clock': worldClock, timer, checklist }[data.type]
  const tick = factory({ root, actions, config: data.config, icon, notify, refresh })
  function refresh(...args) {
    return activity.measuring
      ? activity.measure('extensions', refreshNow, args)
      : refreshNow(...args)
  }
  function refreshNow(announce = false) {
    clearTimeout(timeout)
    if (!tick || disposed) return
    const delay = tick(Date.now(), announce && running)
    if (running && delay) timeout = setTimeout(() => refresh(true), delay)
  }
  function sync() {
    const show =
      active &&
      !document.hidden &&
      !document.body.classList.contains('watching') &&
      !document.body.classList.contains('arranging')
    if (show === running) return
    running = show
    root.inert = !running
    if (running) refresh()
    else clearTimeout(timeout)
  }
  const observer = new MutationObserver(sync)
  function stop() {
    observer.disconnect()
    document.removeEventListener('visibilitychange', sync)
    clearTimeout(timeout)
  }
  refresh()
  return {
    setActive(value, preview = false) {
      if (disposed) return
      if (preview && !active) tick?.preview?.()
      if (active === value) return
      active = value
      if (active) {
        observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
        document.addEventListener('visibilitychange', sync)
      } else stop()
      sync()
    },
    releaseIdle() {
      if (!active) tick?.releaseIdle?.()
    },
    destroy() {
      disposed = true
      stop()
      root.remove()
    },
  }
}
