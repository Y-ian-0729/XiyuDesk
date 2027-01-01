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

function schedule(content, planner, notify) {
  const dialog = document.createElement('dialog')
  dialog.className = 'memo-task'
  dialog.setAttribute('aria-label', '便签转待办')
  dialog.innerHTML = `<form>
  <h2>添加到待办</h2>
  <label>事项<input type="text" aria-label="事项" required autocomplete="off"></label>
  <div><label>日期<input type="date" min="1900-01-01" max="2099-12-31" required></label>
  <label>优先级<select><option value="medium">中</option><option value="high">高</option><option value="low">低</option></select></label></div>
  <small role="status"></small>
  <footer><button type="button">取消</button><button type="submit">添加待办</button></footer></form>`
  document.body.append(dialog)
  const get = (s) => dialog.querySelector(s)
  const name = get('[type=text]'),
    date = get('[type=date]'),
    message = get('small')
  name.value = content.replace(/[\r\n\t]+/g, ' ')
  date.value = localDay()
  const valid = () => {
    const length = name.value.trim().length
    get('[type=submit]').disabled = !length || length > 100
    message.textContent =
      length > 100
        ? '超出 ' + (length - 100) + ' 个字，请精简到 100 字以内。'
        : '保留原便签。已连接墨忆时，这条待办也会同步。'
  }
  name.oninput = valid
  valid()
  get('button').onclick = () => dialog.close()
  dialog.onkeydown = (e) => e.stopPropagation()
  dialog.onclose = () => dialog.remove()
  get('form').onsubmit = (e) => {
    e.preventDefault()
    if (!planner.addTask({ title: name.value, date: date.value, priority: get('select').value })) {
      message.textContent = '未添加。请检查同日重复、60 条上限，或先完成正在编辑的待办。'
      return
    }
    dialog.close()
    notify('已添加待办 · ' + date.value)
  }
  dialog.showModal()
  name.select()
}
// Chromium updates a textarea selection without scrolling to it. Measure just
// when navigating a result, using the current font and actual wrapping width.
function revealMatch(text) {
  if (!text.clientHeight || text.scrollHeight <= text.clientHeight) return
  const measure = document.createElement('div')
  const marker = document.createElement('span')
  const style = getComputedStyle(text)
  Object.assign(measure.style, {
    position: 'absolute',
    visibility: 'hidden',
    width: text.clientWidth + 'px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    tabSize: style.tabSize,
  })
  marker.textContent = text.value.slice(text.selectionStart, text.selectionEnd)
  measure.append(
    text.value.slice(0, text.selectionStart),
    marker,
    text.value.slice(text.selectionEnd),
  )
  text.after(measure)
  const top = marker.offsetTop
  const bottom = top + marker.offsetHeight
  measure.remove()
  if (top < text.scrollTop || bottom > text.scrollTop + text.clientHeight)
    text.scrollTop = top - Math.max(0, (text.clientHeight - (bottom - top)) / 2)
}

