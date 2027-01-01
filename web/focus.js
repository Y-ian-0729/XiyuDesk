import * as activity from './modules.js'
activity.registerCalls?.('focus')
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

export function createFocus({ icon, notify, save, initial, emit = () => {} }) {
  let state = restore(initial, Date.now())
  let lengths = { focus: 25 * minute, rest: 5 * minute }
  let timer, panel, toggleButton, resetButton, time, count, editor
  let disposed = false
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
    editor?.close()
    clearPhase(focused && today ? 'rest' : 'focus')
    save({ ...state })
    if (today && focused) emit('focus.end', { title: '本轮专注' })
    if (today) notify(focused ? '本轮专注已完成，可以开始休息。' : '休息结束，可以开始下一轮专注。')
    return true
  }

  function paint(...args) {
    return activity.measuring ? activity.measure('focus', paintNow, args) : paintNow(...args)
  }
  function paintNow(left, total) {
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
    const action = state.duration ? '调整本轮时长' : '设置本轮时长'
    const hint = state.until ? '预计 ' + endAt(state.until) + ' 结束 · ' + action : action
    if (time.parentElement.title !== hint) {
      time.parentElement.title = hint
      time.parentElement.setAttribute('aria-label', phases[state.phase] + ' · ' + hint)
    }
    if (editor?.open) editor.updatePreview()
    const today = '今日 ' + state.count + ' 轮'
    if (count.textContent !== today) count.textContent = today
    panel.style.setProperty('--elapsed', String(1 - left / total))
  }

  function refresh() {
    if (disposed) return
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
    } else if (editor?.open && !state.duration && visible) {
      // Keep the estimated finish time current when a new round is left open.
      timer = setTimeout(refresh, minute - (now % minute))
    } else if (state.count && visible) {
      timer = setTimeout(refresh, new Date(now).setHours(24, 0, 0, 0) - now)
    }
  }

  function change(action) {
    if (disposed) return
    const now = Date.now()
    if (!settle(now)) {
      if (action === 'toggle') {
        if (state.until) {
          state.remaining = Math.min(state.duration, state.until - now)
          state.until = 0
        } else {
          if (!state.remaining && state.phase === 'focus')
            emit('focus.start', { title: '专注开始' })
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

  function endAt(deadline) {
    const target = new Date(deadline)
    const digits = (n) => String(n).padStart(2, '0')
    return (
      (localDay(deadline) !== localDay(Date.now()) ? '明天 ' : '') +
      digits(target.getHours()) +
      ':' +
      digits(target.getMinutes())
    )
  }

  // Only change this round. The persisted duration and deadline are sufficient
  // to restore the adjustment without changing the user's default interval.
  function editRound() {
    if (disposed) return
    if (editor?.open) return
    if (settle(Date.now())) return refresh()
    const running = !!state.until
    const active = !!state.duration
    const focus = state.phase === 'focus'
    const maximum = focus ? 120 : 30
    const presets = focus ? [15, 25, 45, 60] : [3, 5, 10, 15]
    const duration = active ? state.duration : lengths[state.phase]
    const phase = phases[state.phase]
    const dialog = doc.createElement('dialog')
    dialog.className = 'focus-editor'
    dialog.setAttribute('aria-labelledby', 'focus-title')
    dialog.style.setProperty('--tone', getComputedStyle(panel).getPropertyValue('--timer-color'))
    dialog.innerHTML =
      '<div class="focus-heading"><h2 id="focus-title">本轮' +
      phase +
      '</h2>' +
      '<button type="button" data-dismiss aria-label="关闭">' +
      icon('x', 20) +
      '</button></div>' +
      '<form><div class="focus-set"><button type="button" data-delta="-5" aria-label="减少 5 分钟">−5</button>' +
      '<label><input type="number" required min="1" max="' +
      maximum +
      '" step="1" aria-label="本轮总时长（分钟）" aria-describedby="focus-preview">分钟</label>' +
      '<button type="button" data-delta="5" aria-label="增加 5 分钟">+5</button></div>' +
      '<div class="focus-presets" role="group" aria-label="常用时长">' +
      presets
        .map((n) => '<button type="button" data-duration="' + n + '">' + n + ' 分</button>')
        .join('') +
      '</div><p class="focus-preview" id="focus-preview"></p>' +
      '<small>只调整这一次，下一轮仍为 ' +
      lengths[state.phase] / minute +
      ' 分钟。</small>' +
      '<div class="focus-actions">' +
      (active ? '<button type="button" data-stop>重置本轮</button>' : '') +
      '<button class="focus-apply" type="submit">' +
      (active ? '应用时长' : '开始' + phase) +
      '</button></div></form>'
    const input = dialog.querySelector('input')
    input.value = String(Math.ceil(duration / minute))
    const preview = dialog.querySelector('.focus-preview')
    const changeButtons = dialog.querySelectorAll('[data-delta]')
    const submit = dialog.querySelector('[type=submit]')
    const presetButtons = dialog.querySelectorAll('[data-duration]')
    const elapsed = (now) =>
      !active ? 0 : duration - (running ? Math.min(duration, state.until - now) : state.remaining)
    function updatePreview() {
      const now = Date.now()
      const shortest = Math.floor(elapsed(now) / minute) + 1
      const chosen = input.valueAsNumber
      const valid = Number.isInteger(chosen) && chosen >= shortest && chosen <= maximum
      const left = chosen * minute - elapsed(now)
      const estimate = endAt(now + left)
      const text = !valid
        ? '请输入 ' + shortest + ' 至 ' + maximum + ' 之间的整数分钟。'
        : active && !running
          ? '保持暂停 · 剩余 ' + clock(left)
          : (active ? '剩余 ' + clock(left) + ' · ' : '') + '预计 ' + estimate + ' 结束'
      if (preview.textContent !== text) preview.textContent = text
      input.setAttribute('aria-invalid', String(!valid))
      submit.disabled = !valid
      for (const btn of presetButtons) {
        btn.disabled = Number(btn.dataset.duration) < shortest
        btn.setAttribute('aria-pressed', String(+btn.dataset.duration === chosen))
      }
      changeButtons[0].disabled = chosen <= shortest
      changeButtons[1].disabled = chosen >= maximum
    }
    dialog.updatePreview = updatePreview
    input.oninput = updatePreview
    for (const btn of [...changeButtons, ...presetButtons])
      btn.onclick = () => {
        const next = btn.dataset.duration
          ? +btn.dataset.duration
          : (input.valueAsNumber || duration / minute) + Number(btn.dataset.delta)
        const minimum = Math.floor(elapsed(Date.now()) / minute) + 1
        input.value = String(Math.max(minimum, Math.min(maximum, Math.round(next))))
        updatePreview()
      }
    dialog.querySelector('form').onsubmit = (event) => {
      event.preventDefault()
      const now = Date.now()
      if (settle(now)) return refresh()
      const chosen = input.valueAsNumber
      const left = chosen * minute - elapsed(now)
      if (!Number.isInteger(chosen) || chosen < 1 || chosen > maximum || left <= 0)
        return updatePreview()
      if (!active && state.phase === 'focus') emit('focus.start', { title: '专注开始' })
      const paused = active && !running
      state.duration = chosen * minute
      state.until = paused ? 0 : now + left
      state.remaining = paused ? left : 0
      save({ ...state })
      dialog.close()
      refresh()
    }
    dialog.querySelector('[data-dismiss]').onclick = () => dialog.close()
    if (active)
      dialog.querySelector('[data-stop]').onclick = () => {
        dialog.close()
        reset()
      }
    dialog.onkeydown = (event) => event.stopPropagation()
    dialog.onclose = () => {
      if (editor === dialog) {
        editor = null
        refresh()
      }
      dialog.remove()
    }
    editor = dialog
    doc.body.append(dialog)
    dialog.showModal()
    refresh()
    input.focus()
    input.select()
  }

  function mount() {
    if (disposed) return
    observer?.disconnect()
    const host = doc.getElementById('focus-widget')
    if (host) {
      host.hidden = false
      host.innerHTML = `<section class="focus-panel" aria-label="专注计时">
        <div class="focus-modes" role="group" aria-label="计时阶段">
          <button type="button" data-phase="focus">专注</button>
          <button type="button" data-phase="rest">休息</button>
          <span class="focus-count"></span>
        </div>
        <button type="button" class="focus-clock" aria-haspopup="dialog"><span class="focus-time number" role="timer"></span>${icon('down', 14)}</button>
        <button type="button" data-focus="reset" title="重置计时" aria-label="重置计时">${icon('reset', 20)}</button>
        <button type="button" data-focus="toggle"></button>
      </section>`
      panel = host.firstElementChild
      time = panel.querySelector('.focus-time')
      time.parentElement.onclick = editRound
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
  const visibility = doc ? new MutationObserver(refresh) : null
  visibility?.observe(doc.body, { attributes: true, attributeFilter: ['class'] })
  function dispose() {
    if (disposed) return
    disposed = true
    clearTimeout(timer)
    observer?.disconnect()
    visibility?.disconnect()
    doc?.removeEventListener('visibilitychange', refresh)
    if (editor) {
      editor.onclose = null
      editor.close()
      editor.remove()
      editor = null
    }
    panel?.remove()
    panel = time = count = toggleButton = resetButton = null
  }
  return { mount, toggle, reset, configure, label, editRound, dispose }
}
