import { request, canSync } from './desktop.js'
import { templates, openStudioStore } from './studio-state.js'
import { installed, allowedCard } from './packs.js'
import { optional } from './modules.js'

const loadRules = optional(() => import('./studio.js'))
const loadSoftware = optional(
  () => Promise.all([import('./software.js'), import('./studio-apps.js')]),
  'software',
)
const native = canSync && !!document.querySelector('meta[name="xiyu-studio"]')
const loadStudio = () =>
  openStudioStore(
    {
      read: () => (native ? request('studio.load') : localStorage.getItem('xiyu.studio.v1')),
      write(value) {
        if (native) return request('studio.save', { value })
        if (canSync) return false
        localStorage.setItem('xiyu.studio.v1', value)
        return true
      },
    },
    { rules: installed('studio'), bindings: installed('software') },
  )

// A shared shell keeps the old settings file and shortcut compatible. Neither
// feature imports the other, and each has its own entry points and lifetime.
export async function createStudio(context) {
  const { icon, esc, notify, desktop, prefs, getCanvas } = context
  const withRules = installed('studio'),
    withApps = installed('software')
  if (!withRules && !withApps) throw Error('请先安装智能联动或软件组件。')
  const [store, automation, clients] = await Promise.all([
    loadStudio(),
    withRules ? loadRules() : null,
    withApps ? loadSoftware() : null,
  ])
  const panels = {
    ...(withRules ? { compose: ['spark', '一句话创建'], rules: ['exchange', '我的联动'] } : {}),
    ...(withApps ? { apps: ['home', '软件组件'] } : {}),
    ...(withRules ? { history: ['history', '运行记录'] } : {}),
  }
  const lifetime = new AbortController()
  const { signal } = lifetime
  let tab,
    started = false,
    pending = null,
    closing = null,
    busy = false
  const title = withRules ? '联动工作室' : '软件组件'
  const dialog = document.createElement('dialog')
  dialog.id = 'rule-studio'
  dialog.setAttribute('aria-labelledby', 'studio-title')
  dialog.innerHTML =
    '<aside><h2 id="studio-title">' +
    icon('spark', 23) +
    title +
    '</h2><nav>' +
    Object.entries(panels)
      .map(
        ([key, [glyph, name]]) =>
          '<button type="button" data-page="' + key + '">' + icon(glyph, 18) + name + '</button>',
      )
      .join('') +
    '</nav>' +
    (withRules ? '<button data-pause></button>' : '') +
    '<small>' +
    icon('shield', 15) +
    ' 本机运行 · 不控制 DSH</small></aside><section class="st-page"><header><span></span><button data-close aria-label="关闭面板">' +
    icon('x', 20) +
    '</button></header><div class="st-body"></div><output role="status"></output></section>'
  document.body.append(dialog)
  const $ = (s) => dialog.querySelector(s),
    body = $('.st-body')
  const message = (text) => {
    if (!signal.aborted) $('output').textContent = text
  }
  const shared = {
    ...context,
    store,
    dialog,
    $,
    body,
    show,
    run,
    message,
    native,
    currentPage: () => tab,
    ensureBindings,
    placed,
  }
  const rules = automation?.createRules(shared)
  const apps = clients?.[1].appEditor({ ...shared, pin })
  const software = clients?.[0].createSoftware({
    store,
    desktop,
    icon,
    esc,
    settings(id) {
      const peek = getCanvas()?.peek
      if (peek?.showing) peek.close()
      open('apps')
      if (dialog.open && tab === 'apps') apps.edit(id)
    },
  })
  async function ensureBindings(ids) {
    const need = [...new Set(ids)].filter((id) => templates[id] && !store.state.bindings[id])
    if (!need.length) return
    if (!withApps || !need.every(allowedCard)) throw Error('请先安装软件组件。')
    await store.change((draft) => {
      for (const id of need) draft.bindings[id] = { ...templates[id] }
    })
  }
  async function pin(widgets) {
    if (!withApps || !widgets.every((w) => allowedCard(w.id))) throw Error('请先安装软件组件。')
    const canvas = getCanvas()
    if (!canvas || canvas.editing || document.querySelector('#desktop.reading,#pop > *'))
      throw Error('请先返回工作台再放置组件。')
    await ensureBindings(widgets.map((w) => w.id))
    if (signal.aborted) return
    canvas.compose(widgets)
    placed(canvas)
  }
  function placed(canvas) {
    if (signal.aborted) return
    dialog.close()
    notify(
      canvas.editing
        ? '空间有限，请调整重叠位置后保存布局。已确认的内容和设置已保留。'
        : '已应用到当前页面 · 可在布局编辑中微调',
    )
  }
  async function run(task) {
    if (busy || signal.aborted) return
    busy = true
    dialog.setAttribute('aria-busy', 'true')
    message('')
    try {
      pending = Promise.resolve(task())
      await pending
    } catch (err) {
      message(err.message || '操作失败，请重试')
    } finally {
      pending = null
      busy = false
      dialog.removeAttribute('aria-busy')
      rules?.schedule()
    }
  }
  function show(page) {
    if (signal.aborted || !Object.hasOwn(panels, page)) return
    tab = page
    for (const btn of dialog.querySelectorAll('[data-page]'))
      btn.setAttribute('aria-pressed', String(btn.dataset.page === page))
    $('.st-page header span').textContent =
      panels[page][1] +
      '　/　' +
      (withRules && page !== 'apps' && store.state.paused
        ? '联动已暂停'
        : native
          ? 'Windows 工作台'
          : '浏览器预览')
    message(store.locked ? '读取失败，原设置已保留。请重启后再试。' : '')
    if (page === 'apps') apps.cards()
    else rules.render(page)
    body.scrollTop = 0
    rules?.schedule()
  }
  function open(page = withRules ? 'compose' : 'apps') {
    if (signal.aborted || !Object.hasOwn(panels, page)) return
    if (
      dialog.open ||
      document.querySelector('dialog[open],#pop > *') ||
      document.body.matches('.watching,.arranging') ||
      document.querySelector('#desktop.reading')
    )
      return
    show(page)
    dialog.showModal()
    if (page === 'compose') $('textarea').focus()
  }
  function close() {
    if (!busy) dialog.close()
  }
  dialog.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  dialog.onkeydown = (e) => e.stopPropagation()
  $('[data-close]').onclick = close
  dialog.onclick = (e) => {
    if (e.target === dialog) close()
  }
  $('nav').onclick = (e) => {
    const page = e.target.closest('[data-page]')?.dataset.page
    if (page && !busy) show(page)
  }
  function start() {
    if (started || signal.aborted) return
    started = true
    rules?.start()
    document.addEventListener(
      'keydown',
      (e) => {
        if (
          !e.isComposing &&
          !e.repeat &&
          !e.defaultPrevented &&
          e.altKey &&
          !e.shiftKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          e.key.toLowerCase() === 'j' &&
          !document.querySelector('dialog[open]:not(#rule-studio)')
        ) {
          e.preventDefault()
          if (dialog.open) close()
          else open()
        }
      },
      { capture: true, signal },
    )
  }
  function dispose() {
    if (closing) return closing
    lifetime.abort()
    software?.dispose()
    if (dialog.open) dialog.close()
    dialog.remove()
    closing = Promise.allSettled([pending, rules?.dispose()]).then(() => {
      dialog.replaceChildren()
    })
    return closing
  }
  return { software, start, open, dispose }
}
