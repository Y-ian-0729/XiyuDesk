import { personalStorage } from './desktop.js'
import { openPersonalStore, exportPersonal } from './personal-store.js'
import { createMoyi } from './moyi.js'
import { createKmp } from './kmp.js'

// Loading a theme or displaying a catalog entry does not copy any content into that theme.
export function personalTools({ nodes, icon, notify, insertDraft }) {
  const groups = {
    moyi: { init: createMoyi, ids: ['moyiWrite', 'moyiMood', 'moyiReview'] },
    kmp: { init: createKmp, ids: ['kmpCards', 'kmpAsk', 'kmpReview'] },
  }
  let enabled = () => false,
    editing = false
  function load(kind) {
    const group = groups[kind]
    group.loading ??= openPersonalStore(personalStorage, kind, notify)
      .then((store) => {
        group.store = store
        group.view = group.init({
          nodes,
          icon,
          notify,
          store,
          insertDraft,
          writeDiary,
          makeCard,
          exportText: (type, text) => exportPersonal(personalStorage, type, text, notify),
        })
        group.view.setActive(enabled)
        return group.view
      })
      .catch(() => {
        group.loading = null
        notify('组件加载失败，请检查本地文件并重试。')
        return null
      })
    return group.loading
  }
  async function writeDiary(text = '', day) {
    const view = await load('moyi')
    if (view && !editing) view.openDiary(text, day)
  }
  async function makeCard(fields = {}) {
    const view = await load('kmp')
    if (view && !editing) view.openCard(fields)
  }
  async function explain(text = '') {
    const view = await load('kmp')
    if (view && !editing) view.openAsk(text)
  }
  const actions = { writeDiary, makeCard, explain }
  selectionTools(actions, icon)
  return {
    ...actions,
    async access(kind) {
      if (!(await load(kind))) throw new Error('组件读取失败')
      return groups[kind]
    },
    sync(on, edit) {
      editing = edit
      enabled = (id) => !edit && on(id)
      for (const [kind, group] of Object.entries(groups)) {
        if (group.view) group.view.setActive(enabled)
        else if (group.ids.some(on)) void load(kind)
      }
    },
  }
}

// Only an explicit click transfers a selection. Never inspect the clipboard or an input.
function selectionTools({ writeDiary, makeCard, explain }, icon) {
  const bar = document.createElement('div')
  bar.className = 'clip-tools'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', '处理选中文字')
  bar.hidden = true
  bar.innerHTML =
    '<button data-pick="ask">' +
    icon('spark', 16) +
    '讲一下</button>' +
    '<button data-pick="card">' +
    icon('doc', 16) +
    '存卡</button>' +
    '<button data-pick="diary">' +
    icon('pen', 16) +
    '写日记</button>'
  document.body.append(bar)
  const hide = () => (bar.hidden = true)
  const selection = () => {
    const s = window.getSelection()
    if (
      !s ||
      s.isCollapsed ||
      !s.rangeCount ||
      document.body.matches('.arranging,.watching') ||
      document.querySelector('dialog[open],#pop > *')
    )
      return
    const range = s.getRangeAt(0)
    const area = range.startContainer.parentElement?.closest('#log8, #right .result')
    if (
      !area ||
      !area.contains(range.endContainer) ||
      document.activeElement?.matches('textarea,input')
    )
      return
    return range
  }
  function show() {
    const range = selection()
    if (!range) return hide()
    const rect = range.getBoundingClientRect()
    if (!rect.height || rect.top >= innerHeight || rect.bottom <= 0) return hide()
    bar.hidden = false
    bar.style.top =
      Math.max(
        5,
        rect.top > bar.offsetHeight + 12
          ? rect.top - bar.offsetHeight - 8
          : Math.min(rect.bottom + 8, innerHeight - bar.offsetHeight - 5),
      ) + 'px'
    bar.style.left =
      Math.max(
        5,
        Math.min(innerWidth - bar.offsetWidth - 5, rect.left + (rect.width - bar.offsetWidth) / 2),
      ) + 'px'
  }
  bar.onpointerdown = (e) => e.preventDefault()
  bar.onclick = (e) => {
    const action = e.target.closest('button')?.dataset.pick
    const text = selection()?.toString().trim()
    hide()
    if (!text || !action) return
    window.getSelection().removeAllRanges()
    if (action === 'ask') explain(text)
    if (action === 'card') makeCard({ question: '', answer: text, source: '项目选文' })
    if (action === 'diary') writeDiary(text)
  }
  document.addEventListener('pointerup', (e) => {
    if (e.button === 0 && e.target.closest('#log8, #right .result')) requestAnimationFrame(show)
  })
  document.addEventListener('keyup', (e) => {
    if (e.shiftKey && e.key.startsWith('Arrow')) show()
  })
  document.addEventListener('selectionchange', () => {
    if (!bar.hidden && !selection()) hide()
  })
  document.addEventListener('pointerdown', (e) => {
    if (!bar.contains(e.target)) hide()
  })
  document.addEventListener('scroll', hide, true)
  window.addEventListener('resize', hide)
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !bar.hidden) {
        e.stopPropagation()
        hide()
      }
    },
    true,
  )
}
