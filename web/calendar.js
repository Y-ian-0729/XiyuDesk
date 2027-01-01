import * as activity from './modules.js'
activity.registerCalls?.('calendar')
// Local civil dates use noon, not midnight UTC, so a user in any time zone
// sees the date they picked even across daylight saving transitions.
const pad = (n) => String(n).padStart(2, '0')
const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
const atNoon = (day) => new Date(day + 'T12:00:00')
const first = '1900-01-01',
  last = '2099-12-31'
const validDay = (day) =>
  typeof day === 'string' &&
  day.length === 10 &&
  day >= first &&
  day <= last &&
  iso(atNoon(day)) === day
const today = () => iso(new Date())
const pretty = (day) => Number(day.slice(5, 7)) + '月' + Number(day.slice(8)) + '日'
const short = (day) => Number(day.slice(5, 7)) + '/' + Number(day.slice(8))
const heading = (day) => day.slice(0, 4) + '年' + pretty(day)

export function createCalendar({
  calendar,
  icon,
  writeDiary,
  publish = () => {},
  hasTasks = false,
  readTasks,
}) {
  let calendarOn = false,
    tasksOn = false,
    now = today(),
    selected = now,
    month = selected.slice(0, 7)
  let items = [],
    planner,
    timer
  const cal = (sel) => calendar.querySelector(sel)
  calendar.innerHTML =
    '<div class="plan-cal">' +
    '<div class="plan-head">' +
    icon('calendar', 20) +
    '<strong aria-live="polite"></strong>' +
    '<button type="button" data-plan-month="-1" aria-label="上个月">' +
    icon('next', 16) +
    '</button>' +
    '<button type="button" data-plan-month="0">今天</button>' +
    '<button type="button" data-plan-month="1" aria-label="下个月">' +
    icon('next', 16) +
    '</button></div>' +
    '<div class="plan-week" aria-hidden="true">' +
    [...'一二三四五六日'].map((d) => '<span>' + d + '</span>').join('') +
    '</div>' +
    '<div class="plan-dates" role="group" aria-label="选择日期"></div>' +
    '<div class="plan-bottom"><span></span>' +
    (writeDiary
      ? '<button type="button" class="plan-diary" title="为选中日期写日记">写日记</button>'
      : '') +
    '<button type="button" class="plan-new">' +
    icon('plus', 15) +
    ' 添加待办</button></div></div>'

  const calendarGrid = cal('.plan-dates')
  if (writeDiary) cal('.plan-diary').onclick = () => writeDiary('', selected)
  if (!hasTasks) cal('.plan-new').remove()
  function showCalendar(...args) {
    return activity.measuring
      ? activity.measure('calendar', showCalendarNow, args)
      : showCalendarNow(...args)
  }
  function showCalendarNow() {
    if (!calendarOn) return
    const start = atNoon(month + '-01')
    const year = start.getFullYear(),
      m = start.getMonth()
    cal('.plan-head strong').textContent = year + ' 年 ' + (m + 1) + ' 月'
    cal('[data-plan-month="-1"]').disabled = month === first.slice(0, 7)
    cal('[data-plan-month="1"]').disabled = month === last.slice(0, 7)
    const offset = (start.getDay() + 6) % 7
    const totals = new Map()
    for (const t of items) {
      const status = totals.get(t.date) ?? { done: 0, pending: 0, high: 0 }
      if (t.done) status.done++
      else {
        status.pending++
        if (t.priority === 'high') status.high++
      }
      totals.set(t.date, status)
    }
    const focusOn = selected.startsWith(month) ? selected : month + '-01'
    const activeDate = calendarGrid.contains(document.activeElement)
    const fields = []
    for (let i = 0; i < 42; i++) {
      const d = new Date(year, m, i - offset + 1, 12)
      const key = iso(d)
      if (key < first || key > last) {
        fields.push('<span></span>')
        continue
      }
      const status = totals.get(key)
      const label =
        heading(key) +
        (key === now ? '，今天' : '') +
        (status?.pending ? '，' + status.pending + ' 项未完成' : '') +
        (status?.high ? '，其中 ' + status.high + ' 项高优先级' : '') +
        (status?.done ? '，已完成 ' + status.done + ' 项' : '')
      fields.push(
        '<button type="button" data-plan-day="' +
          key +
          '" aria-label="' +
          label +
          '" title="' +
          label +
          '" tabindex="' +
          (key === focusOn ? 0 : -1) +
          '" aria-pressed="' +
          (key === selected) +
          '"' +
          (key === now ? ' aria-current="date"' : '') +
          (d.getMonth() !== m ? ' data-outside' : '') +
          (status?.pending ? ' data-pending' : status?.done ? ' data-complete' : '') +
          (status?.high ? ' data-urgent' : '') +
          '>' +
          d.getDate() +
          '</button>',
      )
    }
    calendarGrid.innerHTML = fields.join('')
    if (activeDate) cal('[tabindex="0"]').focus({ preventScroll: true })
    const status = totals.get(selected)
    const summary = cal('.plan-bottom span')
    summary.textContent =
      (selected === now ? '今天' : short(selected)) +
      ' · ' +
      (!status
        ? '暂无待办'
        : status.done
          ? '已完成 ' + status.done + ' / ' + (status.done + status.pending)
          : status.pending + ' 项待办')
    summary.title = heading(selected) + (status?.high ? ' · ' + status.high + ' 项高优先级' : '')
    if (hasTasks) cal('.plan-new').hidden = !tasksOn
    else
      summary.textContent =
        heading(selected) + ' · 星期' + '日一二三四五六'[atNoon(selected).getDay()]
  }

  function chooseDay(day) {
    if (!validDay(day)) return
    selected = day
    month = day.slice(0, 7)
    if (planner) planner.chooseDay(day)
    else showCalendar()
  }
  function flip(delta, select = false) {
    const start = atNoon(month + '-01')
    start.setMonth(start.getMonth() + delta)
    if (!validDay(iso(start))) return
    month = iso(start).slice(0, 7)
    if (select) {
      const lastDay = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate()
      chooseDay(month + '-' + pad(Math.min(lastDay, Number(selected.slice(-2)))))
    } else showCalendar()
  }

  calendar.addEventListener('click', (e) => {
    const target = e.target.closest('button')
    if (!target || target.disabled) return
    if (target.dataset.planDay) {
      chooseDay(target.dataset.planDay)
      publish('calendar.select', { date: selected, title: selected })
    }
    if (target.hasAttribute('data-plan-month')) {
      const delta = Number(target.dataset.planMonth)
      if (delta) flip(delta)
      else {
        chooseDay(today())
        publish('calendar.select', { date: selected, title: selected })
      }
    }
    if (target.classList.contains('plan-new')) {
      chooseDay(selected)
      planner?.focus()
    }
  })
  calendarGrid.addEventListener('keydown', (e) => {
    const key = e.target.dataset.planDay
    if (!key || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
    if (step) {
      const d = atNoon(key)
      d.setDate(d.getDate() + step)
      chooseDay(iso(d))
    } else if (e.key === 'PageUp' || e.key === 'PageDown') flip(e.key === 'PageUp' ? -1 : 1, true)
    else return
    e.preventDefault()
  })

  function schedule() {
    clearTimeout(timer)
    if (!calendarOn || document.hidden || document.body.classList.contains('watching')) return
    if (now !== today()) {
      if (!planner && selected === now) {
        if (month === now.slice(0, 7)) month = today().slice(0, 7)
        selected = today()
      }
      now = today()
      showCalendar()
    }
    timer = setTimeout(schedule, Math.max(1000, new Date().setHours(24, 0, 0, 0) - Date.now() + 20))
  }
  document.addEventListener('visibilitychange', schedule)
  const observer = new MutationObserver(schedule)
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
  // Until the task editor is opened, the calendar only reads marker data.
  function replace(rows) {
    if (planner) return
    items = Array.isArray(rows) ? rows.filter((t) => t && validDay(t.date)).slice(0, 60) : []
    showCalendar()
  }
  return {
    dispose() {
      calendarOn = false
      clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener('visibilitychange', schedule)
    },
    replace,
    connect(controller) {
      planner = controller
      return selected
    },
    update(rows, day, showTasks) {
      items = rows
      if (day !== selected) month = day.slice(0, 7)
      selected = day
      tasksOn = showTasks
      showCalendar()
    },
    setActive(on) {
      if (on === calendarOn) return
      calendarOn = on
      schedule()
      if (!on) calendarGrid.replaceChildren()
      else if (!planner && readTasks) replace(readTasks())
      else showCalendar()
    },
  }
}
