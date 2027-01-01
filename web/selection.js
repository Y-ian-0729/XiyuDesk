import { installed } from './packs.js'

// Only an explicit click transfers a selection. Never inspect the clipboard or an input.
export function selectionTools({ writeDiary, makeCard, explain }, icon) {
  const diary = installed('moyi')
  const cards = installed('kmp')
  const ask = installed('explain')
  if (!diary && !cards && !ask) return () => {}
  const lifetime = new AbortController()
  const listen = (target, type, handler, capture = false) =>
    target.addEventListener(type, handler, { capture, signal: lifetime.signal })
  let frame = 0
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
  if (!diary) bar.querySelector('[data-pick=diary]').remove()
  if (!cards) bar.querySelector('[data-pick=card]').remove()
  if (!ask) bar.querySelector('[data-pick=ask]').remove()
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
    if (lifetime.signal.aborted) return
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
  listen(document, 'pointerup', (e) => {
    if (e.button === 0 && e.target.closest('#log8, #right .result')) {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(show)
    }
  })
  listen(document, 'keyup', (e) => {
    if (e.shiftKey && e.key.startsWith('Arrow')) show()
  })
  listen(document, 'selectionchange', () => {
    if (!bar.hidden && !selection()) hide()
  })
  listen(document, 'pointerdown', (e) => {
    if (!bar.contains(e.target)) hide()
  })
  listen(document, 'scroll', hide, true)
  listen(window, 'resize', hide)
  listen(
    document,
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !bar.hidden) {
        e.stopPropagation()
        hide()
      }
    },
    true,
  )
  return () => {
    lifetime.abort()
    cancelAnimationFrame(frame)
    bar.onclick = bar.onpointerdown = null
    bar.remove()
  }
}
