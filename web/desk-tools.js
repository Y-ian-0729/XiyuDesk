import * as activity from './modules.js'
activity.registerCalls?.('notes')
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
  if (!planner) node.querySelector('[data-memo=task]').remove()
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
  const count = () => (activity.measuring ? activity.measure('notes', updateCount) : updateCount())
  const updateCount = () => {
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
  let refused = false
  const save = () => {
    pages[index] = text.value
    count()
    refused = !store.set('notes', { pages, index })
    if (refused) label.textContent = '未保存'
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
  function mark(...args) {
    return activity.measuring ? activity.measure('notes', markNow, args) : markNow(...args)
  }
  function markNow() {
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
  function find(...args) {
    return activity.measuring ? activity.measure('notes', findNow, args) : findNow(...args)
  }
  function findNow() {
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
    btn.onclick = async () => {
      const content = selection().trim() || text.value.trim()
      if (btn.dataset.memo === 'task') {
        try {
          const tasks = typeof planner === 'function' ? await planner() : planner
          if (
            node.isConnected &&
            !node.hidden &&
            !node.closest('[inert]') &&
            !document.querySelector('.memo-task[open]')
          )
            schedule(content, tasks, notify)
        } catch {
          notify('待办组件无法载入，原便签已保留。')
        }
      } else if (btn.dataset.memo === 'diary') personal.writeDiary(content)
      else personal.makeCard({ question: '', answer: content, source: '汐屿便签' })
    }
  text.oninput = () => {
    save()
    if (!search.hidden) find()
  }
  store.observe((message) => {
    label.textContent = refused ? '未保存' : message
  })
  store.registerView?.('notes', {
    busy: (data) =>
      refused || (document.activeElement === text && text.value !== readPage(data, index)),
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
    blockChange: () => (refused ? '便签还有未保存的修改，请先检查存储空间。' : ''),
    append(value) {
      if (!value || document.activeElement === text) throw new Error('请先结束当前便签编辑')
      const joined = text.value + (text.value ? '\n' : '') + value
      if (joined.length > 1500) throw new Error('这一页便签已满，原文未改动')
      const next = pages.slice()
      next[index] = joined
      if (!store.set('notes', { pages: next, index })) throw new Error('无法保存便签')
      refused = false
      pages[index] = text.value = joined
      count()
      if (!search.hidden) find()
    },
  }
}
