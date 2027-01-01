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