export function createNotes(node, icon, store, personal, planner, notify) {
  const saved = store.get('notes')
  const readPage = (value, i) =>
    typeof value?.pages?.[i] === 'string' ? value.pages[i].slice(0, 1500) : ''
  const pages = [0, 1, 2].map((i) => readPage(saved, i))
  let index = [0, 1, 2].includes(saved?.index) ? saved.index : 0
  const views = pages.map(() => ({ start: 0, end: 0, scroll: 0 }))
  const tool = (name, tip, glyph) =>
    '<button type="button" data-note="' +
    name +
    '" aria-label="' +
    tip +
    '" title="' +
    tip +
    '">' +
    icon(glyph, 16) +
    '</button>'
  node.innerHTML = `<div class="memo-pad">
   <div class="utility-top"><b>${icon('pen', 19)}便签</b>
    <div class="memo-tools">${tool('find', '跨页查找 (Ctrl + F)', 'search')}${tool('copy', '复制选中内容或整页', 'copy')}</div>
    <div class="memo-tabs">${pages.map((_, i) => '<button type="button" aria-label="便签第 ' + (i + 1) + ' 页">' + (i + 1) + '</button>').join('')}</div></div>
   <div class="memo-find" hidden><input aria-label="查找所有便签" placeholder="在三页中查找" maxlength="100" autocomplete="off"><span role="status"></span>
   ${tool('prev', '上一个 (Shift + Enter)', 'next')}${tool('next', '下一个 (Enter)', 'next')}${tool('close', '退出查找 (Esc)', 'x')}</div>
   <textarea aria-label="便签内容" spellcheck="false" placeholder="写下灵感，或下一步要做的事…" maxlength="1500"></textarea>
   <div class="memo-foot"><span></span>
   <button type="button" data-memo="task" title="将选中内容或整页便签添加为待办">${icon('list', 14)}待办</button>
   <button type="button" data-memo="diary" title="将选中内容或整页便签写入墨忆">${icon('pen', 14)}写日记</button>
   <button type="button" data-memo="card" title="将选中内容或整页便签整理为知识卡片">${icon('doc', 14)}存卡</button><output></output></div></div>`
  if (!personal.writeDiary) node.querySelector('[data-memo=diary]').remove()
  if (!personal.makeCard) node.querySelector('[data-memo=card]').remove()
  const get = (s) => node.querySelector(s),
    action = (name) => get('[data-note=' + name + ']')
  const text = get('textarea'),
    label = get('.memo-foot span'),
    tabs = node.querySelectorAll('.memo-tabs button')
  const search = get('.memo-find'),
    query = get('.memo-find input'),
    total = get('.memo-find span')
  let hits = [],
    hit = -1
  const count = () => {
    get('output').textContent = text.value.length + ' / 1500'
    for (const btn of node.querySelectorAll('[data-memo],[data-note=copy]'))
      btn.disabled = !text.value.trim()
    tabs.forEach((btn, i) => {
      btn.setAttribute('aria-pressed', String(index === i))
      btn.toggleAttribute('data-text', !!pages[i])
      btn.title =
        '第 ' +
        (i + 1) +
        ' 页 · ' +
        (pages[i].trim().split('\n')[0].slice(0, 32) || '空白') +
        ' (Alt + ' +
        (i + 1) +
        ')'
    })
  }
  const save = () => {
    pages[index] = text.value
    count()
    if (!store.set('notes', { pages, index })) label.textContent = '未保存'
  }
  const change = (i, persist = true) => {
    if (i !== index) {
      views[index] = { start: text.selectionStart, end: text.selectionEnd, scroll: text.scrollTop }
      index = i
      text.value = pages[i]
      const { start, end, scroll } = views[i]
      text.setSelectionRange(start, end)
      text.scrollTop = scroll
      if (persist) save()
      else count()
    }
  }
  function mark() {
    total.textContent = hits.length
      ? (hit >= 0 ? hit + 1 + ' / ' : '') + hits.length
      : query.value
        ? '未找到'
        : ''
    action('prev').disabled = action('next').disabled = !hits.length
  }
  function next(direction) {
    if (!hits.length) return
    hit =
      (hit < 0 ? (direction < 0 ? hits.length - 1 : 0) : hit + direction + hits.length) %
      hits.length
    const { page, at } = hits[hit]
    change(page)
    text.focus({ preventScroll: true })
    text.setSelectionRange(at, at + query.value.length)
    revealMatch(text)
    mark()
  }
  function find() {
    hits = []
    hit = -1
    if (query.value) {
      const token = query.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const pattern = new RegExp(token, 'gi')
      pages.forEach((p, page) => {
        for (const match of p.matchAll(pattern)) hits.push({ page, at: match.index })
      })
    }
    mark()
  }
  function closeSearch() {
    search.hidden = true
    action('find').setAttribute('aria-expanded', 'false')
    text.focus()
  }
  function openSearch() {
    search.hidden = false
    action('find').setAttribute('aria-expanded', 'true')
    query.value =
      text.value.slice(text.selectionStart, text.selectionEnd).slice(0, 100) || query.value
    find()
    query.focus()
    query.select()
  }
  action('find').onclick = () => (search.hidden ? openSearch() : closeSearch())
  action('close').onclick = closeSearch
  action('next').onclick = () => next(1)
  action('prev').onclick = () => next(-1)
  query.oninput = find
  node.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      openSearch()
    } else if (e.altKey && !e.ctrlKey && /^[123]$/.test(e.key)) {
      e.preventDefault()
      tabs[Number(e.key) - 1].click()
    } else if (!search.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeSearch()
      } else if (e.key === 'F3' || (e.target === query && e.key === 'Enter')) {
        e.preventDefault()
        next(e.shiftKey ? -1 : 1)
      }
    }
  })
  text.value = pages[index]
  tabs.forEach(
    (btn, i) =>
      (btn.onclick = () => {
        change(i)
        text.focus()
      }),
  )
  const selection = () => text.value.slice(text.selectionStart, text.selectionEnd) || text.value
  action('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(selection())
      notify('已复制便签内容')
    } catch {
      text.focus()
      if (text.selectionStart === text.selectionEnd) text.select()
      notify('请按 Ctrl + C 复制选中内容')
    }
  }
  for (const btn of node.querySelectorAll('[data-memo]'))
    btn.onclick = () => {
      const content = selection().trim() || text.value.trim()
      if (btn.dataset.memo === 'task') schedule(content, planner, notify)
      else if (btn.dataset.memo === 'diary') personal.writeDiary(content)
      else personal.makeCard({ question: '', answer: content, source: '汐屿便签' })
    }
  text.oninput = () => {
    save()
    if (!search.hidden) find()
  }
  store.observe((message) => {
    label.textContent = message
  })
  store.registerView?.('notes', {
    busy: (data) => document.activeElement === text && text.value !== readPage(data, index),
    update(data) {
      // The selected page and caret belong to this window.
      for (const i of [0, 1, 2]) pages[i] = readPage(data, i)
      if (text.value !== pages[index]) text.value = pages[index]
      count()
      if (!search.hidden) find()
    },
  })
  count()
  return {
    append(value) {
      if (!value || document.activeElement === text) throw new Error('请先结束当前便签编辑')
      const joined = text.value + (text.value ? '\n' : '') + value
      if (joined.length > 1500) throw new Error('这一页便签已满，原文未改动')
      const next = pages.slice()
      next[index] = joined
      if (!store.set('notes', { pages: next, index })) throw new Error('无法保存便签')
      pages[index] = text.value = joined
      count()
      if (!search.hidden) find()
    },
  }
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
  function render(next) {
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
  function tick() {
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
  new MutationObserver(tick).observe(document.body, {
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
