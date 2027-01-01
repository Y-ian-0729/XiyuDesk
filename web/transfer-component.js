import * as activity from './modules.js'
activity.registerCalls?.('crossScreen')
import { layoutFields, localComponent } from './workspace.js'
import { groupPath } from './layers.js'

const own = (o, k) => Object.hasOwn(o, k)
const object = (v) => v && typeof v === 'object' && !Array.isArray(v)
const token = (v) => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v)
const limit = 47
const ttl = 5 * 60 * 1000
const channelName = 'xiyu.layout-tools.v1'
const entries = (ids, fn) => Object.fromEntries(ids.map((id) => [id, fn(id)]))

// Frames are integer fractions of the destination workspace. Every sender and
// receiver uses the same strict layout whitelist as imported themes.
export function packet(value) {
  if (!object(value) || !object(value.frames) || !object(value.forms)) return null
  const ids = Object.keys(value.frames)
  if (
    !ids.length ||
    ids.length > limit ||
    ids.some((id) => !value.frames[id] || localComponent(id) || id.startsWith('ext'))
  )
    return null
  if (Object.keys(value.forms).some((k) => !own(value.frames, k))) return null
  const safe = layoutFields({ frames: { home: value.frames }, forms: { home: value.forms } })
  if (!safe) return null
  const forms = safe.forms.home || {}
  for (const form of Object.values(forms)) {
    delete form.level
    delete form.locked
  }
  return { frames: safe.frames.home, forms }
}
function selection(port, move = false) {
  if (!port?.ids?.length) throw Error('请先选中要传送的组件。')
  const { ids, forms, frames } = port
  if (move && ids.some((id) => forms[id]?.locked)) throw Error('请先解锁，再移动到其他屏幕。')
  const clip = packet({
    frames: entries(ids, (id) => frames[id]),
    forms: entries(ids, (id) => forms[id] || {}),
  })
  if (!clip) throw Error('只支持内置组件。请取消选择本机软件或扩展。')
  return clip
}

// Never merge a transferred group into a group that happens to have the
// same number on the destination. Reject whole selections on any conflict.
export function planTransfer(port, input) {
  if (!port?.frames) throw Error('请先打开布局编辑并结束当前操作。')
  const clip = packet(input)
  if (!clip) throw Error('暂不支持这份组件布局。')
  const ids = Object.keys(clip.frames)
  const used = new Set(Object.values(port.forms).flatMap(groupPath))
  const remap = new Map()
  let next = 1
  const allocate = (k) => {
    if (!remap.has(k)) {
      while (used.has(next)) next++
      if (next > limit) throw Error('当前页面的组合数量已满。')
      remap.set(k, next++)
    }
    return remap.get(k)
  }
  const replace = []
  for (const id of ids) {
    if (!own(port.frames, id)) throw Error('目标页面不支持此选区，请切换到对应页面。')
    const form = port.forms[id],
      name = port.names[id]
    if (form?.locked) throw Error('目标的「' + name + '」已锁定，未替换。')
    if (form?.group) throw Error('目标的「' + name + '」在组合内，请先解组。')
    if (port.frames[id]) replace.push(id)
    const dest = (clip.forms[id] ??= {})
    if (form?.level) dest.level = form.level
    const path = groupPath(dest).map(allocate)
    if (path.length) dest.group = path[0]
    if (path.length > 1) dest.parents = path.slice(1)
  }
  return { clip, replace }
}

