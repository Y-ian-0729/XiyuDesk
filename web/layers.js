// Back to front. Legacy pages without explicit levels start in their normal
// stacking order. New items join at the top once ordering has been customized.
export function layerOrder(items, forms) {
  const rank = { side: 2, header: 3, composer: 4, controls: 6, dock: 6 }
  const ids = items.map((p) => p.id)
  const explicit = ids.some((id) => forms[id]?.level)
  const weight = (id) => (explicit ? (forms[id]?.level ?? 48) : rank[id] || 1)
  return ids.sort((a, b) => weight(a) - weight(b))
}
export function reordered(order, ids, action, target) {
  const chosen = new Set(ids)
  const keep = (id) => chosen.has(id)
  if (action === 'above' || action === 'below') {
    if (chosen.has(target) || !order.includes(target)) return order
    const rest = order.filter((id) => !keep(id))
    rest.splice(rest.indexOf(target) + Number(action === 'above'), 0, ...order.filter(keep))
    return rest
  }
  if (action === 'front' || action === 'back') {
    return [...order].sort(
      (a, b) => (Number(keep(a)) - Number(keep(b))) * (action === 'front' ? 1 : -1),
    )
  }
  if (action !== 'up' && action !== 'down') return order
  const next = [...order],
    dir = action === 'up' ? 1 : -1
  for (let i = dir === 1 ? next.length - 2 : 1; i >= 0 && i < next.length; i -= dir)
    if (keep(next[i]) && !keep(next[i + dir])) [next[i], next[i + dir]] = [next[i + dir], next[i]]
  return next
}
// Paths run from the innermost group to the root. Old one-level groups
// remain unchanged on disk. Identifiers are local to a single page.
export const groupPath = (form) => (form?.group ? [form.group, ...(form.parents ?? [])] : [])
export const inScope = (form, scope) => !scope || groupPath(form).includes(scope)
export function unitKey(form, scope) {
  if (!scope) return form?.parents?.at(-1) ?? form?.group
  const path = groupPath(form)
  const i = path.indexOf(scope)
  return i < 0 ? path.at(-1) : path[i - 1]
}
export function expandGroups(ids, order, forms, scope) {
  const groups = new Set(ids.map((id) => unitKey(forms[id], scope)).filter(Boolean))
  const pick = new Set(ids)
  return order.filter((id) => pick.has(id) || groups.has(unitKey(forms[id], scope)))
}
function writePath(forms, id, [group, ...parents]) {
  const form = { ...forms[id] }
  if (group) form.group = group
  else delete form.group
  if (parents.length) form.parents = parents
  else delete form.parents
  if (Object.keys(form).length) forms[id] = form
  else delete forms[id]
}
// Every group must have a single parent, and at least two direct children.
// Removing local widgets during export can leave multiple nested singletons.
// Flatten only those wrappers and preserve valid subgroups and style fields.
export function cleanGroups(forms) {
  const children = new Map(),
    parent = new Map()
  let valid = true
  for (const [id, form] of Object.entries(forms)) {
    if (form.parents && (!form.group || !Array.isArray(form.parents) || !form.parents.length)) {
      valid = false
      break
    }
    const path = groupPath(form)
    if (path.length > 8 || new Set(path).size !== path.length) valid = false
    path.forEach((group, i) => {
      const p = path[i + 1]
      if (parent.has(group) && parent.get(group) !== p) valid = false
      parent.set(group, p)
      if (!children.has(group)) children.set(group, new Set())
      children.get(group).add(i ? path[i - 1] : id)
    })
  }
  for (const [id, form] of Object.entries(forms)) {
    if (form.group || form.parents)
      writePath(forms, id, valid ? groupPath(form).filter((g) => children.get(g).size > 1) : [])
  }
  return valid
}
export function changeGroup(forms, ids, scope, ungroup = false) {
  const key = (id) => unitKey(forms[id], scope)
  const selected = new Set(ids.map((id) => key(id) ?? id))
  if (ids.some((id) => !inScope(forms[id], scope))) return { error: '请选择同一层级下的组件。' }
  const next = { ...forms }
  const members = [
    ...new Set([...ids, ...Object.keys(forms).filter((id) => selected.has(key(id)))]),
  ]
  let newKey = 1
  if (!ungroup) {
    if (selected.size < 2) return { error: '请选择至少两个组件或组合。' }
    if (
      scope &&
      !Object.keys(forms).some((id) => inScope(forms[id], scope) && !members.includes(id))
    )
      return { error: '已经选中本组全部成员，无需重复组合。' }
    if (members.some((id) => groupPath(forms[id]).length >= 8))
      return { error: '组合最多嵌套八层。' }
    const used = new Set(Object.values(forms).flatMap(groupPath))
    while (used.has(newKey)) newKey++
    if (newKey > 47) return { error: '本页组合数量已达上限。' }
  } else if (!ids.some(key)) return { error: '请选择需要解开的组合。' }
  for (const id of members) {
    const path = groupPath(forms[id])
    const end = scope ? path.indexOf(scope) : path.length
    if (ungroup) {
      if (!end) continue
      path.splice(end - 1, 1)
    } else path.splice(end, 0, newKey)
    writePath(next, id, path)
  }
  return { forms: next }
}
export function groupOrder(order, ids, action, target, forms, scope) {
  if (!scope) return reordered(order, ids, action, target)
  const active = order.filter((id) => inScope(forms[id], scope))
  const next = reordered(active, ids, action, target)
  let i = 0
  return order.map((id) => (inScope(forms[id], scope) ? next[i++] : id))
}
const strokes = {
  layers: 'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  group: 'M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5M8 8h8v8H8Z',
  ungroup: 'M4 4h6v6H4ZM14 14h6v6h-6ZM15 4h5v5M4 15v5h5',
  lock: 'M5 10H19V21H5ZM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  unlock: 'M5 10H19V21H5ZM8 10V7a4 4 0 0 1 8 0M12 14v3',
  left: 'M4 3v18M8 6h12v4H8ZM8 14h7v4H8Z',
  centerX: 'M12 2v4m0 4v4m0 4v4M4 6h16v4H4ZM8 14h8v4H8Z',
  right: 'M20 3v18M4 6h12v4H4ZM9 14h7v4H9Z',
  top: 'M3 4h18M6 8v12h4V8ZM14 8v7h4V8Z',
  centerY: 'M2 12h4m4 0h4m4 0h4M6 4v16h4V4ZM14 8v8h4V8Z',
  bottom: 'M3 20h18M6 4v12h4V4ZM14 9v7h4V9Z',
  distributeX: 'M3 4v16M21 4v16M9 6h6v12H9Z',
  distributeY: 'M4 3h16M4 21h16M6 9h12v6H6Z',
  front: 'M5 4h14M12 20V9m-5 5 5-5 5 5',
  back: 'M5 20h14M12 4v11m-5-5 5 5 5-5',
  up: 'M5 15l7-7 7 7',
  down: 'M5 9l7 7 7-7',
  grip: 'M9 6v1m6-1v1M9 12v1m6-1v1M9 18v1m6-1v1',
  x: 'M6 6l12 12M18 6 6 18',
}
export function glyph(key, size = 16) {
  return (
    '<svg aria-hidden="true" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
    (key === 'grip' ? 3 : 1.65) +
    '" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    strokes[key] +
    '"/></svg>'
  )
}
const button = (key, label, text = '', image = key) =>
  '<button type="button" data-layer-action="' +
  key +
  '" title="' +
  label +
  '" aria-label="' +
  label +
  '">' +
  (strokes[image] ? glyph(image) : '') +
  text +
  '</button>'
