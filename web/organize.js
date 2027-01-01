import * as activity from './modules.js'
activity.registerCalls?.('organizer')
function fileSize(size) {
  let unit = 0
  while (size >= 1024 && unit < 4) {
    unit++
    size /= 1024
  }
  return (
    size.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) +
    ' ' +
    ['B', 'KB', 'MB', 'GB', 'TB'][unit]
  )
}

function checkGroup(node, selected, count) {
  node.indeterminate = selected > 0 && selected < count
  node.checked = selected === count
}

export async function openOrganizer({ modal, openLibrary, request, icon, esc, notify }) {
  modal('整理桌面', '<div id="organizer"></div>')
  const panel = document.getElementById('organizer')
  const $ = (query) => panel.querySelector(query)
  const back = !openLibrary
    ? ''
    : `<button class="textbtn" data-org="library">${icon('back', 17)}应用库</button>`
  const refresh = `<button class="textbtn" data-org="refresh">${icon('reset', 17)}刷新预览</button>`
  let plan, groups, boxes
  let busy = false

  function loading(message) {
    busy = true
    panel.innerHTML = `<div class="org-message" role="status">${icon('clock', 27)}${message}</div>`
  }

  function error(message) {
    if (!panel.isConnected) return notify(message)
    panel.innerHTML = `<div class="org-message org-warning" role="alert">${icon('alert', 27)}${esc(message)}</div>
      <div class="org-footer row sb">${back}${refresh}</div>`
    busy = false
  }

  function syncSelection(...args) {
    return activity.measuring
      ? activity.measure('organizer', syncSelectionNow, args)
      : syncSelectionNow(...args)
  }
  function syncSelectionNow() {
    let count = 0,
      bytes = 0
    for (const [i, indexes] of groups.entries()) {
      let checked = 0
      for (const index of indexes) {
        if (!boxes[index].checked) continue
        bytes += plan.files[index].size
        checked++
      }
      count += checked
      checkGroup($('[data-group-index="' + i + '"]'), checked, indexes.length)
      $('[data-group-count="' + i + '"]').textContent = checked + ' / ' + indexes.length
    }
    checkGroup($('[data-all]'), count, plan.files.length)
    $('[data-org="summary"]').textContent =
      '已选 ' + count + ' / ' + plan.files.length + ' 个文件 · ' + fileSize(bytes)
    const apply = $('[data-org="apply"]')
    apply.disabled = count === 0
    apply.textContent = count ? '移动 ' + count + ' 个文件' : '请选择文件'
  }

  function list(...args) {
    return activity.measuring ? activity.measure('organizer', listNow, args) : listNow(...args)
  }
  function listNow() {
    const byCategory = new Map()
    plan.files.forEach(({ category }, index) => {
      if (!byCategory.has(category)) byCategory.set(category, [])
      byCategory.get(category).push(index)
    })
    groups = Array.from(byCategory.values())
    const sections = groups
      .map((indexes, i) => {
        const category = esc(plan.files[indexes[0]].category)
        const rows = indexes
          .map((index) => {
            const file = plan.files[index]
            const name = esc(file.name)
            return `<label class="org-file row" title="桌面\\汐屿整理\\${category}\\${name}">
          <input type="checkbox" data-file-index="${index}" checked>
          ${icon('doc', 17)}<bdi>${name}</bdi><span class="small muted">${fileSize(file.size)}</span>
        </label>`
          })
          .join('')
        return `<div role="group" aria-label="${category}">
        <label class="org-group row"><input type="checkbox" data-group-index="${i}" checked>
          ${icon('folder', 18)}<strong>${category}</strong><span class="grow"></span><span class="small muted" data-group-count="${i}"></span>
        </label>${rows}
      </div>`
      })
      .join('')
    return `<div class="row sb org-toolbar">
        <label class="row"><input type="checkbox" data-all checked>全选</label>
        <span class="grow muted small" data-org="summary" aria-live="polite"></span>${refresh}
      </div><div class="org-list">${sections}</div>`
  }

  async function preview(result = '', partial = false) {
    loading('正在读取桌面文件列表…')
    try {
      plan = await request('organize.preview')
      if (!panel.isConnected) return
      const hasFiles = plan.files.length > 0
      const undo = plan.undo
        ? `<button class="btn" data-org="undo">${icon('history', 18)}撤销上次整理（${esc(plan.undo.count)}）</button>`
        : ''
      const apply = hasFiles ? '<button class="btn cta" data-org="apply" disabled></button>' : ''
      panel.innerHTML = `<div class="org-target row">
        <span>${icon('folder', 25)}</span><div><strong>桌面　›　汐屿整理　›　分类文件夹</strong>
        <p class="muted small">按文件类型移动，保留原文件名。同名跳过，预览有效期 15 分钟。</p></div>
      </div>
      ${result ? '<div class="org-result row' + (partial ? ' partial' : '') + '" role="status">' + icon(partial ? 'alert' : 'check', 17) + esc(result) + '</div>' : ''}
      ${hasFiles ? list() : '<div class="org-message">' + icon('check', 26) + '当前桌面没有可整理的文件。' + refresh + '</div>'}
      <div class="org-safety row small muted">${icon('shield', 17)}仅整理桌面顶层文件，保留文件夹、快捷方式和系统文件。<span class="grow"></span>预览未纳入 ${esc(plan.skipped)} 项</div>
      <div class="org-footer row">${back}<span class="grow"></span>${undo}${apply}</div>`
      if (hasFiles) {
        boxes = []
        for (const box of panel.querySelectorAll('[data-file-index]')) {
          // A second click after a move must not select the files left behind.
          box.checked = !result
          boxes[box.dataset.fileIndex] = box
        }
        syncSelection()
      }
      busy = false
    } catch {
      error((result ? result + '。' : '') + '无法读取桌面预览，请检查访问权限后刷新。')
    }
  }

  async function move(undo) {
    const params = undo
      ? { token: plan.undo.token }
      : {
          token: plan.token,
          ids: plan.files.filter((_, i) => boxes[i].checked).map((file) => file.id),
        }
    if (!undo && !params.ids.length) return
    loading(undo ? '正在将文件移回桌面…' : '正在按分类移动文件…')
    try {
      const result = await request(undo ? 'organize.undo' : 'organize.apply', params)
      let report = (undo ? '已还原 ' : '已移动 ') + result.moved + ' 个文件'
      if (result.skipped)
        report += '，跳过 ' + result.skipped + ' 个文件。请检查重名、占用或文件变更。'
      if (!panel.isConnected) return notify(report)
      await preview(report, result.skipped > 0)
    } catch {
      error('操作未完成。请刷新预览，核对桌面文件与上次整理记录。')
    }
  }

  panel.addEventListener('change', (e) => {
    if (busy || !e.target.matches('input[type=checkbox]')) return
    const input = e.target
    if (input.hasAttribute('data-all')) {
      for (const box of boxes) box.checked = input.checked
    } else if (input.hasAttribute('data-group-index')) {
      for (const index of groups[input.dataset.groupIndex]) boxes[index].checked = input.checked
    }
    syncSelection()
  })
  panel.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-org]')
    if (!button || busy || button.disabled) return
    e.stopPropagation()
    switch (button.dataset.org) {
      case 'library':
        openLibrary?.()
        break
      case 'refresh':
        void preview()
        break
      case 'apply':
        void move(false)
        break
      case 'undo':
        void move(true)
        break
    }
  })
  await preview()
}
