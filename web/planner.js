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
const limit = 60
const heading = (day) => day.slice(0, 4) + '年' + pretty(day)
const cleanText = (text) =>
  typeof text === 'string' && text.length <= 100 && !!text.trim() && !/[\u0000-\u001f]/.test(text)
function restore(raw) {
  if (!Array.isArray(raw?.items) || raw.version !== 1) return []
  return raw.items
    .slice(0, limit)
    .filter(
      (task) => validDay(task?.date) && cleanText(task.title) && typeof task.done === 'boolean',
    )
    .map(({ id, date, title, done, priority }) => ({
      ...(typeof id === 'string' ? { id } : {}),
      date,
      title: title.trim(),
      done,
      ...(['high', 'medium', 'low'].includes(priority) ? { priority } : {}),
    }))
}

export function createPlanner({ calendar, tasks, icon, notify, store, writeDiary, importTasks }) {
  let items = restore(store.get('tasks'))
  let now = today()
  let selected = now
  let month = selected.slice(0, 7)
  let filter = 'open'
  let calendarOn = false,
    tasksOn = false
  let timer
  let edit = null
  let draft
  const undo = []
  const cal = (sel) => calendar.querySelector(sel)
  const todo = (sel) => tasks.querySelector(sel)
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
  tasks.innerHTML =
    '<div class="plan-tasks">' +
    '<div class="plan-head">' +
    icon('list', 20) +
    '<strong>待办事项</strong><span class="plan-count"></span>' +
    (importTasks
      ? '<button class="plan-import" title="导入墨忆待办" aria-label="导入墨忆待办">' +
        icon('importLog', 17) +
        '</button>'
      : '') +
    (writeDiary
      ? '<button class="plan-recap" title="为选中日期写复盘" aria-label="写待办复盘">' +
        icon('pen', 16) +
        '复盘</button>'
      : '') +
    '<button type="button" class="plan-undo" title="撤销上次操作" aria-label="撤销上次操作">' +
    icon('reset', 15) +
    '撤销</button></div>' +
    '<div class="plan-tabs" role="group" aria-label="待办筛选">' +
    '<button type="button" data-plan-tab="day"></button><button type="button" data-plan-tab="open">未完成</button><button type="button" data-plan-tab="all">全部</button></div>' +
    '<div class="plan-items" role="list" aria-label="待办清单"></div>' +
    '<form class="plan-form"><label class="plan-date">' +
    icon('calendar', 15) +
    '<span></span><input type="date" min="' +
    first +
    '" max="' +
    last +
    '" aria-label="待办日期" required></label>' +
    '<input type="text" class="plan-input" placeholder="添加待办…" aria-label="待办内容" maxlength="100" autocomplete="off">' +
    '<button type="button" class="plan-cancel" aria-label="取消编辑" title="取消编辑 (Esc)" hidden>' +
    icon('x', 16) +
    '</button>' +
    '<button type="submit" class="plan-save"></button></form></div>'

  const calendarGrid = cal('.plan-dates')
  const list = todo('.plan-items')
  const input = todo('.plan-input')
  const date = todo('[type=date]')
  const cancel = todo('.plan-cancel')
  const save = todo('.plan-save')
  const undoButton = todo('.plan-undo')

  function setDate(day) {
    date.value = day
    todo('.plan-date span').textContent = day === now ? '今天' : short(day)
    todo('.plan-date').title = heading(day) + ' · 更改日期'
  }

  function editor(task) {
    if (task) {
      if (edit === task) {
        input.focus()
        return
      }
      if (edit) {
        notify('请先保存或取消正在编辑的待办。')
        input.focus()
        return
      }
      draft = input.value ? { text: input.value, day: date.value } : null
    }
    edit = task
    input.value = task ? task.title : (draft?.text ?? '')
    input.placeholder = task ? '编辑待办…' : '添加待办…'
    setDate(task?.date ?? draft?.day ?? selected)
    if (!task) draft = null
    cancel.hidden = !task
    save.innerHTML = icon(task ? 'check' : 'plus', 18, 2.3)
    save.title = task ? '保存修改' : '添加待办'
    save.setAttribute('aria-label', save.title)
    undoButton.disabled = !!edit || !undo.length
    if (task) {
      input.focus()
      input.select()
    }
  }
  editor(null)

  function showCalendar() {
    if (!calendarOn) return
    const start = atNoon(month + '-01')
    const year = start.getFullYear(),
      m = start.getMonth()
    cal('.plan-head strong').textContent = year + ' 年 ' + (m + 1) + ' 月'
    cal('[data-plan-month="-1"]').disabled = month === first.slice(0, 7)
    cal('[data-plan-month="1"]').disabled = month === last.slice(0, 7)
    const offset = (start.getDay() + 6) % 7
    const pending = new Map()
    for (const t of items) if (!t.done) pending.set(t.date, (pending.get(t.date) ?? 0) + 1)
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
      const count = pending.get(key)
      const label =
        heading(key) + (key === now ? '，今天' : '') + (count ? '，' + count + ' 项未完成' : '')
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
          (count ? ' data-pending' : '') +
          '>' +
          d.getDate() +
          '</button>',
      )
    }
    calendarGrid.innerHTML = fields.join('')
    if (activeDate) cal('[tabindex="0"]').focus({ preventScroll: true })
    const count = pending.get(selected) ?? 0
    cal('.plan-bottom span').textContent =
      (selected === now ? '今天' : pretty(selected)) +
      ' · ' +
      (count ? count + ' 项未完成' : '暂无待办')
    cal('.plan-new').hidden = !tasksOn
  }

  function filtered() {
    return items
      .filter((t) => filter === 'all' || (filter === 'day' ? t.date === selected : !t.done))
      .sort((a, b) => Number(a.done) - Number(b.done) || a.date.localeCompare(b.date))
  }
  function showTasks() {
    if (!tasksOn) return
    const isDay = filter === 'day'
    const visible = filtered()
    todo('[data-plan-tab="day"]').textContent = selected === now ? '今天' : pretty(selected)
    for (const button of tasks.querySelectorAll('[data-plan-tab]'))
      button.setAttribute('aria-pressed', String(button.dataset.planTab === filter))
    todo('.plan-count').textContent = visible.length + ' 项'
    if (importTasks) todo('.plan-import').disabled = !!edit
    if (writeDiary) todo('.plan-recap').title = heading(selected) + ' · 写待办复盘'
    undoButton.disabled = !undo.length || !!edit
    list.replaceChildren()
    if (!visible.length) {
      const empty = document.createElement('div')
      empty.className = 'plan-blank'
      empty.innerHTML =
        '<i>' +
        icon('check', 21, 2.2) +
        '</i><span>' +
        (isDay ? '当天暂无待办' : items.length ? '待办已全部完成' : '还没有待办事项') +
        '</span>'
      list.append(empty)
    }
    for (const task of visible) {
      const row = document.createElement('div')
      row.className = 'plan-row'
      row.setAttribute('role', 'listitem')
      row.classList.toggle('plan-done', task.done)
      if (task.priority) row.dataset.priority = task.priority
      row.classList.toggle('plan-late', task.date < now && !task.done)
      row.innerHTML =
        '<button type="button" class="plan-check" role="checkbox" aria-checked="' +
        task.done +
        '">' +
        (task.done ? icon('check', 13, 2.5) : '') +
        '</button>' +
        '<button type="button" class="plan-edit"><span></span><small></small></button>' +
        '<button type="button" class="plan-remove" title="删除待办">' +
        icon('x', 16) +
        '</button>'
      const check = row.querySelector('.plan-check'),
        modify = row.querySelector('.plan-edit'),
        remove = row.querySelector('.plan-remove')
      check.setAttribute('aria-label', (task.done ? '标为未完成 ' : '标为完成 ') + task.title)
      modify.title =
        '编辑 · ' +
        heading(task.date) +
        ' · ' +
        task.title +
        (task.priority
          ? ' · ' + { high: '高', medium: '中', low: '低' }[task.priority] + '优先级'
          : '')
      modify.setAttribute('aria-label', '编辑 ' + task.title)
      modify.firstElementChild.textContent = task.title
      modify.lastElementChild.textContent = isDay
        ? ''
        : task.date === now
          ? '今天'
          : task.date.slice(0, 4) === now.slice(0, 4)
            ? short(task.date)
            : task.date
      remove.setAttribute('aria-label', '删除 ' + task.title)
      check.disabled = remove.disabled = !!edit
      check.onclick = () =>
        commit(items.map((t) => (t === task ? { ...task, done: !task.done } : t)))
      modify.onclick = () => {
        editor(task)
        showTasks()
      }
      remove.onclick = () => commit(items.filter((t) => t !== task))
      list.append(row)
    }
  }
  function render() {
    showCalendar()
    showTasks()
  }
  function commit(next, action = 'change') {
    if (store.set('tasks', { version: 1, items: next }) === false) return false
    if (action === 'undo') undo.pop()
    else {
      undo.push(items)
      if (undo.length > 24) undo.shift()
    }
    items = next
    if (action !== 'form') render()
    return true
  }
  function chooseDay(day) {
    if (!validDay(day)) return
    selected = day
    month = day.slice(0, 7)
    filter = 'day'
    if (!edit) setDate(day)
    render()
    list.scrollTop = 0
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
    if (target.dataset.planDay) chooseDay(target.dataset.planDay)
    if (target.hasAttribute('data-plan-month')) {
      const delta = Number(target.dataset.planMonth)
      if (delta) flip(delta)
      else chooseDay(today())
    }
    if (target.classList.contains('plan-new')) {
      chooseDay(selected)
      input.focus()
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
  for (const button of tasks.querySelectorAll('[data-plan-tab]'))
    button.onclick = () => {
      filter = button.dataset.planTab
      showTasks()
      list.scrollTop = 0
    }
  date.onchange = () => {
    if (!validDay(date.value)) {
      setDate(edit?.date ?? selected)
      return
    }
    if (edit) setDate(date.value)
    else chooseDay(date.value)
  }
  if (writeDiary) {
    cal('.plan-diary').onclick = () => writeDiary('', selected)
    todo('.plan-recap').onclick = () => {
      const day = items.filter((t) => t.date === selected)
      const done = day.filter((t) => t.done).length
      const lines = day.map((t) => (t.done ? '✓ ' : '○ ') + t.title)
      writeDiary(
        [
          heading(selected) + ' · 复盘',
          day.length ? '已完成 ' + done + ' / ' + day.length + ' 项' : '当天没有安排待办',
          ...lines,
          '',
          '今天的收获',
          '',
          '下一步',
          '',
        ].join('\n'),
        selected,
      )
    }
  }
  if (importTasks)
    todo('.plan-import').onclick = () => {
      if (items.length >= limit) return notify('已达 60 项，请先移除不再需要的待办。')
      const before = items
      importTasks(items, limit - items.length, (added) => {
        if (items !== before || edit || !added.length || items.length + added.length > limit)
          return false
        if (!commit([...added, ...items])) return false
        filter = 'all'
        showTasks()
        notify('已添加 ' + added.length + ' 项墨忆待办，可撤销。')
        return true
      })
    }
  undoButton.onclick = () => {
    if (undo.length && !edit) commit(undo.at(-1), 'undo')
  }
  cancel.onclick = () => {
    editor(null)
    showTasks()
    input.focus()
  }
  tasks.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape' && (edit || e.target === input || e.target === date)) {
      e.stopPropagation()
      e.preventDefault()
      if (edit) cancel.click()
      else e.target.blur()
    }
  })
  todo('.plan-form').onsubmit = (e) => {
    e.preventDefault()
    const title = input.value.trim()
    if (!cleanText(title)) {
      notify('请填写 1 到 100 个字的待办。')
      input.focus()
      return
    }
    if (!validDay(date.value)) {
      notify('请选择待办日期。')
      return
    }
    if (!edit && items.length >= limit) {
      notify('已达 60 项，请先移除不再需要的待办。')
      return
    }
    const next = {
      ...(edit ?? (crypto.randomUUID ? { id: crypto.randomUUID(), priority: 'medium' } : {})),
      title,
      date: date.value,
      done: edit?.done ?? false,
    }
    const updated = edit ? items.map((t) => (t === edit ? next : t)) : [next, ...items]
    if (!commit(updated, 'form')) return
    if (next.date !== selected) {
      selected = next.date
      filter = 'day'
    }
    month = selected.slice(0, 7)
    editor(null)
    render()
    input.focus()
    const index = filtered().indexOf(next)
    if (index >= 0) list.children[index]?.scrollIntoView({ block: 'nearest' })
  }
  function schedule() {
    clearTimeout(timer)
    if (
      (!calendarOn && !tasksOn) ||
      document.hidden ||
      document.body.classList.contains('watching')
    )
      return
    if (now !== today()) {
      const previous = now
      now = today()
      if (selected === previous && !edit && !input.value) {
        if (month === previous.slice(0, 7)) month = now.slice(0, 7)
        selected = now
        setDate(now)
      } else setDate(date.value)
      render()
    }
    timer = setTimeout(schedule, Math.max(1000, new Date().setHours(24, 0, 0, 0) - Date.now() + 20))
  }
  document.addEventListener('visibilitychange', schedule)
  new MutationObserver(schedule).observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
  return {
    ready: () => !edit && !document.querySelector('.task-import[open]'),
    replace(list) {
      items = list
      undo.length = 0
      render()
    },
    setActive(showCalendarCard, showTaskCard) {
      if (calendarOn === showCalendarCard && tasksOn === showTaskCard) return
      calendarOn = showCalendarCard
      tasksOn = showTaskCard
      schedule()
      render()
    },
  }
}
