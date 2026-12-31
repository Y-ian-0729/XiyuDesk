import { publish } from './work-events.js'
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
  let busy = false,
    lastRating,
    shortcut,
    confirmClose
  const { kmpCards: library, kmpReview: review, kmpAsk: ask } = nodes
  const dialog = document.createElement('dialog')
  dialog.className = 'km-dialog'
  dialog.setAttribute('aria-labelledby', 'km-title')
  document.body.append(dialog)
  dialog.onkeydown = (event) => {
    event.stopPropagation()
    if (!busy && !event.isComposing) shortcut?.(event)
  }
  const requestClose = () => {
    if (!busy && (!confirmClose || confirmClose())) close()
  }
  dialog.oncancel = (event) => {
    event.preventDefault()
    requestClose()
  }
  function close() {
    if (busy) return
    shortcut = confirmClose = undefined
    dialog.close()
    dialog.replaceChildren()
  }
  function panel(title, body) {
    shortcut = confirmClose = undefined
    dialog.innerHTML = `<div class="km-head"><h2 id="km-title"></h2>
      <button type="button" class="km-close" aria-label="关闭学习面板">${icon('x')}</button></div>
      ${body}<div class="km-error" role="status"></div>`
    put(dialog, 'h2', title)
    $(dialog, '.km-close').onclick = requestClose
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
    lastRating = undefined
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
        resetSearch()
      }
      notify(`导入 ${incoming.length - repeated} 张 · 重复 ${repeated} 张 · 无法读取 ${ignored} 张`)
    } finally {
      reading = false
    }
  }
  const choose = () => {
    if (!reading && !busy) picker.click()
  }

  function openCard(seed = {}, original, readers) {
    if (busy) return
    panel(
      original ? '编辑知识卡' : '新建知识卡',
      `
      <form>
        <label>问题<textarea name="question" maxlength="${limits.question}" rows="2" required placeholder="给自己留一道能回想的问题"></textarea></label>
        <label>答案<textarea name="answer" rows="7" maxlength="${limits.answer}" required placeholder="填入结论、过程或例子"></textarea></label>
        <label>来源 · 选填<textarea name="source" maxlength="${limits.source}" rows="2" placeholder="出处或摘录"></textarea></label>
        <div class="km-actions">${original ? '<button type="button" data-back>返回阅读</button>' : '<small>仅保存在本机</small>'}
          <button type="submit" class="km-main" aria-keyshortcuts="Control+Enter">保存卡片 <kbd>Ctrl ↵</kbd></button></div>
          <div class="km-discard" hidden role="alert"><small>卡片尚未保存</small><button type="button" data-stay>继续编辑</button><button type="button" data-abandon>放弃修改</button></div>
      </form>`,
    )
    const form = $(dialog, 'form')
    for (const key of ['question', 'answer', 'source']) form.elements[key].value = text(seed[key])
    const initial = new FormData(form)
    const prompt = $(form, '.km-discard')
    let discard
    const check = (done) => {
      const dirty = [...initial].some(([key, value]) => form.elements[key].value !== value)
      if (!dirty) return true
      discard = done
      prompt.hidden = false
      $(prompt, '[data-stay]').focus()
      return false
    }
    confirmClose = () => check(close)
    if (original) {
      const back = () => detail(original, readers)
      $(form, '[data-back]').onclick = () => {
        if (check(back)) back()
      }
    }
    $(prompt, '[data-abandon]').onclick = () => discard()
    $(prompt, '[data-stay]').onclick = () => {
      prompt.hidden = true
      form.elements.answer.focus()
    }
    form.oninput = () => {
      prompt.hidden = true
    }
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
        if (!original) resetSearch()
        notify('知识卡已保存')
        publish('card.saved', { title: card.question })
      }
    }
  }
  function detail(card, readers = visible) {
    if (busy) return
    const position = readers.indexOf(card)
    panel(
      '知识卡片',
      `
      <div class="km-browse">
        <button data-previous aria-keyshortcuts="ArrowLeft" aria-label="上一张" title="上一张 (←)">${icon('back', 16)}</button>
        <small>${position + 1} / ${readers.length}</small>
        <button data-next aria-keyshortcuts="ArrowRight" aria-label="下一张" title="下一张 (→)">${icon('arrow', 16)}</button>
        <small data-due></small>
      </div>
      <h3></h3><div class="km-paper" tabindex="0"></div><p class="km-source"></p>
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
    put(dialog, '[data-due]', card.due ? '复习日期 ' + card.due : '未复习')
    const prev = $(dialog, '[data-previous]'),
      next = $(dialog, '[data-next]')
    prev.disabled = position <= 0
    next.disabled = position < 0 || position >= readers.length - 1
    prev.onclick = () => detail(readers[position - 1], readers)
    next.onclick = () => detail(readers[position + 1], readers)
    shortcut = (e) => {
      if (e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        ;(e.key === 'ArrowLeft' ? prev : next).click()
      }
    }
    $(dialog, '.km-paper').focus({ preventScroll: true })
    $(dialog, '[data-edit]').onclick = () => openCard(card, card, readers)
    $(dialog, '[data-review]').onclick = () => quiz([card])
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

  // A round visits each scheduled card once. Skipping never writes a grade.
  async function undoGrade(reopen) {
    const last = lastRating
    if (!last || busy || !cards.includes(last.after)) return
    if (await apply(cards.map((c) => (c === last.after ? last.before : c)))) {
      if (reopen) quiz(last.round, last.index)
      else notify('已恢复上次评分前的复习安排。')
    }
  }
  function quiz(round, index = 0) {
    if (busy) return
    const card = round[index]
    const count = round.length
    const hasUndo = lastRating?.round === round && lastRating.index === index - 1
    panel(
      '考考我',
      `<div class="km-round">
        <span>本轮 ${index + 1} / ${count}</span><progress max="${count}" value="${index + 1}" aria-label="本轮进度"></progress>
        ${hasUndo ? '<button data-undo>撤销上题评分</button>' : ''}
      </div><h3></h3>
      <label>我的回想 · 关闭后清空<textarea rows="3" maxlength="3000" placeholder="用自己的话试答，或先在心里想一遍"></textarea></label>
      <div class="km-paper" hidden tabindex="0"></div>
      <div class="km-actions"><button class="km-main" data-reveal aria-keyshortcuts="Control+Enter">查看答案 <kbd>Ctrl ↵</kbd></button>${index + 1 < count ? '<button data-skip title="不评分，留待下次自测">跳过</button>' : ''}</div>`,
    )
    put(dialog, 'h3', card.question)
    const recall = $(dialog, 'textarea')
    recall.focus()
    const reveal = $(dialog, '[data-reveal]')
    const actions = $(dialog, '.km-actions')
    const skip = $(dialog, '[data-skip]')
    if (skip) skip.onclick = () => quiz(round, index + 1)
    if (hasUndo) $(dialog, '[data-undo]').onclick = () => undoGrade(true)
    shortcut = (e) => {
      if (e.shiftKey || e.altKey || e.repeat) return
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'Enter' && reveal.isConnected) {
          e.preventDefault()
          reveal.click()
        }
        return
      }
      if (e.target !== recall && /^[123]$/.test(e.key)) {
        const grade = $(actions, '[data-grade="' + e.key + '"]')
        if (grade) {
          e.preventDefault()
          grade.click()
        }
      }
    }
    reveal.onclick = () => {
      const answer = $(dialog, '.km-paper')
      answer.textContent = card.answer
      answer.hidden = false
      actions.replaceChildren()
      const today = dayKey()
      for (const [level, label] of [
        [1, '再练'],
        [3, '熟悉'],
        [7, '掌握'],
      ]) {
        const button = document.createElement('button')
        const score = rate(card, level, today)
        const key = String(actions.childElementCount + 1)
        button.dataset.grade = key
        button.setAttribute('aria-keyshortcuts', key)
        button.title = '下次复习 ' + score.due
        button.textContent = label + ' · ' + score.interval + ' 天'
        const hint = document.createElement('kbd')
        hint.textContent = key
        button.prepend(hint)
        button.onclick = async () => {
          const next = rate(card, level)
          if (await apply(cards.map((c) => (c === card ? next : c)))) {
            lastRating = { before: card, after: next, round, index }
            showReview()
            if (index + 1 < count) quiz(round, index + 1)
            else {
              close()
              const left = queue(cards).length
              notify(
                left
                  ? '已保存评分，今天还有 ' + left + ' 张待复习。'
                  : '今日复习完成，已排好下次自测。',
              )
            }
          }
        }
        actions.append(button)
      }
      answer.focus({ preventScroll: true })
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
      <div class="km-search">
        <label>${icon('search', 17)}
          <input type="search" aria-label="搜索知识卡片" placeholder="问题、答案或来源" title="空格组合关键词，按 Enter 阅读" maxlength="200">
        </label>
        <select aria-label="筛选复习状态" data-filter>
          <option value="">全部</option><option value="due">待复习</option>
          <option value="new">新卡</option><option value="done">今日已练</option>
        </select>
      </div>
      <div class="km-list"></div>
    </div>`,
  )
  const search = $(library, '[type=search]')
  const filter = $(library, '[data-filter]')
  const list = $(library, '.km-list')
  let visible = []
  $(library, '[data-new]').onclick = () => openCard()
  $(library, '[data-import]').onclick = choose
  const filterChanged = () => {
    list.scrollTop = 0
    showList()
  }
  const resetSearch = () => {
    search.value = filter.value = ''
    filterChanged()
  }
  search.oninput = filter.onchange = filterChanged
  search.onkeydown = (e) => {
    if (!visible.length || e.repeat || e.isComposing) return
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault()
      if (e.key === 'Enter') detail(visible[0])
      else list.firstElementChild.focus()
    }
  }
  list.onkeydown = (e) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    if (e.key === 'ArrowUp') (e.target.previousElementSibling ?? search).focus()
    else e.target.nextElementSibling?.focus()
  }
  function showList() {
    const today = dayKey()
    const terms = search.value.toLowerCase().split(/\s+/).filter(Boolean)
    const selected = filter.value
    const filtered = !!(terms.length || selected)
    visible = cards.filter((card) => {
      if (selected === 'due' && card.due > today) return false
      if (selected === 'new' && card.last) return false
      if (selected === 'done' && card.last !== today) return false
      if (!terms.length) return true
      const fields = [card.question, card.answer, card.source].join('\n').toLowerCase()
      return terms.every((word) => fields.includes(word))
    })
    const fragment = document.createDocumentFragment()
    put(
      library,
      '.km-head small',
      filtered ? visible.length + ' / ' + cards.length : String(cards.length),
    )
    for (const card of visible) {
      const entry = document.createElement('button')
      entry.innerHTML = '<span></span><small></small>' + icon('next', 14)
      put(entry, 'span', card.question)
      const due = card.due <= today
      const label =
        card.last === today
          ? '已练'
          : !due
            ? card.due.slice(5).replace('-', '/')
            : !card.last
              ? '新卡'
              : card.due === today
                ? '今天'
                : '已到期'
      put(entry, 'small', label)
      entry.dataset.due = String(due)
      entry.title = card.question + (card.due ? ' · 复习日期 ' + card.due : '')
      entry.onclick = () => detail(card)
      fragment.append(entry)
    }
    list.replaceChildren(fragment)
    if (!visible.length && filtered) {
      list.innerHTML = '<div class="km-no-results"><small></small><button>清除筛选</button></div>'
      put(
        list,
        'small',
        selected === 'due' && !terms.length ? '今天的卡片已复习完毕' : '没有匹配的卡片',
      )
      $(list, 'button').onclick = () => {
        resetSearch()
        search.focus()
      }
    } else if (!cards.length) {
      list.innerHTML = `<button class="km-empty">
        <i>${icon('doc', 25)}</i><b>新建第一张卡片</b><small>也可从右上角导入 Markdown</small>
      </button>`
      list.firstElementChild.onclick = () => openCard()
    }
  }
  review.innerHTML = `<div class="km-body">
    ${head('orbit', '今日自测', '<button data-undo hidden title="恢复上次评分前的间隔和日期">撤销评分</button><small></small>')}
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
    <div class="km-plan"><small>未来七天 · 点日期预览到期卡片</small><div></div></div>
    <div class="km-actions"><button data-new>${icon('plus', 15)}新建</button>
      <button class="km-main"></button></div>
    </div>`
  $(review, '[data-new]').onclick = () => openCard()
  $(review, '[data-undo]').onclick = () => undoGrade(false)
  function reviewPlan(today, pending) {
    const start = Date.parse(today + 'T00:00:00Z')
    const slots = Array.from({ length: 7 }, (_, i) => {
      const date = new Date(start + i * 86400000).toISOString().slice(0, 10)
      return { date, group: i ? cards.filter((card) => card.due === date) : pending }
    })
    const max = Math.max(1, ...slots.map(({ group }) => group.length))
    $(review, '.km-plan div').replaceChildren(
      ...slots.map(({ date, group }, i) => {
        const button = document.createElement('button')
        const amount = group.length
        const name = i ? date.slice(5).replace('-', '/') : '今天'
        button.title = date + ' · ' + amount + ' 张'
        button.setAttribute('aria-label', button.title)
        button.disabled = !amount
        button.innerHTML =
          '<span>' +
          (amount || '–') +
          '</span><i style="height:' +
          Math.max(3, Math.round((amount / max) * 30)) +
          'px"></i>' +
          name
        button.onclick = () => detail(group[0], group)
        return button
      }),
    )
  }
  function showReview() {
    const today = dayKey()
    $(review, '[data-undo]').hidden = lastRating?.after.last !== today
    const pending = queue(cards, today)
    reviewPlan(today, pending)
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
    start.onclick = upcoming ? () => quiz(pending.length ? pending : [upcoming]) : choose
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
    showList()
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
      const on = enabled('kmpReview') || enabled('kmpCards')
      if (on === active) return
      active = on
      tick()
    },
  }
}
