import * as activity from './modules.js'
activity.registerCalls?.('crossScreen')
import { slots } from './workspace.js'

// Only enabled peers join. No desktop IDs, layout files or session content
// travel with a scene change. Following a switch is a presentation operation.
export function mount({ panel, prefs, notify, getCanvas, apply }) {
  panel.innerHTML = `<div class="scene-link-options">
    <p class="component-note">默认手动发送。仅同步方案编号，各屏保留独立布局，接收切换不会改写默认方案。</p>
    <label>本窗口的联动方向
      <select aria-label="方案联动方向" data-link-direction>
        <option value="manual">手动发送，可接收</option><option value="both">双向联动</option><option value="send">只发送</option><option value="receive">只接收</option>
      </select>
    </label>
    <label><input type="checkbox" data-link-auto checked> 同步动态布局触发的切换</label>
    <p><button type="button" class="component-btn" data-link-send>发送当前方案</button></p>
    <p class="component-note" data-link-count></p><p role="status" class="component-note" data-link-status></p>
  </div>`
  const $ = (name) => panel.querySelector('[data-link-' + name + ']')
  const mode = $('direction'),
    auto = $('auto'),
    button = $('send')
  const status = (text) => {
    $('status').textContent = text
  }
  let channel
  try {
    channel = new BroadcastChannel('xiyu.scene-link.v1')
  } catch {
    status('当前环境不支持多窗口联动。')
    button.disabled = mode.disabled = auto.disabled = true
    return () => panel.replaceChildren()
  }
  const id = crypto.randomUUID(),
    peers = new Set()
  const count = () => {
    $('count').textContent = '其他联动窗口 · ' + peers.size + ' 个'
  }
  let pending,
    timer,
    receiving = false,
    disposed = false
  function clear() {
    clearTimeout(timer)
    pending = null
  }
  function switchWhenReady(...args) {
    return activity.measuring
      ? activity.measure('crossScreen', switchWhenReadyNow, args)
      : switchWhenReadyNow(...args)
  }
  function switchWhenReadyNow() {
    if (!pending || disposed) return
    const info = prefs.describe?.()
    if (
      mode.value === 'send' ||
      (!auto.checked && pending.automatic) ||
      pending.epoch !== info?.epoch ||
      pending.until < Date.now()
    ) {
      clear()
      status('已取消过期或不适用的切换。')
      return
    }
    if (
      getCanvas()?.editing ||
      info?.pending ||
      document.querySelector('dialog[open]:not(#components-center),#pop > *') ||
      document.body.classList.contains('watching') ||
      document.activeElement?.matches(
        'input:not([type=checkbox]):not([type=radio]),textarea,[contenteditable=true]',
      )
    ) {
      status('编辑或输入结束后切换到「' + slots[pending.slot] + '」。')
      timer = setTimeout(switchWhenReady, 450)
      return
    }
    const { slot } = pending
    clear()
    receiving = true
    try {
      if (prefs.followScene(slot) === false) {
        status('本屏暂时无法切换，请稍后重试。')
        return
      }
      apply()
      status('已跟随切换到「' + slots[slot] + '」。')
      notify('多屏联动 · ' + slots[slot])
    } finally {
      receiving = false
    }
  }
  function send(slot, automatic) {
    if (receiving || disposed || ![0, 1, 2].includes(slot)) return
    clear()
    if (mode.value === 'receive' || (automatic && !auto.checked)) return
    channel.postMessage({ id, kind: 'scene', slot, automatic })
    status(peers.size ? '已发送「' + slots[slot] + '」方案。' : '等待另一块屏幕加入。')
  }
  const onScene = (e) =>
    mode.value !== 'manual' && send(e.detail?.slot, e.detail?.automatic === true)
  channel.onmessage = ({ data: m }) => {
    if (disposed || typeof m?.id !== 'string' || m.id === id || m.id.length > 48) return
    if (m.kind === 'bye') {
      peers.delete(m.id)
      if (pending?.id === m.id) {
        clear()
        status('发送窗口已离开。')
      }
    } else if (m.kind === 'join' || m.kind === 'here') {
      peers.add(m.id)
      if (m.kind === 'join') channel.postMessage({ id, kind: 'here' })
    } else if (
      m.kind === 'scene' &&
      [0, 1, 2].includes(m.slot) &&
      typeof m.automatic === 'boolean' &&
      mode.value !== 'send' &&
      (!m.automatic || auto.checked)
    ) {
      clear()
      pending = {
        id: m.id,
        slot: m.slot,
        automatic: m.automatic,
        epoch: prefs.describe?.().epoch,
        until: Date.now() + 120000,
      }
      switchWhenReady()
    }
    count()
  }
  mode.onchange = auto.onchange = () => {
    button.disabled = mode.value === 'receive'
    clear()
    status('已调整本次运行的联动设置。')
  }
  button.onclick = () => send(prefs.state.active, false)
  channel.postMessage({ id, kind: 'join' })
  count()
  window.addEventListener('xiyu:scene-changed', onScene)
  function dispose() {
    if (disposed) return
    disposed = true
    clear()
    window.removeEventListener('xiyu:scene-changed', onScene)
    window.removeEventListener('pagehide', dispose)
    channel.postMessage({ id, kind: 'bye' })
    channel.close()
    panel.replaceChildren()
  }
  window.addEventListener('pagehide', dispose, { once: true })
  return dispose
}
