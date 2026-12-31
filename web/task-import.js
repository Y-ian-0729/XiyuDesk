import { readMoyi, maxBackup } from './moyi-data.js'

export function taskChoices(tasks, account, current) {
  const key = (d, t) => d + '\n' + t
  const known = new Set(current.map(({ date, title }) => key(date, title)))
  const choices = []
  for (const task of tasks) {
    if (
      task.userId !== account ||
      task.date < '1900-01-01' ||
      task.date > '2099-12-31' ||
      task.title.length > 100 ||
      /[\u0000-\u001f]/.test(task.title)
    )
      continue
    const id = key(task.date, task.title)
    if (known.has(id)) continue
    known.add(id)
    choices.push({
      title: task.title,
      date: task.date,
      done: task.completed,
      priority: task.priority,
    })
  }
  return choices.sort((a, b) => Number(a.done) - Number(b.done) || a.date.localeCompare(b.date))
}

export function importTasks(current, remaining, commit) {
  const panel = document.createElement('dialog')
  panel.className = 'task-import'
  panel.setAttribute('aria-label', '导入墨忆待办')
  panel.innerHTML = `<header><strong>导入墨忆待办</strong><button data-close>取消</button></header>
    <p>选择墨忆 v2 JSON 备份，只添加你勾选的待办。已有的同名同日事项会跳过。</p>
    <input type="file" aria-label="选择墨忆备份" accept=".json,application/json">
    <label hidden>选择来源账号 <select aria-label="待办来源账号"></select></label>
    <div class="task-picks"></div><div class="task-page" hidden>
    <button data-prev>上一页</button><span></span><button data-next>下一页</button>
    <button data-all>勾选本页</button></div>
    <footer><output role="status"></output><button disabled data-add>添加所选</button></footer>`
  const get = (s) => panel.querySelector(s)
  const file = get('input'),
    select = get('select'),
    list = get('.task-picks'),
    output = get('output'),
    submit = get('[data-add]'),
    pageSize = 40
  let source,
    choices,
    page,
    selected,
    sequence = 0
  function count() {
    output.textContent = '已选 ' + selected.size + ' 项 · 剩余容量 ' + remaining + ' 项'
    submit.disabled = !selected.size || selected.size > remaining
  }
  function render() {
    const start = page * pageSize,
      total = choices.length
    get('[data-prev]').disabled = !page
    get('[data-next]').disabled = start + pageSize >= total
    get('.task-page span').textContent = page + 1 + ' / ' + Math.ceil(total / pageSize)
    get('.task-page').hidden = !total
    get('[data-all]').textContent = '勾选本页'
    list.replaceChildren()
    const chunk = choices.slice(start, start + pageSize)
    function mark() {
      get('[data-all]').textContent = chunk.every((t) => selected.has(t)) ? '取消本页' : '勾选本页'
      count()
    }
    for (const task of chunk) {
      const label = document.createElement('label')
      label.innerHTML = '<input type="checkbox"><span></span><small></small>'
      const checkbox = label.firstChild
      checkbox.checked = selected.has(task)
      checkbox.onchange = () => {
        if (checkbox.checked) selected.add(task)
        else selected.delete(task)
        mark()
      }
      label.children[1].textContent = task.title
      label.lastChild.textContent = task.date + ' · ' + (task.done ? '已完成' : '未完成')
      list.append(label)
    }
    get('[data-all]').onclick = () => {
      const all = chunk.every((t) => selected.has(t))
      for (const task of chunk) all ? selected.delete(task) : selected.add(task)
      render()
    }
    mark()
    if (!total) output.textContent = '此账号没有可添加的新待办。'
    list.scrollTop = 0
  }
  select.onchange = () => {
    choices = taskChoices(source, select.value, current)
    page = 0
    selected = new Set()
    render()
  }
  file.onchange = async () => {
    const id = ++sequence
    const backup = file.files[0]
    submit.disabled = true
    select.parentElement.hidden = get('.task-page').hidden = true
    select.replaceChildren()
    list.replaceChildren()
    output.textContent = ''
    if (!backup) return
    if (backup.size > maxBackup) {
      output.textContent = '请选择 16 MiB 内的墨忆备份。'
      return
    }
    try {
      const { tasks } = readMoyi(await backup.text())
      if (id !== sequence || !panel.open) return
      source = tasks
      const accounts = [...new Set(tasks.map((t) => t.userId))]
      if (!accounts.length) {
        output.textContent = '备份中没有可读取的待办。'
        return
      }
      for (const id of accounts) select.add(new Option(id, id))
      select.parentElement.hidden = accounts.length < 2
      if (accounts.length === 1) select.onchange()
      else {
        select.selectedIndex = -1
        output.textContent = '请先选择一个账号。'
      }
    } catch {
      if (id === sequence) output.textContent = '无法读取，请使用墨忆 v2 JSON 备份。'
    }
  }
  submit.onclick = () => {
    if (!selected?.size || selected.size > remaining || submit.disabled) return
    if (commit(choices.filter((t) => selected.has(t)))) panel.close()
    else output.textContent = '添加失败，原有待办已保留。'
  }
  get('[data-next]').onclick = () => {
    page++
    render()
  }
  get('[data-prev]').onclick = () => {
    page--
    render()
  }
  get('[data-close]').onclick = () => panel.close()
  panel.onclose = () => panel.remove()
  document.body.append(panel)
  panel.showModal()
}
