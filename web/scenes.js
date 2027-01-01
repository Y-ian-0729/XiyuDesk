import { labels, matches, validSwitches } from './conditions.js'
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
    installed('scenes') && base.state.switches?.find((r) => matches(r.when, ctx, r.start, r.end))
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
  const hasSwitches = () => installed('scenes') && base.state.switches?.length
  function tick() {
    if (document.hidden) return
    if (hasSwitches() || automatic !== undefined || hold) evaluate()
    if (lastMatch || hadHidden) paintVisibility()
    schedule()
  }
  function schedule(hasConditions = lastMatch) {
    if (!started) return
    const need = !!(hasConditions || automatic !== undefined || hold || hasSwitches())
    if (need && !timer) timer = setInterval(tick, 1200)
    else if (!need && timer) {
      clearInterval(timer)
      timer = null
    }
  }
  function startScenes() {
    if (!installed('designer')) {
      lastMatch = null
      hadHidden = false
      document
        .querySelectorAll('[data-condition-off]')
        .forEach((el) => el.removeAttribute('data-condition-off'))
    }
    if (!installed('scenes') && automatic !== undefined) {
      automatic = undefined
      hold = undefined
      apply()
    }
    if (!installed('designer') && !installed('scenes')) {
      stopScenes()
      return
    }
    if (started) {
      schedule()
      return
    }
    started = true
    evaluate()
    schedule()
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('pagehide', stopScenes, { once: true })
  }
  function stopScenes() {
    started = false
    clearInterval(timer)
    timer = null
    window.removeEventListener('pagehide', stopScenes)
    window.removeEventListener('focus', tick)
    document.removeEventListener('visibilitychange', tick)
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
