import { labels, matches, triggers, asTime, parseTime, validSwitches } from './conditions.js'
import { installed } from './packs.js'
import { slots } from './workspace.js'

// The automatic choice is temporary. Only an explicit choice changes the
// normal preset to return to when no condition is true.
export function sceneWorkspace(base, { context, busy, apply, notify }) {
  let automatic,
    hold,
    scope = base.describe?.().epoch,
    followed,
    started = false,
    lastMatch,
    timer
  let rulesOnPage = {},
    boxes = {},
    hadHidden = false
  const currentIndex = () => followed?.slot ?? automatic ?? base.state.active
  const emit = (automatic) => {
    if (typeof window !== 'undefined')
      window.dispatchEvent(
        new CustomEvent('xiyu:scene-changed', { detail: { slot: currentIndex(), automatic } }),
      )
  }
  function followScene(slot) {
    if (![0, 1, 2].includes(slot)) return false
    followed = { slot, match: token(selectedRule(context())) }
    return true
  }
  const current = (index = currentIndex()) => base.current(index)
  const state = new Proxy(base.state, {
    get(target, key) {
      return key === 'active' ? currentIndex() : target[key]
    },
  })
  const selectedRule = (ctx) =>
    installed('designer') && base.state.switches?.find((r) => matches(r.when, ctx, r.start, r.end))
  const token = (r) => r && [r.when, r.start, r.end, r.slot].join('/')
  function menu() {
    const rule = selectedRule(context())
    return { defaultSlot: base.state.active, held: !!hold && hold === token(rule), rule }
  }
  function edit(patch) {
    return base.edit(patch, currentIndex())
  }
  function update(patch) {
    if ('switches' in patch && !validSwitches(patch.switches)) return false
    if (!base.update(patch)) return false
    if ('active' in patch) {
      automatic = undefined
      followed = undefined
      hold = token(selectedRule(context()))
      emit(false)
    }
    if ('switches' in patch) {
      hold = undefined
      followed = undefined
      schedule()
    }
    return true
  }
  function resetScreen() {
    scope = base.describe?.().epoch
    automatic = undefined
    hold = undefined
    followed = undefined
    schedule()
  }
  function evaluate() {
    if (busy()) return
    if (scope !== base.describe?.().epoch) resetScreen()
    const match = selectedRule(context())
    if (hold !== token(match)) hold = undefined
    const before = currentIndex()
    if (followed && followed.match !== token(match)) followed = undefined
    automatic = hold ? undefined : match?.slot
    if (currentIndex() === before) return
    apply()
    emit(true)
    notify(
      (match ? labels[match.when] + ' · 已切换到' : '已回到') + '「' + slots[currentIndex()] + '」',
    )
  }
  // The editor always shows everything, including cards outside the current time
  // range. A preview uses the uncommitted form values. Never unmount live content.
  function visibility(forms, layout) {
    if (!installed('designer')) return
    rulesOnPage = forms || {}
    boxes = layout
    const any = Object.values(rulesOnPage).some((form) => form.visibleWhen)
    schedule(any)
    if (!any && !hadHidden) {
      lastMatch = null
      return
    }
    lastMatch = any
    paintVisibility()
  }
  function paintVisibility() {
    const root = document.getElementById('desktop')
    if (!root) return
    const editing = document.body.classList.contains('arranging')
    const visibleAll = editing && !document.body.classList.contains('board-preview')
    const hide = new Set()
    if (!visibleAll && lastMatch) {
      const ctx = context()
      for (const [id, form] of Object.entries(rulesOnPage)) {
        if (
          boxes[id] &&
          form.visibleWhen &&
          !matches(form.visibleWhen, ctx, form.fromMinute, form.toMinute)
        )
          hide.add(id)
      }
    }
    // Leave a field available until the user finishes typing.
    const active = document.activeElement
    if (active?.matches('input,textarea,[contenteditable=true]'))
      hide.delete(active.closest('[data-widget]')?.dataset.widget)
    for (const el of root.querySelectorAll('[data-widget],[data-surface]')) {
      const id = el.dataset.widget || el.dataset.surface
      el.toggleAttribute('data-condition-off', hide.has(id))
    }
    const rescue = document.getElementById('widget-rescue')
    if (rescue && root.classList.contains('freeboard'))
      rescue.hidden = editing || (!!boxes.controls && !hide.has('controls'))
    hadHidden = hide.size > 0
  }
  function tick() {
    if (document.hidden) return
    if (base.state.switches?.length || automatic !== undefined || hold) evaluate()
    if (lastMatch || hadHidden) paintVisibility()
    schedule()
  }
  function schedule(hasConditions = lastMatch) {
    if (!started) return
    const need = !!(hasConditions || automatic !== undefined || hold || base.state.switches?.length)
    if (need && !timer) timer = setInterval(tick, 1200)
    else if (!need && timer) {
      clearInterval(timer)
      timer = null
    }
  }
  function startScenes() {
    if (!installed('designer')) return
    started = true
    evaluate()
    schedule()
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener(
      'pagehide',
      () => {
        clearInterval(timer)
        window.removeEventListener('focus', tick)
        document.removeEventListener('visibilitychange', tick)
      },
      { once: true },
    )
  }
  return {
    ...base,
    state,
    current,
    update,
    edit,
    evaluate,
    followScene,
    resetScreen,
    visibility,
    startScenes,
    sceneStatus: menu,
  }
}