function signature(port, ids) {
  if (!port?.frames || ids.some((id) => !port.frames[id])) return null
  return JSON.stringify(ids.map((id) => [id, port.frames[id], port.forms[id] || {}]))
}
function locationInfo() {
  const dx = Math.max(0, Math.round((outerWidth - innerWidth) / 2))
  return [
    window.screenX + dx,
    window.screenY + Math.max(0, outerHeight - innerHeight - dx),
    innerWidth,
    innerHeight,
  ]
}
function usablePeer(data) {
  return (
    typeof data.name === 'string' &&
    data.name.length <= 32 &&
    typeof data.multi === 'boolean' &&
    Array.isArray(data.bounds) &&
    data.bounds.length === 4 &&
    data.bounds.every(Number.isFinite)
  )
}
export function locateReceiver(peers, event) {
  if (
    event.clientX >= 0 &&
    event.clientX < innerWidth &&
    event.clientY >= 0 &&
    event.clientY < innerHeight
  )
    return null
  const matches = [...peers.values()].filter(
    ({ bounds: [x, y, w, h] }) =>
      event.screenX >= x && event.screenX < x + w && event.screenY >= y && event.screenY < y + h,
  )
  return matches.length === 1 ? matches[0].from : null
}
export function mount({ getCanvas, prefs, panel, editLayout }) {
  if (panel) {
    const native = prefs.describe?.().multi
    panel.innerHTML = `<div class="transfer-steps">
      <section><b>01</b><div>在两块屏幕上进入布局编辑<small>在当前屏幕选中要传送的组件或组合。</small></div></section>
      <section><b>02</b><div>${native ? '拖向另一块屏幕，或在左下角选择「跨屏」' : '在另一个窗口粘贴选区'}<small>按 Ctrl + C 复制，再到目标窗口按 Ctrl + V 粘贴。</small></div></section>
      <section><b>03</b><div>${native ? '先在目标屏接收并保存，再保存本屏' : '在目标窗口保存布局'}<small>${native ? '对方取消或保存失败时，源屏幕仍会保留原件。' : '浏览器支持复制。移动原件需使用 Windows 多屏模式。'}</small></div></section>
      <button type="button" class="component-btn" data-edit-layout>打开本屏布局编辑器</button>
      <p class="component-note">仅传送内置组件的布局和外观。应用内剪贴板保留 5 分钟。</p>
    </div>`
    const edit = panel.querySelector('[data-edit-layout]')
    edit.onclick = () => editLayout?.()
  }
  let disposed = false
  const peers = new Map(),
    instance = crypto.randomUUID()
  const port = () => getCanvas()?.editPort?.()
  const info = () => prefs.describe?.()
  const multi = () => info()?.multi === true
  const name = () =>
    info()?.name && info().multi ? info().name : '工作台 ' + instance.slice(0, 4).toUpperCase()
  const address = () => ({ name: name(), multi: multi(), bounds: locationInfo() })
  let channel,
    beat,
    view,
    content,
    label,
    toggle,
    clip,
    proposal,
    waiting,
    receipt,
    hover,
    settling = 0,
    dragOpen = false
  const emit = (type, fields = {}) => channel?.postMessage({ type, from: instance, ...fields })
  const signal = (msg, open = false) => {
    if (!view) return
    label.textContent = msg
    if (open) expand(true)
  }
  const announce = () => {
    if (view) emit('here', address())
  }
  function expand(on) {
    content.hidden = !on
    toggle.setAttribute('aria-expanded', String(on))
  }
  const $ = (s) => view.querySelector(s)
  function redraw(...args) {
    return activity.measuring
      ? activity.measure('crossScreen', redrawNow, args)
      : redrawNow(...args)
  }
  function redrawNow() {
    if (!view) return
    $('[data-tx=paste]').disabled = !clip || Date.now() - clip.time > ttl
    $('[data-tx=abort]').hidden = !waiting
    $('[data-decision]').hidden = !proposal
    if (proposal) {
      $('[data-tx=accept]').textContent = proposal.replace.length
        ? '替换 ' + proposal.replace.length + ' 项并预览'
        : '接收并预览'
    }
    const list = $('[data-destinations]')
    for (const row of list.querySelectorAll('[data-peer]'))
      if (!peers.has(row.dataset.peer)) row.remove()
    for (const { from, name } of peers.values()) {
      let row = list.querySelector('[data-peer="' + from + '"]')
      if (!row) {
        row = document.createElement('button')
        row.type = 'button'
        row.dataset.peer = from
        list.append(row)
      }
      row.textContent = '→ ' + name
      row.disabled = !!waiting || !!proposal || !!receipt
    }
    $('[data-move-hint]').textContent = peers.size
      ? '拖到目标按钮，或点选目标移送。'
      : '请在另一屏进入布局编辑。'
    toggle.textContent = '跨屏' + (peers.size ? ' · ' + peers.size : '')
  }
  function copy() {
    if (proposal || receipt || waiting) return
    const value = selection(port())
    clip = { value, time: Date.now() }
    emit('copy', clip)
    signal(
      '已复制 ' + Object.keys(value.frames).length + ' 项，可在另一屏编辑时按 Ctrl + V。',
      true,
    )
    redraw()
  }
  function paste() {
    if (!clip || Date.now() - clip.time > ttl) throw Error('组件剪贴板为空或已过期，请重新复制。')
    offer(clip.value)
  }
  function offer(input, source) {
    if (waiting || proposal || receipt) throw Error('请先处理当前传送。')
    const current = port(),
      { clip, replace } = planTransfer(current, input)
    const ids = Object.keys(clip.frames)
    const names = ids.map((id) => current.names[id]).join('、')
    proposal = { source, input, replace, review: signatureForReplacement(current, ids) }
    if (!source && !replace.length) return accept()
    signal(
      (source ? '来自 ' + peers.get(source.from).name + ' · ' : '粘贴 · ') +
        names +
        (replace.length
          ? '。目标已有 ' + replace.length + ' 项，确认后替换其布局与外观。'
          : '。仅传送位置和外观。'),
      true,
    )
    redraw()
  }
  // Compare existing cards, including hidden ones, between preview and consent.
  function signatureForReplacement(port, ids) {
    return JSON.stringify(ids.map((id) => [id, port.frames[id] || 0, port.forms[id] || {}]))
  }
  function accept() {
    if (!proposal) return
    const { source, input, review } = proposal
    const current = port()
    const { clip, replace } = planTransfer(current, input)
    const ids = Object.keys(clip.frames)
    if (review !== signatureForReplacement(current, ids)) {
      proposal.review = signatureForReplacement(current, ids)
      proposal.replace = replace
      redraw()
      throw Error('目标组件已发生变化，请重新核对后确认。')
    }
    if (!current.insert(clip)) throw Error('无法添加，请结束当前操作后重试。')
    proposal = null
    if (source) {
      receipt = { ...source, ids, review: signature(port(), ids) }
      signal('已放入预览。请保存目标布局，取消将保留原屏组件。', true)
    } else signal('已粘贴 ' + ids.length + ' 项。可按 Ctrl + Z 撤销。', true)
    redraw()
  }
  function refuse() {
    if (proposal?.source) emit('declined', { to: proposal.source.from, id: proposal.source.id })
    proposal = null
    redraw()
  }
  function send(to) {
    if (!peers.has(to) || waiting || proposal || receipt) return
    const current = port()
    const value = selection(current, true)
    const id = crypto.randomUUID(),
      ids = Object.keys(value.frames)
    const peer = peers.get(to)
    waiting = {
      id,
      to,
      ids,
      review: signature(current, ids),
      move: multi() && peer.multi,
      time: Date.now(),
    }
    emit('offer', { to, id, value })
    signal('已送至 ' + peer.name + '。请在目标屏接收并保存，原件暂时保留。', true)
    redraw()
  }
  function stop() {
    if (!waiting) return
    emit('abort', { to: waiting.to, id: waiting.id })
    waiting = null
    redraw()
  }
  function complete(data) {
    const pending = waiting
    if (!pending || data.from !== pending.to || data.id !== pending.id) return
    waiting = null
    redraw()
    if (data.type !== 'stored') {
      signal('目标屏未保存传送内容，原件已保留。', true)
      return
    }
    if (!pending.move || !data.multi || !multi()) {
      signal('目标已保存。仅独立多屏可移除原件，此窗口已保留原件。', true)
      return
    }
    const current = port()
    if (
      !current?.frames ||
      current.reset ||
      pending.review !== signature(current, pending.ids) ||
      !current.remove(pending.ids)
    ) {
      signal('目标已保存，原选区已变化或正在编辑，已保留原件。', true)
      return
    }
    signal('目标已保存，原件已从本屏预览中移出。请保存本屏或按 Ctrl + Z 撤销。', true)
  }

  function receive({ data }) {
    if (
      !view ||
      !object(data) ||
      !token(data.from) ||
      data.from === instance ||
      ('to' in data && data.to !== instance)
    )
      return
    const { type, from, id } = data
    if (type === 'hello') {
      announce()
      if (clip && Date.now() - clip.time < ttl) emit('copy', { ...clip, to: from })
      return
    }
    if (type === 'copy') {
      if (
        !Number.isSafeInteger(data.time) ||
        data.time > Date.now() + 500 ||
        Date.now() - data.time > ttl ||
        data.time <= (clip?.time ?? 0)
      )
        return
      const value = packet(data.value)
      if (!value) return
      clip = { value, time: data.time }
      redraw()
      if (!proposal && !waiting && !receipt) signal('已收到组件剪贴板，可按 Ctrl + V 粘贴。')
      return
    }
    if (type === 'here' && usablePeer(data)) {
      const old = peers.get(from)
      if (!old && peers.size >= 24) return
      peers.set(from, {
        from,
        name: data.name,
        multi: data.multi,
        bounds: data.bounds,
        time: Date.now(),
      })
      if (!old || old.name !== data.name) redraw()
      return
    }
    if (type === 'bye') {
      peers.delete(from)
      redraw()
      return
    }
    if (!token(id) || data.to !== instance) return
    if (type === 'stored' || type === 'declined') return complete(data)
    if (type === 'offer' && peers.has(from)) {
      try {
        offer(data.value, { from, id })
      } catch (e) {
        emit('declined', { to: from, id })
        if (!proposal && !waiting && !receipt) signal(e.message, true)
      }
    }
    if (type === 'abort') {
      if (proposal?.source?.id === id && proposal.source.from === from) {
        proposal = null
        signal('传送已取消。')
        redraw()
      } else if (receipt?.id === id && receipt.from === from) {
        receipt = null
        signal('来源取消了移动，已放入的组件可在本屏单独撤销。')
      }
    }
  }
  function watch() {
    announce()
    for (const [key, p] of peers) if (Date.now() - p.time > 14000) peers.delete(key)
    if (waiting && Date.now() - waiting.time > 120000) {
      stop()
      signal('传送超时，原件已保留。')
    }
    if (clip && Date.now() - clip.time > ttl) clip = null
    redraw()
  }
  function invoke(fn) {
    try {
      fn()
    } catch (e) {
      signal(e.message, true)
    }
  }
  function click(e) {
    const button = e.target.closest('button')
    if (!button) return
    if (button.dataset.peer) return invoke(() => send(button.dataset.peer))
    switch (button.dataset.tx) {
      case 'toggle':
        return expand(content.hidden)
      case 'copy':
        return invoke(copy)
      case 'paste':
        return invoke(paste)
      case 'accept':
        return invoke(accept)
      case 'refuse':
        refuse()
        return signal('已取消。')
      case 'abort':
        stop()
        return signal('原件已保留。')
    }
  }
  function keys(e) {
    if (
      !view ||
      e.isComposing ||
      e.repeat ||
      e.defaultPrevented ||
      document.body.classList.contains('board-preview') ||
      document.querySelector('dialog[open]')
    )
      return
    if (e.key === 'Escape' && !content.hidden && !port()?.drag) {
      e.preventDefault()
      e.stopPropagation()
      expand(false)
      toggle.focus()
      return
    }
    if (
      !(e.ctrlKey || e.metaKey) ||
      e.altKey ||
      e.shiftKey ||
      e.target.closest?.('input,textarea,[contenteditable=true]')
    )
      return
    const key = e.key.toLowerCase()
    if (!['c', 'v'].includes(key)) return
    e.preventDefault()
    e.stopPropagation()
    invoke(key === 'c' ? copy : paste)
  }
  function drag(e) {
    if (
      !view ||
      !peers.size ||
      waiting ||
      receipt ||
      proposal ||
      !e.target.closest?.('#board-edit') ||
      (!e.buttons && e.type !== 'pointerup')
    )
      return
    const state = port()
    if (state?.drag !== e.pointerId) return
    const hit = document.elementFromPoint(e.clientX, e.clientY)
    if (hit === toggle && content.hidden) {
      dragOpen = true
      expand(true)
    }
    const peer = hit?.closest('#layout-transfer [data-peer]')
    if (hover !== peer) {
      hover?.removeAttribute('data-over')
      hover = peer
      hover?.setAttribute('data-over', '')
    }
    if (e.type !== 'pointerup') return
    const id = peer?.dataset.peer || locateReceiver(peers, e)
    resetDrag()
    if (!id) return
    state.cancelDrag()
    e.preventDefault()
    e.stopPropagation()
    invoke(() => send(id))
  }
  function resetDrag() {
    hover?.removeAttribute('data-over')
    hover = null
    if (dragOpen && view) expand(false)
    dragOpen = false
  }
  function start() {
    if (view || disposed) return
    if (!channel && typeof BroadcastChannel === 'function') {
      try {
        channel = new BroadcastChannel(channelName)
        channel.onmessage = receive
      } catch {
        channel = null
      }
    }
    view = document.createElement('aside')
    view.setAttribute('data-editor-tool', '')
    view.id = 'layout-transfer'
    view.innerHTML =
      '<div class="tx-card" hidden><b></b><div data-copy-row><button data-tx="copy" title="Ctrl + C">复制所选</button><button data-tx="paste" title="Ctrl + V">粘贴</button></div><div data-move-row><small data-move-hint></small><div data-destinations></div><button data-tx="abort" hidden>取消传送</button></div><small role="status"></small><div data-decision hidden><button data-tx="accept"></button><button data-tx="refuse">拒绝</button></div></div><button data-tx="toggle" aria-expanded="false"></button>'
    content = $('.tx-card')
    label = $('[role=status]')
    toggle = $('[data-tx=toggle]')
    $('b').textContent = name()
    view.onclick = click
    document.body.append(view)
    window.addEventListener('keydown', keys, true)
    window.addEventListener('pointermove', drag, true)
    window.addEventListener('pointerup', drag, true)
    window.addEventListener('pointercancel', resetDrag, true)
    window.addEventListener('lostpointercapture', resetDrag, true)
    window.addEventListener('resize', announce)
    if (!channel) signal('当前环境不支持跨窗口通信。')
    else if (!multi()) signal('当前环境仅支持复制。移除原件需要 Windows 的独立多屏模式。')
    announce()
    beat = setInterval(watch, 4000)
    emit('hello')
    redraw()
  }
  function release() {
    if (view || settling) return
    channel?.close()
    channel = null
  }
  function close(saved) {
    if (!view) return
    stop()
    refuse()
    if (receipt) {
      const { from: to, id, review, ids } = receipt
      receipt = null
      const current = getCanvas()?.editPort?.(true)
      if (
        saved &&
        current &&
        !current.reset &&
        signature(current, ids) === review &&
        prefs.whenSaved
      ) {
        settling++
        const native = multi()
        Promise.resolve(prefs.whenSaved())
          .then((ok) => {
            emit(ok === true ? 'stored' : 'declined', { to, id, multi: native && !disposed })
          })
          .catch(() => emit('declined', { to, id }))
          .finally(() => {
            settling--
            release()
          })
      } else emit('declined', { to, id })
    }
    emit('bye')
    clearInterval(beat)
    peers.clear()
    resetDrag()
    window.removeEventListener('keydown', keys, true)
    window.removeEventListener('pointermove', drag, true)
    window.removeEventListener('pointerup', drag, true)
    window.removeEventListener('pointercancel', resetDrag, true)
    window.removeEventListener('lostpointercapture', resetDrag, true)
    window.removeEventListener('resize', announce)
    view.remove()
    view = content = label = toggle = null
    release()
  }
  function lifecycle({ detail }) {
    if (detail === 'open') start()
    else close(detail === 'save')
  }
  function dispose() {
    close(false)
    window.removeEventListener('xiyu:editor', lifecycle)
    window.removeEventListener('pagehide', dispose)
    disposed = true
    clip = null
    panel?.replaceChildren()
  }
  window.addEventListener('xiyu:editor', lifecycle)
  window.addEventListener('pagehide', dispose)
  if (getCanvas()?.editing) start()
  return dispose
}
