// Persist one deadline instead of writing a decrementing counter. A completed
// phase always waits for the user, including after a long sleep or a restart.
const minute = 60_000
const phases = { focus: '专注', rest: '休息' }
const localDay = (time) => {
  const date = new Date(time)
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate()
}
const valid = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max

function restore(value, now) {
  const day = localDay(now)
  const count = value?.day === day && valid(value.count, 9999) ? value.count : 0
  const phase = value?.phase === 'rest' ? 'rest' : 'focus'
  const idle = { phase, duration: 0, remaining: 0, until: 0, count, day }
  if (value?.phase !== phase) return idle
  const { duration, remaining, until } = value
  if (!valid(duration, minute * (phase === 'rest' ? 30 : 120)) || !duration) return idle
  if (!valid(remaining, duration) || !valid(until, now + duration) || !!remaining === !!until)
    return idle
  return { phase, duration, remaining, until, count, day }
}

function clock(ms) {
  const sec = Math.ceil(ms / 1000)
  return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0')
}

export function createFocus({ icon, notify, save, initial }) {
  let state = restore(initial, Date.now())
  let lengths = { focus: 25 * minute, rest: 5 * minute }
  let timer, panel, toggleButton, resetButton, time, count
  const doc = globalThis.document
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refresh) : null

  function label() {
    return (state.until ? '暂停' : state.remaining ? '继续' : '开始') + phases[state.phase]
  }

  function clearPhase(phase) {
    state = { ...state, phase, duration: 0, until: 0, remaining: 0 }
  }

  function settle(now) {
    const day = localDay(now)
    if (state.day !== day) {
      state.day = day
      state.count = 0
    }
    if (!state.until || now < state.until) return false
    // Credit the day the deadline fell on, not the day the app was reopened.
    const today = localDay(state.until) === day
    const focused = state.phase === 'focus'
    if (today && focused) state.count = Math.min(9999, state.count + 1)
    clearPhase(focused && today ? 'rest' : 'focus')
    save({ ...state })
    if (today) notify(focused ? '本轮专注已完成，可以开始休息。' : '休息结束，可以开始下一轮专注。')
    return true
  }

  function paint(left, total) {
    const text = label()
    if (toggleButton.title !== text) {
      toggleButton.title = text
      toggleButton.setAttribute('aria-label', text)
      toggleButton.innerHTML = icon(state.until ? 'pause' : 'play', 20, 2.6)
      resetButton.disabled = !state.duration
      panel.dataset.mode = state.phase
      for (const button of panel.querySelectorAll('[data-phase]')) {
        const selected = button.dataset.phase === state.phase
        button.setAttribute('aria-pressed', String(selected))
        button.disabled = !selected && !!state.duration
        button.title = button.disabled ? '重置计时后切换' : '切换到' + button.textContent
      }
    }
    const display = clock(left)
    if (time.textContent !== display) time.textContent = display
    const today = '今日 ' + state.count + ' 轮'
    if (count.textContent !== today) count.textContent = today
    panel.style.setProperty('--elapsed', String(1 - left / total))
  }

  function refresh() {
    clearTimeout(timer)
    if (doc?.hidden || doc?.body.classList.contains('watching')) return
    const now = Date.now()
    settle(now)
    const total = state.duration || lengths[state.phase]
    const left = state.until ? Math.min(total, state.until - now) : state.remaining || total
    const visible = panel?.isConnected && panel.getClientRects().length > 0
    if (visible) paint(left, total)
    if (state.until) {
      // A disabled widget still finishes on time without a per-second repaint.
      timer = setTimeout(refresh, visible ? left % 1000 || 1000 : state.until - now)
    } else if (state.count && visible) {
      timer = setTimeout(refresh, new Date(now).setHours(24, 0, 0, 0) - now)
    }
  }

  function change(action) {
    const now = Date.now()
    if (!settle(now)) {
      if (action === 'toggle') {
        if (state.until) {
          state.remaining = Math.min(state.duration, state.until - now)
          state.until = 0
        } else {
          state.duration ||= lengths[state.phase]
          state.until = now + (state.remaining || state.duration)
          state.remaining = 0
        }
      } else if (action === 'reset') {
        if (!state.duration) return
        clearPhase(state.phase)
      } else {
        if (state.duration || state.phase === action) return
        clearPhase(action)
      }
      save({ ...state })
    }
    refresh()
  }
  const toggle = () => change('toggle')
  const reset = () => change('reset')

  function mount() {
    observer?.disconnect()
    const host = doc.getElementById('focus-widget')
    if (host) {
      host.innerHTML = `<section class="focus-panel" aria-label="专注计时">
        <div class="focus-modes" role="group" aria-label="计时阶段">
          <button type="button" data-phase="focus">专注</button>
          <button type="button" data-phase="rest">休息</button>
          <span class="focus-count"></span>
        </div>
        <span class="focus-time number" role="timer"></span>
        <button type="button" data-focus="reset" title="重置计时" aria-label="重置计时">${icon('reset', 20)}</button>
        <button type="button" data-focus="toggle"></button>
      </section>`
      panel = host.firstElementChild
      time = panel.querySelector('.focus-time')
      count = panel.querySelector('.focus-count')
      toggleButton = panel.querySelector('[data-focus="toggle"]')
      resetButton = panel.querySelector('[data-focus="reset"]')
      toggleButton.onclick = toggle
      resetButton.onclick = reset
      for (const button of panel.querySelectorAll('[data-phase]'))
        button.onclick = () => change(button.dataset.phase)
      observer?.observe(host)
    }
    refresh()
  }

  function configure(minutes, rest) {
    lengths = {
      focus: (valid(minutes, 120) && minutes ? minutes : 25) * minute,
      rest: (valid(rest, 30) && rest ? rest : 5) * minute,
    }
    refresh()
  }

  doc?.addEventListener('visibilitychange', refresh)
  // Full wallpaper mode hides the notification region alongside the timer.
  if (doc)
    new MutationObserver(refresh).observe(doc.body, {
      attributes: true,
      attributeFilter: ['class'],
    })
  return { mount, toggle, reset, configure, label }
}