// All captions originate in the built-in lists and all values are validated locally.
export function scenePanel(el, prefs, notify) {
  let list = structuredClone(prefs.state.switches || [])
  const options = (keys, selected, name) =>
    keys
      .map(
        (k) =>
          '<option value="' +
          k +
          '" ' +
          (selected === k ? 'selected' : '') +
          '>' +
          name(k) +
          '</option>',
      )
      .join('')
  const button = (key, title, text, disabled) =>
    '<button type="button" data-scene-command="' +
    key +
    '" title="' +
    title +
    '" aria-label="' +
    title +
    '" ' +
    (disabled ? 'disabled' : '') +
    '>' +
    text +
    '</button>'
  function row(rule, i) {
    const time = rule.when === 'time'
    return (
      '<article data-scene-index="' +
      i +
      '"><div><span>' +
      String(i + 1).padStart(2, '0') +
      '</span><select aria-label="触发条件" data-scene-field="when">' +
      options(triggers, rule.when, (k) => labels[k]) +
      '</select> → <select aria-label="目标方案" data-scene-field="slot">' +
      options([0, 1, 2], rule.slot, (k) => slots[k]) +
      '</select></div><div class="sc-adjust">' +
      (time
        ? '<input type="time" aria-label="开始时间" data-scene-field="start" value="' +
          asTime(rule.start) +
          '"> 至 <input type="time" aria-label="结束时间" data-scene-field="end" value="' +
          asTime(rule.end) +
          '">'
        : '<small>条件满足时生效</small>') +
      '<i></i>' +
      button('up', '优先级升高', '↑', i === 0) +
      button('down', '优先级降低', '↓', i === list.length - 1) +
      button('remove', '删除规则', '移除') +
      '</div></article>'
    )
  }
  function paint() {
    const info = prefs.describe?.(),
      status = prefs.sceneStatus()
    el.innerHTML =
      '<div class="sc-status"><div><b data-monitor></b><small data-screen-detail></small></div><span>当前 · ' +
      slots[prefs.state.active] +
      '</span></div>' +
      '<div class="sc-heading"><h3>自动切换布局</h3>' +
      button('add', '添加切换规则', '＋ 添加规则', list.length >= 6) +
      '</div>' +
      '<p>按顺序匹配第一条规则，条件结束后回到「' +
      slots[status.defaultSlot] +
      '」。手动切换优先到本次条件结束。时间可跨午夜。</p>' +
      (status.held
        ? '<div class="sc-resume">当前优先使用手动选择。' +
          button('resume', '恢复自动切换', '恢复自动切换') +
          '</div>'
        : '') +
      (list.length
        ? list.map(row).join('')
        : '<div class="sc-empty"><b>尚未设置规则</b><p>试试夜间切换为专注方案，或在执行任务时切到项目方案。</p>' +
          button('example', '添加夜间专注规则', '添加夜间专注') +
          '</div>') +
      '<small class="sc-tip">修改即时保存，退出设置后生效。编辑布局或输入内容时会暂缓自动切换。' +
      (info ? '可在组件库或 Windows 托盘开启「跨屏工作台」。' : '') +
      '</small>'
    el.querySelector('[data-monitor]').textContent = info?.name || '当前工作台'
    el.querySelector('[data-screen-detail]').textContent = info?.details || '通用布局 · 本地保存'
  }
  function commit(next, focus) {
    if (!validSwitches(next)) {
      notify('请设置两个不同的有效时间。')
      paint()
      return
    }
    if (!prefs.update({ switches: next })) {
      paint()
      return
    }
    list = next
    paint()
    if (focus !== undefined) el.querySelector('[data-scene-index="' + focus + '"] select')?.focus()
  }
  el.onchange = (e) => {
    const key = e.target.dataset.sceneField
    if (!key) return
    const i = +e.target.closest('article').dataset.sceneIndex
    const next = structuredClone(list),
      value = e.target.value
    next[i][key] = key === 'slot' ? Number(value) : key === 'when' ? value : parseTime(value)
    commit(next)
  }
  el.onclick = (e) => {
    const command = e.target.closest('[data-scene-command]')?.dataset.sceneCommand
    if (!command) return
    e.stopPropagation()
    const next = list.slice(),
      i = Number(e.target.closest('article')?.dataset.sceneIndex)
    if (command === 'add' || command === 'example') {
      next.push({ when: command === 'example' ? 'night' : 'time', slot: 1, start: 540, end: 1080 })
      return commit(next, next.length - 1)
    }
    if (command === 'remove') next.splice(i, 1)
    if (command === 'up' || command === 'down') {
      const j = i + (command === 'up' ? -1 : 1)
      ;[next[i], next[j]] = [next[j], next[i]]
    }
    commit(next)
  }
  paint()
}
