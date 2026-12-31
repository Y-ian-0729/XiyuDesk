import { openTutor } from './tutor.js'
import {
  dayKey,
  duplicate,
  limits,
  makeCard,
  makePrompt,
  maxFileBytes,
  parseCard,
  queue,
  rate,
  readDeck,
  relatedCards,
  toMarkdown,
} from './kmp-data.js'

const $ = (node, selector) => node.querySelector(selector)
const put = (node, selector, value) => ($(node, selector).textContent = value)
const text = (s) => (typeof s === 'string' ? s : '')

export function createKmp({ nodes, store, notify, icon, exportText, insertDraft, writeDiary }) {
  let cards = readDeck(store.get())
  const locked = cards === null
  if (locked) {
    cards = []
    notify('知识卡片格式异常，保留了原文件，暂时无法写入。')
  }
  let busy = false
  const { kmpCards: library, kmpReview: review, kmpAsk: ask } = nodes
  const dialog = document.createElement('dialog')
  dialog.className = 'km-dialog'
  dialog.setAttribute('aria-labelledby', 'km-title')
  document.body.append(dialog)
  dialog.onkeydown = (event) => event.stopPropagation()
  dialog.oncancel = (event) => {
    event.preventDefault()
    close()
  }
  function close() {
    if (busy) return
    dialog.close()
    dialog.replaceChildren()
  }
  function panel(title, body) {
    dialog.innerHTML = `<div class="km-head"><h2 id="km-title"></h2>
      <button type="button" class="km-close" aria-label="关闭学习面板">${icon('x')}</button></div>
      ${body}<div class="km-error" role="status"></div>`
    put(dialog, 'h2', title)
    $(dialog, '.km-close').onclick = close
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
    $(dialog, 'input, textarea, button:not(.km-close)')?.focus()
  }
  function report(message) {
    if (dialog.open) put(dialog, '.km-error', message)
    else notify(message)
  }
  async function apply(next) {
    if (busy) return false
    if (locked || next.length > limits.cards) {
      report(locked ? '读取失败，原卡片已保留。' : '卡盒已满，最多可保存 ' + limits.cards + ' 张。')
      return false
    }
    busy = true
    dialog.inert = true
    let done = false
    try {
      done = await store.save({ version: 1, cards: next })
    } catch {
      // Keep the previous collection if the storage bridge is unavailable.
    } finally {
      busy = false
      dialog.inert = false
    }
    if (!done) {
      report('保存失败，原有卡片未变。请检查容量或稍后重试。')
      return false
    }
    cards = next
    refresh()
    return true
  }

  // Only the files explicitly chosen by the user are read. Never infer a vault
  // directory or index hidden files in either KMP or DSH.
  const picker = document.createElement('input')
  picker.type = 'file'
  picker.hidden = picker.multiple = true
  picker.accept = '.md,.markdown'
  library.append(picker)
  let reading = false
  picker.onchange = async () => {
    const files = Array.from(picker.files)
    picker.value = ''
    if (!files.length || reading || busy) return
    if (files.length > limits.cards || files.reduce((sum, f) => sum + f.size, 0) > 4194304)
      return notify('请选择不超过 240 份 Markdown，合计不超过 4 MiB。')
    reading = true
    const incoming = []
    let ignored = 0,
      repeated = 0
    try {
      for (const file of files) {
        let card
        if (/\.(md|markdown)$/i.test(file.name) && file.size <= maxFileBytes) {
          try {
            card = parseCard(await file.text())
          } catch {
            // A failed file doesn't prevent valid siblings being imported.
          }
        }
        if (!card) ignored++
        else incoming.push(card)
      }
      if (dialog.open || busy) return notify('正在编辑卡片，请结束后再导入。')
      const next = cards.slice()
      for (const card of incoming) {
        if (next.some((c) => duplicate(c, card))) repeated++
        else next.unshift(card)
      }
      if (next.length > cards.length) {
        if (!(await apply(next))) return
        search.value = ''
        showList()
      }
      notify(`导入 ${incoming.length - repeated} 张 · 重复 ${repeated} 张 · 无法读取 ${ignored} 张`)
    } finally {
      reading = false
    }
  }
  const choose = () => {
    if (!reading && !busy) picker.click()
  }

  function openCard(seed = {}, original) {
    if (busy) return
    panel(
      original ? '编辑知识卡' : '新建知识卡',
      `
      <form>
        <label>问题<textarea name="question" maxlength="${limits.question}" rows="2" required placeholder="给自己留一道能回想的问题"></textarea></label>
        <label>答案<textarea name="answer" rows="7" maxlength="${limits.answer}" required placeholder="填入结论、过程或例子"></textarea></label>
        <label>来源 · 选填<textarea name="source" maxlength="${limits.source}" rows="2" placeholder="出处或摘录"></textarea></label>
        <div class="km-actions"><small>仅保存在本机</small>
          <button type="submit" class="km-main">保存卡片</button></div>
      </form>`,
    )
    const form = $(dialog, 'form')
    for (const key of ['question', 'answer', 'source']) form.elements[key].value = text(seed[key])
    form.onkeydown = (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault()
        if (!event.repeat) form.requestSubmit()
      }
    }
    form.onsubmit = async (event) => {
      event.preventDefault()
      const card = makeCard(Object.fromEntries(new FormData(form)))
      if (!card) return report('请填写问题和答案。问题最多 512 字，答案 32000 字，来源 4000 字。')
      if (cards.some((c) => c !== original && duplicate(c, card)))
        return report('这张卡片已在卡盒。')
      const next = original
        ? cards.map((c) =>
            c === original
              ? { ...c, question: card.question, answer: card.answer, source: card.source }
              : c,
          )
        : [card, ...cards]
      if (await apply(next)) {
        close()
        search.value = ''
        showList()
        notify('知识卡已保存')
      }
    }
  }
  function detail(card) {
    panel(
      '知识卡片',
      `
      <h3></h3><div class="km-paper"></div><p class="km-source"></p>
      <div class="km-actions">
        <button data-edit>编辑</button><button data-export>导出 Markdown</button>
        <button data-remove class="km-remove">删除</button>
      </div>
      <div class="km-actions">
        <button data-journal>${icon('pen', 16)}写进日记</button>
        <button data-review class="km-main">考考我</button>
      </div>`,
    )
    put(dialog, 'h3', card.question)
    put(dialog, '.km-paper', card.answer)
    put(dialog, '.km-source', card.source ? '来源 · ' + card.source : '')
    $(dialog, '[data-edit]').onclick = () => openCard(card, card)
    $(dialog, '[data-review]').onclick = () => quiz(card)
    $(dialog, '[data-journal]').onclick = () => {
      close()
      writeDiary('学习摘记 · ' + card.question + '\n\n' + card.answer)
    }
    const remove = $(dialog, '[data-remove]')
    remove.onclick = async () => {
      if (remove.textContent === '删除') {
        remove.textContent = '确认删除'
        return report('将删除这张卡片及复习进度。已连接的卡盒也会同步删除。')
      }
      if (await apply(cards.filter((c) => c !== card))) close()
    }
    const download = $(dialog, '[data-export]')
    download.onclick = async () => {
      download.disabled = true
      try {
        if (await exportText('markdown', toMarkdown(card))) report('已导出 Markdown。')
      } catch {
        report('无法导出，请检查保存位置。')
      } finally {
        download.disabled = false
      }
    }
  }

  function quiz(card) {
    panel(
      '考考我',
      `<h3></h3>
      <label>我的回想 · 关闭后清空<textarea rows="3" maxlength="3000" placeholder="用自己的话试答，或先在心里想一遍"></textarea></label>
      <div class="km-paper" hidden></div>
      <div class="km-actions"><button class="km-main" data-reveal>查看答案</button></div>`,
    )
    put(dialog, 'h3', card.question)
    $(dialog, '[data-reveal]').onclick = () => {
      const answer = $(dialog, '.km-paper')
      answer.textContent = card.answer
      answer.hidden = false
      const actions = $(dialog, '.km-actions')
      actions.replaceChildren()
      const today = dayKey()
      for (const [level, label] of [
        [1, '再练'],
        [3, '熟悉'],
        [7, '掌握'],
      ]) {
        const button = document.createElement('button')
        const score = rate(card, level, today)
        button.textContent = label + ' · ' + score.interval + ' 天'
        button.onclick = async () => {
          const next = rate(card, level)
          if (await apply(cards.map((c) => (c === card ? next : c)))) {
            const remaining = queue(cards)
            if (remaining.length) quiz(remaining[0])
            else {
              close()
              notify('今日复习完成，已排好下次自测。')
            }
          }
        }
        actions.append(button)
      }
      actions.firstElementChild.focus({ preventScroll: true })
      answer.scrollIntoView({ block: 'nearest' })
    }
  }

  const head = (glyph, title, tools) =>
    `<div class="km-head">${icon(glyph)}<strong>${title}</strong>${tools}</div>`
  library.insertAdjacentHTML(
    'afterbegin',
    `
    <div class="km-body">
      ${head(
        'doc',
        '知识卡盒',
        `<small></small>
        <button data-import>${icon('importLog', 16)}导入</button>
        <button data-new aria-label="新建知识卡">${icon('plus', 19)}</button>`,
      )}
      <label class="km-search">${icon('search', 17)}
        <input type="search" aria-label="搜索知识卡片" placeholder="搜索问题、答案或来源" maxlength="200">
      </label>
      <div class="km-list"></div>
    </div>`,
  )
  const search = $(library, '[type=search]')
  $(library, '[data-new]').onclick = () => openCard()
  $(library, '[data-import]').onclick = choose
  search.oninput = showList
  function showList() {
    const list = $(library, '.km-list')
    const term = search.value.trim().toLowerCase()
    list.replaceChildren()
    put(library, 'small', String(cards.length))
    for (const card of cards) {
      if (
        term &&
        ![card.question, card.answer, card.source].some((s) => s.toLowerCase().includes(term))
      )
        continue
      const entry = document.createElement('button')
      entry.innerHTML = `<span></span>${icon('arrow2', 16)}`
      put(entry, 'span', card.question)
      entry.onclick = () => detail(card)
      list.append(entry)
    }
    if (!cards.length) {
      list.innerHTML = `<button class="km-empty">
        <i>${icon('doc', 25)}</i><b>导入 KMP 卡片</b><small>选择一份或多份 Markdown</small>
      </button>`
      list.firstElementChild.onclick = choose
    } else if (!list.childElementCount) list.textContent = '没有匹配的卡片'
  }
  review.innerHTML = `<div class="km-body">
    ${head('orbit', '今日自测', '<small></small>')}
    <div class="km-stat">
      <div class="km-ring">
        <svg viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="6" aria-hidden="true">
          <circle cx="50" cy="50" r="46" opacity=".13"/>
          <circle cx="50" cy="50" r="46" pathLength="100" stroke-linecap="round" transform="rotate(-90 50 50)"/>
        </svg>
        <b></b><small>待复习</small>
      </div>
      <div><small></small><p></p></div>
    </div>
    <div class="km-actions"><button data-new>${icon('plus', 15)}新建</button>
      <button class="km-main"></button></div>
    </div>`
  $(review, '[data-new]').onclick = () => openCard()
  function showReview() {
    const today = dayKey()
    const pending = queue(cards, today)
    const done = cards.filter((c) => c.last === today).length
    const upcoming = cards.slice().sort((a, b) => a.due.localeCompare(b.due))[0]
    put(review, '.km-head small', '已完成 ' + done)
    $(review, 'circle:last-child').setAttribute(
      'stroke-dasharray',
      (done * 100) / (pending.length + done || 1) + ' 100',
    )
    put(review, '.km-ring b', String(pending.length))
    put(
      review,
      '.km-ring + div small',
      pending.length ? '下一题' : upcoming ? '复习计划' : 'KMP · 记忆练习',
    )
    put(
      review,
      'p',
      pending[0]?.question ||
        (upcoming ? '下次复习 ' + upcoming.due : '添加知识卡，安排第一次自测'),
    )
    const start = $(review, '.km-main')
    start.textContent = pending.length ? '开始自测' : upcoming ? '提前练习' : '导入卡片'
    start.onclick = upcoming ? () => quiz(pending[0] || upcoming) : choose
  }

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
      $(root, '[data-lookup]').onclick = () => {
        const found = relatedCards(cards, quote.value)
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
      if (preview) $(root, '.km-matches').hidden = true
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
    $(root, '[data-card]').onclick = () => openCard({ answer: quote.value })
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
  function openAsk(excerpt, mode = '讲解') {
    if (busy) return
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

  function refresh() {
    showReview()
    showList()
  }
  let timer,
    active = false
  function tick() {
    clearTimeout(timer)
    if (document.hidden || !active) return
    showReview()
    const midnight = new Date().setHours(24, 0, 0, 0)
    timer = setTimeout(tick, Math.max(1000, midnight - Date.now() + 100))
  }
  document.addEventListener('visibilitychange', tick)
  refresh()
  return {
    openAsk,
    openCard,
    ready: () => !locked && !busy && !reading && !dialog.open,
    syncRows(list) {
      return this.ready() && apply(list)
    },
    setActive(enabled) {
      const on = enabled('kmpReview')
      if (on === active) return
      active = on
      tick()
    },
  }
}
