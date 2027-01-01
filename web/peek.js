// Reuse the live component. Moving its DOM keeps the view's selection, unsaved
// input and controllers. Closing this panel never writes to the desktop layout.
const relations = {
  calendar: 'tasks',
  tasks: 'calendar',
  notes: 'tasks',
  countdown: 'calendar',
  moyiWrite: 'moyiMood',
  moyiMood: 'moyiReview',
  moyiReview: 'moyiWrite',
  kmpCards: 'kmpReview',
  kmpReview: 'kmpCards',
  kmpAsk: 'kmpCards',
}
const names = {
  calendar: '日期 月历 日程',
  tasks: '计划 清单 任务 提醒',
  notes: '笔记 随记 灵感',
  resources: '电脑 cpu 系统 内存 磁盘 gpu 硬件 性能 进程 应用 排行 组件 流量 监控 网络',
  countdown: '倒计时 纪念日',
  weather: '城市 预报 温度',
}
const clean = (s) => s.trim().normalize('NFKC').toLowerCase()
const group = (id) =>
  /^(netease|qq|baidu|app\d)$/.test(id)
    ? '软件组件'
    : id === 'kmpAsk'
      ? '独立讲解'
      : id.startsWith('kmp')
        ? 'KMP 学习 · 哪里不会点哪里'
        : id.startsWith('moyi')
          ? '墨忆日记'
          : id.startsWith('ext')
            ? '组件扩展'
            : '日常工具'