const operations = [
  ['left', '左对齐'],
  ['centerX', '水平居中'],
  ['right', '右对齐'],
  ['top', '顶端对齐'],
  ['centerY', '垂直居中'],
  ['bottom', '底端对齐'],
]
const stack = [
  ['front', '置顶'],
  ['up', '上移一层'],
  ['down', '下移一层'],
  ['back', '置底'],
]
export function layerPanel({ command, select, describe }) {
  const panel = document.createElement('aside')
  panel.id = 'board-layers'
  panel.setAttribute('aria-label', '图层与排列')
  panel.hidden = true
  panel.innerHTML = `
  <header><div><b>${glyph('layers', 18)}图层与排列</b><small data-display></small></div>${button('close', '关闭图层面板', '', 'x')}</header>
  <div class="ly-arrange">
    <div class="ly-line"><strong></strong>${button('multi', '连续点选多个组件', '多选')}${button('all', '选择全部组件 (Ctrl + A)', '全选')}</div>
    <div class="ly-tools">${button('group', '组合 (Ctrl + G)', '组合')}${button('ungroup', '解组 (Ctrl + Shift + G)', '解组')}${button('lock', '锁定位置 (K)', '锁定')}</div>
    <div class="ly-tools ly-align">${operations.map(([k, v]) => button(k, v)).join('')}</div>
    <div class="ly-tools">${button('distributeX', '保持两端，水平均分间距', '水平等距')}${button('distributeY', '保持两端，垂直均分间距', '垂直等距')}</div>
    <div class="ly-tools">${button('width', '以主项为准统一宽度', '同宽')}${button('height', '以主项为准统一高度', '同高')}${button('size', '以主项为准统一尺寸', '同尺寸')}</div>
    <div class="ly-hint" role="status"></div>
  </div>
  <div class="ly-line ly-order"><b>图层</b>${button('leave', '返回上一层组合', '↑ 返回')}${button('enter', '进入选中组，单独编辑内部组件或子组', '进入组')}${stack.map(([k, v]) => button(k, v)).join('')}</div>
  <div class="ly-list" role="group" aria-label="从前到后排列"></div>
  <footer>拖动图层调序　·　按住 Alt 暂停吸附</footer>`
  const $ = (s) => panel.querySelector(s)
  const api = (k) => $('[data-layer-action="' + k + '"]')
  const list = $('.ly-list')
  let previous, dragging
  const clear = () => {
    for (const el of list.querySelectorAll('[data-drop]')) delete el.dataset.drop
  }
  list.ondragstart = (e) => {
    const row = e.target.closest('[data-row]')
    if (!row) return
    dragging = row.dataset.row
    e.dataTransfer.setData('text/plain', dragging)
    e.dataTransfer.effectAllowed = 'move'
  }
  list.ondragover = (e) => {
    if (!dragging) return
    const row = e.target.closest('[data-row]')
    clear()
    if (!row || row.dataset.row === dragging) return
    e.preventDefault()
    const r = row.getBoundingClientRect()
    row.dataset.drop = e.clientY < r.top + r.height / 2 ? 'above' : 'below'
  }
  list.ondrop = (e) => {
    const row = e.target.closest('[data-drop]')
    if (row && dragging) {
      e.preventDefault()
      command(row.dataset.drop, row.dataset.row, dragging)
    }
    dragging = null
    clear()
  }
  list.ondragend = () => {
    dragging = null
    clear()
  }
  panel.onclick = (e) => {
    const act = e.target.closest('[data-layer-action]')?.dataset.layerAction
    if (act) return command(act)
    const el = e.target.closest('[data-row]')
    if (!el) return
    if (e.target.closest('[data-pin]')) command('pin', el.dataset.row)
    else select(el.dataset.row, e.shiftKey || e.ctrlKey || e.metaKey)
  }
  function message(text) {
    $('.ly-hint').textContent = text
  }
  function update({ ids, primary, order, forms, items, multi, scope }) {
    if (panel.hidden) return
    const screen = describe?.()
    $('[data-display]').textContent = screen
      ? screen.name + ' · ' + screen.details
      : '当前页面 · 随方案保存'
    const selected = new Set(ids),
      locked = ids.some((id) => forms[id]?.locked)
    const n = ids.length,
      units = new Set(ids.map((id) => unitKey(forms[id], scope) ?? id)).size,
      grouped = units < n
    const name = items.find((item) => item.id === primary)?.name
    const data = JSON.stringify([
      ids,
      primary,
      multi,
      order,
      scope,
      items.map((p) => [p.name, forms[p.id]?.locked, forms[p.id]?.group, forms[p.id]?.parents]),
    ])
    if (data === previous) return
    previous = data
    const available = scope ? order.filter((id) => inScope(forms[id], scope)).length : items.length
    $('.ly-line strong').textContent =
      (scope ? '组 ' + scope + ' · ' : '') + '已选 ' + n + ' / ' + available
    api('enter').disabled = !grouped || units !== 1
    api('leave').hidden = !scope
    api('multi').setAttribute('aria-pressed', String(multi))
    api('all').disabled = !items.length
    api('group').disabled = units < 2 || (!!scope && n === available)
    api('ungroup').disabled = !grouped
    api('lock').disabled = !n
    api('lock').innerHTML = locked ? glyph('unlock') + '解锁' : glyph('lock') + '锁定'
    api('lock').title = locked ? '解锁位置 (K)' : '锁定位置 (K)'
    api('lock').setAttribute('aria-label', api('lock').title)
    for (const [id] of operations) api(id).disabled = locked || units < 2
    for (const key of ['distributeX', 'distributeY']) api(key).disabled = locked || units < 3
    for (const key of ['width', 'height', 'size']) api(key).disabled = locked || grouped || n < 2
    for (const [key] of stack)
      api(key).disabled =
        !n || groupOrder(order, ids, key, undefined, forms, scope).every((id, i) => order[i] === id)
    message(
      locked
        ? '位置已锁定，可调整图层、材质和透明度。'
        : n < 2
          ? '选中两项可对齐，三项及以上可等距分布。'
          : grouped
            ? units === 1
              ? '进入组可单独调整成员。解组只拆开当前一层。'
              : '对齐按组计算。再次组合可保留各子组。'
            : '以「' + name + '」为主项统一尺寸。',
    )
    const names = new Map(items.map((p) => [p.id, p.name]))
    const rows = new Map([...list.children].map((row) => [row.dataset.row, row]))
    let index = 0
    for (const id of [...order].reverse()) {
      const row = rows.get(id) || document.createElement('div')
      if (!rows.has(id)) {
        row.dataset.row = id
        row.draggable = true
        row.innerHTML =
          glyph('grip', 14) +
          '<button type="button" data-pick><span></span><small></small></button><button type="button" data-pin></button>'
      }
      rows.delete(id)
      const pick = row.querySelector('[data-pick]'),
        pin = row.querySelector('[data-pin]')
      const path = groupPath(forms[id]).reverse()
      const group = unitKey(forms[id], scope)
      row.toggleAttribute('data-outside', !inScope(forms[id], scope))
      row.style.setProperty('--depth', Math.min(path.length, 5))
      if (path.length) row.dataset.path = path.join('/')
      else delete row.dataset.path
      row.toggleAttribute('data-selected', selected.has(id))
      row.toggleAttribute('data-lead', id === primary)
      pick.setAttribute('aria-pressed', String(selected.has(id)))
      pick.querySelector('span').textContent = names.get(id)
      pick.title = [names.get(id), ...path.map((k) => '组 ' + k)].join(' · ')
      pick.querySelector('small').textContent = [
        id === primary ? '主项' : '',
        path.length
          ? '组 ' +
            (path.length > 4 ? path[0] + ' › … › ' + path.slice(-2).join(' › ') : path.join(' › '))
          : '',
      ]
        .filter(Boolean)
        .join(' · ')
      const pinned = !!forms[id]?.locked
      pin.innerHTML = glyph(pinned ? 'lock' : 'unlock', 15)
      pin.setAttribute('aria-pressed', String(pinned))
      pin.title = (pinned ? '解锁' : '锁定') + (group ? '整组' : '') + '位置 · ' + names.get(id)
      pin.setAttribute('aria-label', pin.title)
      if (row !== list.children[index]) list.insertBefore(row, list.children[index] || null)
      index++
    }
    for (const row of rows.values()) row.remove()
  }
  return { panel, update, message }
}
