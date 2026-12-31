const presets = [
  ['梳理进度', '概括进展和未解决的问题，单独列出需要我确认的事项。'],
  ['安排下一步', '按优先级列出三项后续任务，分别说明如何验收。'],
  ['检查风险', '检查方案的关键假设和遗漏，按风险大小提出改进建议。'],
  ['整理交接', '为接手人列出关键决策、相关文件、待办和待核实的信息。'],
  ['复核成果', '对照最初要求逐项核对交付物，标明每项的证据或缺口。'],
]
const categories = { all: '全部', project: '项目', tool: '工具', snippet: '常用指令' }
const capacity = 8
const normalize = (s) => String(s).normalize('NFKC').toLowerCase().trim()

// Keep templates as plain text. Only entries provided by the workspace have
// executable callbacks. No global handlers survive closing the dialog.
export function openCommands({
  modal,
  dismiss,
  icon,
  esc,
  notify,
  items,
  snippets,
  saveSnippets,
  insert,
}) {
  modal('快捷操作', '<div id="commands"></div>')
  const panel = document.getElementById('commands')
  const $ = (selector) => panel.querySelector(selector)
  let category = 'all'
  let query = ''
  let selected = 0
  let matches
  let saved = snippets.slice()

  function results() {
    const own = saved.map(({ title, text }, index) => ({
      title,
      text,
      index,
      icon: 'pen',
      kind: 'snippet',
    }))
    const defaults = presets.map(([title, text]) => ({
      title,
      text,
      icon: 'spark',
      kind: 'snippet',
    }))
    const actions = items.map((item) => ({
      title: item.title,
      subtitle: item.subtitle,
      icon: item.icon,
      kind: item.kind === 'project' ? 'project' : 'tool',
      keywords: item.keywords,
      run: item.run,
    }))
    const all = insert ? [...own, ...actions, ...defaults] : [...actions, ...own, ...defaults]
    const terms = normalize(query).split(/\s+/)
    return all.filter((entry) => {
      if (category !== 'all' && entry.kind !== category) return false
      const extra = Array.isArray(entry.keywords) ? entry.keywords.join(' ') : entry.keywords
      const search = normalize(
        [entry.title, entry.subtitle, entry.text, categories[entry.kind], extra].join(' '),
      )
      return terms.every((term) => search.includes(term))
    })
  }

  function highlight(index, focus = false) {
    if (!matches.length) return
    selected = (index + matches.length) % matches.length
    const list = $('#cmd-list')
    list.querySelector('.chosen')?.classList.remove('chosen')
    const row = list.children[selected]
    row.classList.add('chosen')
    if (focus) row.querySelector('[data-command]').focus({ preventScroll: true })
    row.scrollIntoView({ block: 'nearest' })
    $('#cmd-position').textContent =
      `${selected + 1} / ${matches.length}　${matches[selected].title}`
  }

  function activate(entry) {
    if (!entry) return
    if (entry.kind === 'snippet') {
      if (!insert) return editor(entry, true)
      dismiss()
      insert(entry.text)
    } else {
      dismiss()
      entry.run()
    }
  }

  function renderResults() {
    matches = results()
    const list = $('#cmd-list')
    list.scrollTop = 0
    list.innerHTML = matches
      .map((entry, i) => {
        const snippet = entry.kind === 'snippet'
        const custom = entry.index !== undefined
        const label = snippet ? (custom ? '我的指令' : '内置指令') : categories[entry.kind]
        const action = snippet ? (insert ? '插入草稿' : '查看与复制') : '打开'
        const detail = entry.text ?? entry.subtitle ?? ''
        return `<div class="cmd-row row">
        <button type="button" class="cmd-action row" data-command="${i}" title="${esc(detail || entry.title)}">
          <span class="cmd-symbol">${icon(entry.icon || 'spark', 22)}</span>
          <span class="cmd-name"><b>${esc(entry.title)}</b>${detail ? '<span>' + esc(detail) + '</span>' : ''}</span>
          <span class="cmd-route row"><span>${label}</span><span>${action}</span>${icon('arrow', 18)}</span>
        </button>
        ${
          snippet
            ? `<button class="iconBtn" type="button" data-inspect="${i}"
          aria-label="${custom ? '编辑' : '查看'}指令 ${esc(entry.title)}"
          title="${custom ? '编辑指令' : '查看完整指令'}">${icon(custom ? 'pen' : 'doc', 18)}</button>`
            : ''
        }
      </div>`
      })
      .join('')
    if (matches.length) highlight(0)
    else {
      $('#cmd-position').textContent = '0 条结果'
      list.innerHTML =
        '<div class="cmd-empty">没有匹配项<button type="button" class="chip">清除搜索和筛选</button></div>'
      $('.cmd-empty button').onclick = () => {
        category = 'all'
        query = ''
        browse()
      }
    }
  }

  function browse() {
    panel.innerHTML = `<label class="cmd-search row">${icon('search', 24)}
        <input id="cmd-query" type="search" aria-label="搜索项目、工具或常用指令" placeholder="搜索项目、工具或常用指令" aria-controls="cmd-list" maxlength="100" autocomplete="off">
      </label>
      <div class="cmd-tabs row" role="group" aria-label="按类型筛选">
        ${Object.entries(categories)
          .map(
            ([key, name]) =>
              `<button type="button" data-kind="${key}" aria-pressed="${key === category}">${name}</button>`,
          )
          .join('')}
        <button type="button" class="row" data-new-snippet ${saved.length >= capacity ? 'disabled title="已保存 8 条，请先编辑或删除一条"' : ''}>${icon('plus', 17)}新建指令</button>
      </div>
      <div id="cmd-list" role="group" aria-label="搜索结果"></div>
      <div class="cmd-foot row">
        <span class="row"><kbd>↑</kbd><kbd>↓</kbd>选择</span>
        <span class="row"><kbd>Enter</kbd>确认</span>
        <span class="row"><kbd>Esc</kbd>关闭</span>
        <span id="cmd-position" role="status" aria-atomic="true"></span>
      </div>`
    const search = $('#cmd-query')
    search.value = query
    search.oninput = () => {
      query = search.value
      renderResults()
    }
    $('.cmd-tabs').onclick = (event) => {
      const button = event.target.closest('[data-kind]')
      if (!button) return
      category = button.dataset.kind
      for (const other of panel.querySelectorAll('[data-kind]'))
        other.setAttribute('aria-pressed', String(button === other))
      renderResults()
      search.focus()
    }
    $('[data-new-snippet]').onclick = () => editor()
    const list = $('#cmd-list')
    list.onclick = (event) => {
      const inspect = event.target.closest('[data-inspect]')
      if (inspect) {
        const entry = matches[Number(inspect.dataset.inspect)]
        return editor(entry, entry.index === undefined)
      }
      const action = event.target.closest('[data-command]')
      if (action) activate(matches[Number(action.dataset.command)])
    }
    list.onfocusin = (event) => {
      const row = event.target.closest('.cmd-row')
      if (row) highlight(Number(row.querySelector('[data-command]').dataset.command))
    }
    function keys(event) {
      if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        highlight(selected + (event.key === 'ArrowDown' ? 1 : -1), event.target !== search)
      } else if (event.key === 'Enter' && event.target === search) {
        event.preventDefault()
        if (!event.repeat) activate(matches[selected])
      }
    }
    list.onkeydown = search.onkeydown = keys
    renderResults()
    search.focus()
  }

  function editor(entry = {}, preview = false) {
    const index = entry.index
    const existing = index !== undefined
    const title = preview ? '查看指令' : existing ? '编辑指令' : '新建指令'
    panel.innerHTML = `<div class="cmd-editor">
      <div class="row sb">
        <button type="button" class="textbtn" data-back>${icon('back', 18)}返回</button>
        <strong>${title}</strong><span class="muted small">已存 ${saved.length} / ${capacity}</span>
      </div>
      <label>名称<input id="cmd-title" maxlength="20" placeholder="例如，整理本周进展" autocomplete="off"></label>
      <label>指令内容<textarea id="cmd-text" maxlength="220" placeholder="请输入希望复用的指令"></textarea></label>
      <div class="row sb small muted"><span class="row">${icon('lock', 17)}自定义指令仅保存在本机，请勿填写密钥或密码。</span><span id="cmd-length"></span></div>
      <div class="cmd-ops row">
        ${existing && !preview ? '<button class="textbtn" type="button" data-remove>删除指令</button>' : ''}
        <span class="grow"></span>
        <button type="button" class="btn" data-copy>${icon('copy', 17)}复制</button>
        ${
          preview
            ? `<button type="button" class="btn cta" data-custom ${!existing && saved.length >= capacity ? 'disabled' : ''}>${existing ? '编辑' : '另存为我的指令'}</button>
             ${insert ? '<button type="button" class="btn cta" data-insert>插入草稿</button>' : ''}`
            : '<button type="button" class="btn cta" data-save title="保存指令 (Ctrl + Enter)" aria-keyshortcuts="Control+Enter">保存指令</button>'
        }
      </div>
      </div>`
    const name = $('#cmd-title')
    const body = $('#cmd-text')
    name.value = entry.title || ''
    body.value = entry.text || ''
    name.readOnly = body.readOnly = preview
    function sync() {
      $('#cmd-length').textContent = body.value.length + ' / 220'
      if (!preview) $('[data-save]').disabled = !name.value.trim() || !body.value.trim()
      $('[data-copy]').disabled = !body.value.trim()
    }
    sync()
    name.oninput = body.oninput = sync
    $('[data-back]').onclick = browse
    $('[data-copy]').onclick = async () => {
      try {
        await navigator.clipboard.writeText(body.value)
        notify('已复制指令')
      } catch {
        if (!body.isConnected) return
        body.focus()
        body.select()
        notify('已选中指令，请按 Ctrl + C 复制')
      }
    }
    if (preview) {
      $('[data-custom]').onclick = () => editor(entry)
      if (insert) $('[data-insert]').onclick = () => activate(entry)
      $('[data-copy]').focus()
      return
    }
    function commit(next) {
      if (!saveSnippets(next)) {
        notify('未能保存指令，请检查本地设置并重试。')
        return
      }
      saved = next
      category = 'snippet'
      query = ''
      browse()
    }
    if (existing) {
      const remove = $('[data-remove]')
      remove.onclick = () => {
        remove.hidden = true
        remove.disabled = true
        const confirm = document.createElement('button')
        confirm.className = 'textbtn'
        confirm.dataset.confirmRemove = ''
        confirm.textContent = '确认删除'
        confirm.onclick = () => commit(saved.filter((_, i) => i !== index))
        const cancel = document.createElement('button')
        cancel.className = 'textbtn'
        cancel.textContent = '取消'
        cancel.onclick = () => {
          confirm.remove()
          cancel.remove()
          remove.hidden = remove.disabled = false
          remove.focus()
        }
        remove.after(confirm, cancel)
        cancel.focus()
      }
    }
    $('[data-save]').onclick = () => {
      const snippet = { title: name.value.trim(), text: body.value.trim() }
      if (!snippet.title || !snippet.text || snippet.title.length > 20 || snippet.text.length > 220)
        return
      const next = saved.slice()
      if (existing) next[index] = snippet
      else if (next.length < capacity) next.unshift(snippet)
      else return notify('已保存 8 条，请先删除一条。')
      commit(next)
    }
    name.onkeydown = body.onkeydown = (event) => {
      if (event.isComposing || event.repeat || event.key !== 'Enter') return
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        $('[data-save]').click()
      } else if (event.target === name) {
        event.preventDefault()
        body.focus()
      }
    }
    name.focus()
  }
  browse()
}