export function createPeek({ container, icon, items, display, placed, layout }) {
  const listeners = new AbortController()
  const dialog = document.createElement('dialog')
  dialog.id = 'utility-peek'
  dialog.setAttribute('aria-labelledby', 'peek-title')
  dialog.innerHTML = `<aside>
    <h2 id="peek-title">${icon('layout', 21)}组件速览</h2>
    <label>${icon('search', 16)}<input type="search" placeholder="查找组件" aria-label="查找速览组件" maxlength="60" autocomplete="off"></label>
    <nav aria-label="实用组件"></nav>
  </aside>
  <div class="peek-body">
   <header><span></span><button type="button" data-peek-pin></button><button type="button" data-peek-close title="关闭速览 (Esc)" aria-label="关闭速览">${icon('x', 20)}</button></header>
   <div class="peek-scene"></div>
   <footer><span role="status"></span><button type="button" data-related></button></footer>
  </div>`
  container.append(dialog)
  const get = (s) => dialog.querySelector(s)
  const slot = get('.peek-scene'),
    search = get('aside input'),
    list = get('nav'),
    pin = get('[data-peek-pin]')
  const related = get('[data-related]'),
    status = get('footer span')
  let current,
    anchor,
    focusBefore,
    selected = 'notes',
    timer
  const byId = (id) => items().find((p) => p.id === id)
  const buttons = () => [...list.querySelectorAll('button')]
  function hint(message) {
    clearTimeout(timer)
    status.textContent = message || 'Alt + Q 速览　·　Esc 返回'
    if (message && !listeners.signal.aborted) timer = setTimeout(() => hint(), 3400)
  }
  function renderList() {
    const words = clean(search.value).split(/\s+/)
    const fragment = document.createDocumentFragment()
    let heading
    for (const p of items()) {
      const category = group(p.id)
      const keywords = clean([category, p.name, p.desc, p.id, names[p.id]].join(' '))
      if (!words.every((term) => keywords.includes(term))) continue
      if (heading !== category) {
        const tag = document.createElement('small')
        tag.textContent = heading = category
        fragment.append(tag)
      }
      const row = document.createElement('button')
      row.type = 'button'
      row.dataset.peek = p.id
      row.style.setProperty('--accent', p.color)
      row.innerHTML = icon(p.glyph, 18) + '<span></span><i></i>'
      row.querySelector('span').textContent = p.name
      row.title = p.name + '　' + p.desc
      row.toggleAttribute('data-placed', placed(p.id))
      row.setAttribute('aria-pressed', String(p === current))
      fragment.append(row)
    }
    list.replaceChildren(fragment)
    if (!list.childElementCount) list.textContent = '没有匹配的组件'
    list.scrollTop = 0
  }
  function header() {
    if (!current) return
    get('header span').textContent =
      group(current.id) + '　/　' + (placed(current.id) ? '已添加到本页' : '临时使用')
    pin.innerHTML = placed(current.id)
      ? icon('layout', 16) + '调整布局'
      : icon('plus', 16) + '添加到本页'
    const next = byId(relations[current.id])
    related.hidden = !next
    if (next) {
      related.innerHTML = icon('next', 14)
      related.prepend(next.name)
    }
  }
  function restore() {
    if (!current) return
    if (anchor?.isConnected) anchor.replaceWith(current.node)
    else if (current.node.isConnected) container.insertBefore(current.node, dialog)
    current = anchor = null
  }
  function select(id) {
    const item = byId(id)
    if (!item || item === current) return
    restore()
    selected = item.id
    current = item
    anchor = document.createComment('widget origin')
    item.node.before(anchor)
    slot.style.setProperty('--peek-width', item.mw + 'px')
    slot.style.setProperty('--peek-height', item.mh + 'px')
    slot.append(item.node)
    dialog.style.setProperty('--accent', item.color)
    dialog.dataset.view = id
    display(id)
    header()
    hint()
    for (const btn of buttons()) btn.setAttribute('aria-pressed', String(btn.dataset.peek === id))
  }
  function reveal() {
    list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }
  function close() {
    if (!dialog.open) return
    dialog.close()
    restore()
    display(null)
    clearTimeout(timer)
    if (focusBefore?.isConnected && focusBefore.getClientRects().length)
      focusBefore.focus({ preventScroll: true })
    focusBefore = null
  }
  function open(id) {
    if (
      listeners.signal.aborted ||
      dialog.open ||
      document.querySelector('dialog[open],#pop > *') ||
      document.body.matches('.watching,.arranging')
    )
      return
    focusBefore = document.activeElement
    const focus = focusBefore.closest('.utility-card')?.id.slice(7)
    const prior = byId(id) || byId(focus) || byId(selected) || items()[0]
    if (!prior) {
      focusBefore = null
      window.dispatchEvent(new Event('xiyu:open-packs'))
      return
    }
    search.value = ''
    renderList()
    dialog.showModal()
    select(prior.id)
    reveal()
    if (prior.node.contains(focusBefore)) focusBefore.focus({ preventScroll: true })
    else search.focus({ preventScroll: true })
  }
  search.oninput = renderList
  list.onclick = (e) => {
    const id = e.target.closest('[data-peek]')?.dataset.peek
    if (id) select(id)
  }
  dialog.onkeydown = (e) => {
    if (e.isComposing || e.defaultPrevented) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !slot.contains(e.target)) {
      e.preventDefault()
      search.select()
      return
    }
    if (e.target === search && e.key === 'Enter') {
      e.preventDefault()
      const first = buttons()[0]
      if (first) {
        select(first.dataset.peek)
        first.focus()
      }
    }
    if (
      (e.target === search || list.contains(e.target)) &&
      ['ArrowUp', 'ArrowDown'].includes(e.key)
    ) {
      e.preventDefault()
      const rows = buttons(),
        index = rows.indexOf(e.target)
      const target =
        rows[
          (index < 0
            ? e.key === 'ArrowDown'
              ? 0
              : rows.length - 1
            : index + rows.length + (e.key === 'ArrowDown' ? 1 : -1)) % rows.length
        ]
      if (target) {
        target.focus()
        select(target.dataset.peek)
      }
    }
    if (e.key === 'Escape' && search.value && (e.target === search || list.contains(e.target))) {
      e.preventDefault()
      search.value = ''
      renderList()
      reveal()
      search.focus()
    }
  }
  dialog.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  let outside = false
  dialog.onpointerdown = (e) => {
    outside = e.target === dialog
  }
  dialog.onclick = (e) => {
    if (outside && e.target === dialog) close()
  }
  get('[data-peek-close]').onclick = close
  related.onclick = () => {
    search.value = ''
    select(relations[selected])
    renderList()
    reveal()
  }
  pin.onclick = () => {
    const id = selected
    close()
    layout(id)
  }
  container.addEventListener(
    'dblclick',
    (e) => {
      const node = e.target.closest('.utility-card')
      if (
        !node ||
        dialog.open ||
        e.target.closest('button,input,textarea,label,select,[contenteditable],[role=button]')
      )
        return
      open(node.id.slice(7))
    },
    { signal: listeners.signal },
  )
  document.addEventListener(
    'keydown',
    (e) => {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        !e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.key.toLowerCase() !== 'q'
      )
        return
      if (document.querySelector('dialog[open]:not(#utility-peek)')) return
      e.preventDefault()
      if (!e.repeat) dialog.open ? close() : open()
    },
    { capture: true, signal: listeners.signal },
  )
  return {
    dispose() {
      listeners.abort()
      clearTimeout(timer)
      if (dialog.open) dialog.close()
      restore()
      focusBefore = null
      dialog.remove()
    },
    open,
    close,
    jump(id) {
      if (!byId(id)) return false
      if (!dialog.open) open(id)
      else {
        search.value = ''
        select(id)
        renderList()
        reveal()
      }
      return dialog.open && selected === id
    },
    hint,
    header,
    get showing() {
      return dialog.open
    },
  }
}
