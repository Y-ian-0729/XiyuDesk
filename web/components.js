import * as activity from './modules.js'
activity.registerCalls?.('crossScreen')
import { optional } from './modules.js'

// One user-facing component. Its tools share a single activation and teardown.
const install = optional(
  () =>
    Promise.all([
      import('./transfer-component.js'),
      import('./scene-link.js'),
      import('./shared-cards.js'),
      import('./screen-bundle.js'),
    ]),
  'transfer-component',
  'screen-bundle',
)
const tools = [
  [
    'transfer',
    '移动与复制',
    '在两屏的布局编辑器之间传送组件',
    'M3 4h12v12H3zM9 20h12V8M7 11l5-5m-5 0h5v5',
  ],
  ['link', '方案联动', '手动发送或跟随其他屏幕切换', 'M3 8h17l-4-4m4 12H3l4 4'],
  ['shared', '共享卡片', '实时更新便签、待办和日历标记', 'M3 5h18v14H3zM3 10h18M9 10v9'],
  ['bundle', '备份与分享', '保存多屏布局，预览后恢复', 'M3 5h18v4H3zM5 9h14v11H5zM10 14h4'],
]
const glyph = (path) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7" fill="none"><path d="' +
  path +
  '"/></svg>'
export function createCenter(context) {
  const { prefs, notify, enabled, setEnabled, native } = context
  const dialog = document.createElement('dialog')
  dialog.id = 'components-center'
  dialog.setAttribute('aria-labelledby', 'components-title')
  dialog.innerHTML = `<header><div><h2 id="components-title">跨屏工作台</h2><small data-location></small></div>
 <span data-count></span><button type="button" data-enable="crossScreen" aria-label="启用跨屏工作台" aria-pressed="false"><i></i></button>
 <button id="components-close" type="button" aria-label="关闭面板">${glyph('M6 6l12 12M6 18 18 6')}</button></header>
 <div class="cm-off"><div class="cm-art" aria-hidden="true"><i></i><i></i></div>
 <h3>把不同屏幕连起来</h3>
 <p class="component-note">${native ? '每块扩展屏都有独立工作台，分别记住自己的布局。' : '在同一浏览器中打开两个工作台页面即可体验。独立桌面固定与完整移动需使用 Windows 版。'}</p>
 <div class="cm-summary">${tools.map(([, name, hint, path]) => `<div><i>${glyph(path)}</i><span>${name}<small>${hint}</small></span></div>`).join('')}</div></div>
 <div class="cm-split" hidden><nav class="cm-list">${tools.map(([id, title, , path]) => `<div class="cm-row" data-row-id="${id}"><button data-component="${id}"><i>${glyph(path)}</i>${title}</button></div>`).join('')}</nav>
 <section class="cm-body"><div class="cm-caption"><h3></h3><span data-status></span></div>
 ${tools.map(([id]) => '<div data-component-panel="' + id + '" hidden></div>').join('')}
 </section></div><div class="cm-issue" hidden><span data-error role="status"></span><button type="button" class="component-btn" data-retry>重试加载</button></div>
 <footer><span data-footer></span><span>Ctrl + Alt + M</span></footer>`
  const $ = (s) => dialog.querySelector(s)
  const panel = (id) => $('[data-component-panel=' + id + ']')
  const trigger = $('[data-enable]')
  let active = 'transfer',
    stops = [],
    working = false,
    closed = false,
    requested = false
  function paint(...args) {
    return activity.measuring ? activity.measure('crossScreen', paintNow, args) : paintNow(...args)
  }
  function paintNow() {
    const screen = prefs.describe?.(),
      on = stops.length === tools.length
    $('[data-location]').textContent = screen
      ? screen.name + ' · ' + screen.details
      : '功能组件 · 本机工作台'
    $('[data-count]').textContent = working
      ? '正在切换…'
      : on
        ? '已启用'
        : requested
          ? '已开启 · 加载失败'
          : '未启用'
    $('[data-footer]').textContent = requested
      ? '停用后保留各屏已保存的布局。'
      : '未启用时不加载跨屏工具。'
    trigger.disabled = working
    trigger.setAttribute('aria-pressed', String(requested))
    trigger.setAttribute('aria-label', (requested ? '停用' : '启用') + '跨屏工作台')
    $('.cm-off').hidden = on
    $('.cm-split').hidden = !on
    for (const [id, title] of tools) {
      const current = id === active
      $('[data-component=' + id + ']').setAttribute('aria-pressed', String(current))
      $('[data-row-id=' + id + ']').toggleAttribute('data-selected', current)
      panel(id).hidden = !current
      if (current) $('.cm-caption h3').textContent = title
    }
    const edit = $('[data-edit-layout]')
    if (edit)
      edit.textContent = context.getCanvas()?.editing ? '返回本屏布局编辑器' : '打开本屏布局编辑器'
    $('[data-status]').textContent = native ? 'Windows 多屏' : '本地联动'
    $('[data-status]').setAttribute('data-on', '')
  }
  function release() {
    for (const stop of stops.splice(0).reverse())
      try {
        stop()
      } catch {
        notify('组件清理异常，请重新加载。')
      }
    for (const [key] of tools) panel(key).replaceChildren()
  }
  async function render() {
    if (!requested || closed) {
      release()
      return
    }
    if (stops.length === tools.length) return
    const parts = await install()
    if (!requested || closed) return
    for (const [i, [id]] of tools.entries()) {
      const stop = await parts[i].mount({
        ...context,
        panel: panel(id),
        editLayout() {
          dialog.close()
          if (!context.getCanvas()?.editing) context.editLayout()
        },
      })
      stops.push(stop)
      if (!requested || closed) {
        release()
        return
      }
    }
  }
  let queue = Promise.resolve()
  function sync(toggle = false) {
    if (!toggle) requested = enabled()
    const task = queue.then(async () => {
      if (closed) return
      working = true
      $('.cm-issue').hidden = true
      paint()
      try {
        if (toggle) {
          const on = !requested
          requested = await setEnabled(on)
        }
        await render()
      } catch {
        if (stops.length < tools.length) release()
        $('.cm-issue').hidden = false
        $('[data-retry]').hidden = !requested || !!stops.length
        $('[data-error]').textContent =
          requested && !stops.length
            ? '跨屏工具加载失败。可重试，或保存编辑后重新加载工作台。'
            : '切换未完成，请检查本机设置。'
        if (!dialog.open) notify('跨屏工作台启动失败，其他功能可继续使用。')
      } finally {
        working = false
        paint()
      }
    })
    queue = task.catch(() => {})
    return task
  }
  function open() {
    if (!dialog.isConnected) document.body.append(dialog)
    if (dialog.open) return
    if (panel('shared').querySelector('[data-share-conflict]:not([hidden])')) active = 'shared'
    paint()
    dialog.showModal()
    $('#components-close').focus()
  }
  $('#components-close').onclick = () => dialog.close()
  $('[data-retry]').onclick = () => {
    if (!working) void sync()
  }
  trigger.onclick = () => {
    if (!working) void sync(true)
  }
  dialog.querySelector('nav').onclick = (e) => {
    const id = e.target.closest('button')?.dataset.component
    if (id) {
      active = id
      paint()
      $('.cm-body').scrollTop = 0
    }
  }
  function dispose() {
    closed = true
    release()
    dialog.remove()
    window.removeEventListener('pagehide', dispose)
  }
  window.addEventListener('pagehide', dispose, { once: true })
  return { open, sync, dispose }
}
