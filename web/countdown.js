import * as activity from './modules.js'
activity.registerCalls?.('countdown')
function localDay(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return (
    String(date.getFullYear()).padStart(4, '0') +
    '-' +
    pad(date.getMonth() + 1) +
    '-' +
    pad(date.getDate())
  )
}

const dateValue = (day) => Date.parse(day + 'T00:00:00Z')
const validDate = (day) =>
  typeof day === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(day) &&
  Number.isFinite(dateValue(day)) &&
  new Date(dateValue(day)).toISOString().startsWith(day)
const days = (end, start = localDay()) => (dateValue(end) - dateValue(start)) / 86400000
const readable = (delta) => (delta === 0 ? '就是今天' : delta > 0 ? '还剩' : '已经过去')
export function createCountdown(node, icon, store, notify) {
  const saved = store.get('countdown')
  const valid = (g) =>
    validDate(g?.date) &&
    typeof g.title === 'string' &&
    g.title.trim().length > 0 &&
    g.title.length <= 32
  const readGoals = (data) =>
    [data, ...(Array.isArray(data?.others) ? data.others : [])]
      .filter(valid)
      .map(({ title, date, since }) => ({ title, date, ...(validDate(since) ? { since } : {}) }))
  let goals = readGoals(saved)
  let mode = goals.length ? 'show' : 'add',
    timer,
    active = false
  const maxGoals = 8
  node.innerHTML = `<div class="goal-pad">
    <div class="utility-top"><b>${icon('clock', 19)}倒数日</b>
    <button type="button" class="goal-index" aria-label="选择倒数日"></button>
    <button type="button" class="goal-add" aria-label="新增倒数日" title="新增倒数日">${icon('plus', 17)}</button>
    <button type="button" class="goal-clear" hidden>清除</button>
    <button type="button" class="goal-edit" aria-label="编辑倒数日"></button></div>
    <form><input type="text" maxlength="32" required placeholder="输入目标名称" aria-label="目标名称">
     <div><input type="date" required min="0001-01-01" max="9999-12-31" aria-label="目标日期"><button type="submit">保存</button></div>
     <div class="goal-quick">${[7, 30, 100].map((offset) => '<button type="button" data-offset="' + offset + '">' + offset + ' 天后</button>').join('')}</div>
    </form>
    <div class="goal-info"><strong></strong><div><span></span> 天</div><time></time><progress aria-label="目标进度" max="100" hidden></progress></div>
    <div class="goal-list" hidden></div>
  </div>`
  const get = (s) => node.querySelector(s),
    form = get('form'),
    index = get('.goal-index'),
    edit = get('.goal-edit'),
    clear = get('.goal-clear'),
    list = get('.goal-list'),
    title = get('[type=text]'),
    date = get('[type=date]'),
    progress = get('progress')
  function render(...args) {
    return activity.measuring ? activity.measure('countdown', renderNow, args) : renderNow(...args)
  }
  function renderNow(next) {
    mode = next
    const goal = goals[0]
    const editing = mode === 'edit' || mode === 'add'
    form.hidden = !editing
    list.hidden = mode !== 'list'
    edit.hidden = !goal
    get('.goal-info').hidden = mode !== 'show'
    index.hidden = goals.length < 2 || mode !== 'show'
    index.innerHTML = '1 / ' + goals.length + icon('down', 14)
    get('.goal-add').hidden = mode !== 'show' || goals.length >= maxGoals
    clear.hidden = mode !== 'edit'
    clear.textContent = '清除'
    edit.innerHTML = icon(mode === 'show' ? 'pen' : 'x', 17)
    edit.title = mode === 'show' ? '编辑倒数日' : mode === 'list' ? '返回倒数日' : '取消编辑'
    edit.setAttribute('aria-label', edit.title)
    if (editing) {
      form.reset()
      if (mode === 'edit') {
        title.value = goal.title
        date.value = goal.date
      }
    }
    if (goal) {
      get('strong').textContent = goal.title
      get('strong').title = goal.title
    }
    tick()
  }
  function tick(...args) {
    return activity.measuring ? activity.measure('countdown', tickNow, args) : tickNow(...args)
  }
  function tickNow() {
    clearTimeout(timer)
    if (!active || document.hidden || document.body.classList.contains('watching') || !goals.length)
      return
    const goal = goals[0],
      delta = days(goal.date)
    get('.goal-info span').textContent = Math.abs(delta)
    get('time').textContent = readable(delta) + '  ·  ' + goal.date.replaceAll('-', ' / ')
    const duration = goal.since && days(goal.date, goal.since)
    progress.hidden = !(duration > 0 && delta >= 0)
    if (!progress.hidden) {
      progress.value = Math.max(0, 100 - (100 * delta) / duration)
      progress.title = '从 ' + goal.since + ' 起，已过 ' + Math.round(progress.value) + '%'
    }
    if (mode === 'list') {
      list.replaceChildren(
        ...goals.map((g, i) => {
          const choice = document.createElement('button')
          choice.type = 'button'
          choice.dataset.goal = String(i)
          choice.setAttribute('aria-pressed', String(i === 0))
          choice.innerHTML = '<span></span><small></small>'
          choice.querySelector('span').textContent = g.title
          choice.title = g.date + ' · ' + g.title
          const remaining = days(g.date)
          choice.querySelector('small').textContent =
            readable(remaining) + (remaining ? ' ' + Math.abs(remaining) + ' 天' : '')
          return choice
        }),
      )
    }
    const now = new Date()
    timer = setTimeout(tick, Math.max(1000, now.setHours(24, 0, 0, 0) - Date.now() + 100))
  }
  function commit(rows) {
    const value = rows.length
      ? { ...rows[0], ...(rows.length > 1 ? { others: rows.slice(1) } : {}) }
      : null
    if (!store.set('countdown', value)) return false
    goals = rows
    render(goals.length ? 'show' : 'add')
    return true
  }
  clear.onclick = () => {
    if (clear.textContent === '清除') {
      clear.textContent = '确认清除'
      return
    }
    commit(goals.slice(1))
  }
  index.onclick = () => render('list')
  list.onclick = (e) => {
    const b = e.target.closest('[data-goal]')
    if (!b) return
    const i = Number(b.dataset.goal)
    commit([goals[i], ...goals.filter((_, j) => i !== j)])
  }
  get('.goal-add').onclick = () => {
    render('add')
    title.focus()
  }
  edit.onclick = () => {
    render(mode === 'show' ? 'edit' : 'show')
    if (mode === 'edit') title.select()
  }
  for (const button of get('.goal-quick').children)
    button.onclick = () => {
      const target = new Date()
      target.setDate(target.getDate() + Number(button.dataset.offset))
      date.value = localDay(target)
      if (!title.value) title.focus()
    }
  node.addEventListener('keydown', (e) => {
    if (!e.isComposing && e.key === 'Escape' && goals.length && mode !== 'show') {
      e.preventDefault()
      render('show')
      edit.focus()
    }
  })
  form.onsubmit = (e) => {
    e.preventDefault()
    const value = title.value.trim()
    if (!value || !validDate(date.value)) {
      title.focus()
      return notify('请填写目标名称和日期。')
    }
    const rest = mode === 'edit' ? goals.slice(1) : goals
    if (rest.some((g) => g.title === value && g.date === date.value))
      return notify('同一天已有这个目标。')
    if (rest.length >= maxGoals) return notify('最多保留 8 个倒数日。')
    const since = mode === 'edit' && goals[0].date === date.value ? goals[0].since : localDay()
    commit([{ title: value, date: date.value, ...(since ? { since } : {}) }, ...rest])
  }
  document.addEventListener('visibilitychange', tick)
  const observer = new MutationObserver(tick)
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['class'],
  })
  store.registerView?.('countdown', {
    busy: () =>
      mode === 'edit' ||
      (mode === 'add' && (title.value || date.value || form.contains(document.activeElement))),
    update(data) {
      goals = readGoals(data)
      render(goals.length ? 'show' : 'add')
    },
  })
  render(mode)
  return {
    blockChange: () =>
      mode === 'edit' || (mode === 'add' && (title.value || date.value))
        ? '请先保存或取消倒数日草稿。'
        : '',
    dispose() {
      active = false
      clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener('visibilitychange', tick)
    },
    add(title, date) {
      if (
        mode === 'edit' ||
        (mode === 'add' && (form.querySelector('input').value || get('[type=date]').value))
      )
        throw new Error('请先保存正在编辑的倒数日')
      if (!validDate(date) || !title || title.length > 32 || goals.length >= maxGoals)
        throw new Error('请检查日期与倒数日数量')
      if (goals.some((g) => g.title === title && g.date === date))
        throw new Error('已存在相同的倒数日')
      if (!commit([{ title, date, since: localDay() }, ...goals])) throw new Error('无法保存倒数日')
    },
    setActive(on) {
      if (active !== on) {
        active = on
        tick()
      }
    },
  }
}
