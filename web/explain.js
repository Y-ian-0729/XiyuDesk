import * as activity from './modules.js'
activity.registerCalls?.('explain')
import { makePrompt } from './ask-prompt.js'
import { openTutor } from './tutor.js'

const $ = (node, selector) => node.querySelector(selector)
const put = (node, selector, value) => ($(node, selector).textContent = value)
const text = (s) => (typeof s === 'string' ? s : '')

export function createExplain({ ask, icon, notify, openCard, lookup, insertDraft }) {
  const dialog = document.createElement('dialog')
  dialog.className = 'km-dialog'
  dialog.setAttribute('aria-label', '划词讲解')
  dialog.onkeydown = (e) => e.stopPropagation()
  function close() {
    dialog.close()
    dialog.replaceChildren()
    dialog.remove()
  }
  dialog.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  function panel(title, body) {
    dialog.innerHTML = `<div class="km-head"><h2></h2><button type="button" class="km-close" aria-label="关闭讲解">${icon('x')}</button></div>
      ${body}<div class="km-error" role="status"></div>`
    put(dialog, 'h2', title)
    $(dialog, '.km-close').onclick = close
    if (!dialog.open) {
      document.body.append(dialog)
      dialog.showModal()
    }
  }
  function report(message) {
    if (dialog.open) put(dialog, '.km-error', message)
    else notify(message)
  }
  const head = (glyph, title, tools) =>
    `<div class="km-head">${icon(glyph)}<strong>${title}</strong>${tools}</div>`

  const composer = (expanded) => `
    <div class="km-modes" role="group" aria-label="提问方式">
      <button>讲解</button><button>举例</button><button>出题</button>
    </div>
    <textarea class="km-quote" aria-label="提问原文" placeholder="粘贴原文，或在项目中选中文字…" rows="4"></textarea>
    ${expanded ? '<div class="km-lookup"><button data-lookup>查本机卡片</button><small>匹配问题和答案 · 仅供对照</small></div><div class="km-matches" hidden></div><label>提问预览 · 写入后请核对并手动发送<textarea readonly rows="4"></textarea></label>' : ''}
    <div class="km-actions">
      <button data-copy aria-label="复制提问" title="复制提问">${icon('copy', 16)}${expanded ? '复制提问' : ''}</button>
      <button data-card>存为卡片</button><button data-tutor>独立讲解</button><button data-draft class="km-main">写入草稿</button>
    </div>`
  function setupAsk(root, excerpt) {
    const quote = $(root, '.km-quote')
    const preview = $(root, '[readonly]')
    let mode = '讲解'
    quote.value = excerpt
    const render = () => {
      if (preview) preview.value = makePrompt(mode, quote.value)
      for (const action of root.querySelectorAll('.km-actions button'))
        action.disabled = !quote.value.trim()
      for (const button of root.querySelectorAll('.km-modes button'))
        button.setAttribute('aria-pressed', String(button.textContent === mode))
    }
    for (const button of root.querySelectorAll('.km-modes button'))
      button.onclick = () => {
        mode = button.textContent
        render()
      }
    if (preview) {
      const matches = $(root, '.km-matches')
      if (!lookup) {
        $(root, '.km-lookup').remove()
        matches.remove()
      } else
        $(root, '[data-lookup]').onclick = async () => {
          const query = quote.value
          let found
          try {
            found = await lookup(query)
          } catch {
            return report('本地知识卡暂时不可用。')
          }
          if (!matches.isConnected || query !== quote.value) return
          matches.replaceChildren()
          matches.hidden = false
          if (!found.length) matches.textContent = '没有匹配的卡片，试试只保留几个关键词。'
          for (const card of found) {
            const row = document.createElement('details')
            row.innerHTML = '<summary></summary><div class="km-paper"></div>'
            put(row, 'summary', card.question)
            put(row, '.km-paper', card.answer)
            matches.append(row)
          }
        }
    }
    quote.oninput = () => {
      if (preview && lookup) $(root, '.km-matches').hidden = true
      render()
    }
    $(root, '[data-copy]').onclick = async () => {
      try {
        await navigator.clipboard.writeText(makePrompt(mode, quote.value))
        report('已复制提问')
      } catch {
        if (!preview) openAsk(quote.value, mode)
        $(dialog, '[readonly]')?.select()
        report('请手动复制提问预览。')
      }
    }
    $(root, '[data-tutor]').onclick = () => openTutor({ text: quote.value, mode, openCard })
    if (!openCard) $(root, '[data-card]').remove()
    else
      $(root, '[data-card]').onclick = () => {
        if (preview) close()
        openCard({ answer: quote.value })
      }
    $(root, '[data-draft]').onclick = () => {
      const prompt = makePrompt(mode, quote.value)
      if (preview) close()
      if (insertDraft(prompt)) notify('已写入项目草稿，核对后可手动发送。')
      else if (preview) {
        openAsk(quote.value, mode)
        report('无法写入。请检查当前项目和草稿长度，或复制提问。')
      }
    }
    render()
    return (value) => {
      mode = value
      render()
    }
  }
  function openAsk(...args) {
    return activity.measuring ? activity.measure('explain', openAskNow, args) : openAskNow(...args)
  }
  function openAskNow(excerpt, mode = '讲解') {
    panel('划词讲解', composer(true))
    setupAsk(dialog, text(excerpt))(mode)
    $(dialog, '.km-quote').focus()
  }
  ask.innerHTML = `<div class="km-body">
    ${head('spark', '划词讲解', `<button data-preview>预览 ${icon('expand', 15)}</button>`)}
    ${composer(false)}
  </div>`
  setupAsk(ask, '')
  $(ask, '[data-preview]').onclick = () =>
    openAsk($(ask, '.km-quote').value, $(ask, '[aria-pressed=true]').textContent)

  return {
    openAsk,
    blockChange: () =>
      dialog.open || $(ask, '.km-quote').value.trim() ? '请先保存或清空讲解原文。' : '',
    dispose: close,
  }
}
