import * as activity from './modules.js'
activity.registerCalls?.('moyi')
import { publish } from './work-events.js'
import {
  localDay,
  timeStamp,
  validDay,
  moods,
  weather,
  maxBackup,
  maxText,
  notebook,
  readMoyi,
  mergeDiary,
  moyiCopy,
  summarize,
} from './moyi-data.js'

const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const latest = (items) => [...items].sort((a, b) => b.at.localeCompare(a.at))
const pad = (n) => String(n).padStart(2, '0')
const moodLabel = (m) => (m ? '<i style="--tone:' + moods[m][1] + '"></i>' + moods[m][0] : '')
const feels =
  '<div class="my-feels">' +
  Object.entries(moods)
    .map(
      ([m, [name, tone]]) =>
        '<button type="button" data-mood="' +
        m +
        '" style="--tone:' +
        tone +
        '"><i></i>' +
        name +
        '</button>',
    )
    .join('') +
  '</div>'
function distribution(summary) {
  const marks = summary.distribution
  return (
    '<div class="my-ribbon">' +
    marks
      .map(([m, n]) => '<span style="flex:' + n + ';background:' + moods[m][1] + '"></span>')
      .join('') +
    '</div><div class="my-legend">' +
    (marks.length
      ? marks.map(([m, n]) => '<span>' + moodLabel(m) + ' ' + n + '</span>').join('')
      : '记录心情后在这里查看分布') +
    '</div>'
  )
}

export function createMoyi({ nodes, store, notify, icon, exportText, makeCard }) {
  const { moyiWrite: write, moyiMood: calendar, moyiReview: review } = nodes
  const drafts = new Map()
  let entries = [],
    locked = false,
    busy = false,
    timer
  try {
    entries = notebook(store.get())
  } catch (error) {
    locked = true
    notify(error.message)
  }
  const dialog = document.createElement('dialog')
  dialog.className = 'my-modal'
  dialog.setAttribute('aria-labelledby', 'my-heading')
  document.body.append(dialog)
  const find = (s) => dialog.querySelector(s)
  const action = (a) => find('[data-my="' + a + '"]')
  const button = (a, label, cls = '') =>
    '<button type="button" data-my="' + a + '" class="' + cls + '">' + label + '</button>'
  const glyph = (a, label, name) =>
    '<button type="button" data-my="' +
    a +
    '" title="' +
    label +
    '" aria-label="' +
    label +
    '" class="my-icon">' +
    icon(name, 17) +
    '</button>'
  const head = (name, title, right) =>
    '<div class="my-head">' + icon(name, 18) + '<b>' + title + '</b>' + right + '</div>'
  const warn = (text) => {
    const field = find('.my-warning')
    if (field) field.textContent = text
  }
  let day = localDay(),
    month = day.slice(0, 7),
    active = false
  // Large views only show aggregate counts and mood, never entry text.
  function lastWeek() {
    const end = Date.parse(day + 'T00:00:00Z')
    const dates = Array.from({ length: 7 }, (_, i) =>
      new Date(end + (i - 6) * 86400000).toISOString().slice(0, 10),
    )
    const history = new Map(dates.map((date) => [date, { count: 0 }]))
    for (const entry of entries) {
      const slot = history.get(entry.at.slice(0, 10))
      if (!slot) continue
      slot.count++
      if (!slot.last || slot.last.at < entry.at) slot.last = entry
    }
    const max = Math.max(1, ...Array.from(history.values(), (slot) => slot.count))
    return (
      '<div class="my-recent"><small>最近七天 · 点日期查看或补写</small><div>' +
      dates
        .map((date) => {
          const { count, last } = history.get(date)
          const tone = moods[last?.mood]?.[1] || 'var(--tint)'
          const name = date === day ? '今天' : date.slice(5).replace('-', '/')
          const label = date + ' · ' + (count ? count + ' 篇' : '补写日记')
          return (
            '<button data-recent="' +
            date +
            '" title="' +
            label +
            '" aria-label="' +
            label +
            '" style="--tone:' +
            tone +
            '"><span>' +
            (count || '–') +
            '</span><i style="height:' +
            Math.max(3, Math.round((count / max) * 30)) +
            'px"></i>' +
            name +
            '</button>'
          )
        })
        .join('') +
      '</div></div>'
    )
  }
  function openRecent(date) {
    if (entries.some((e) => e.at.startsWith(date))) browse(date)
    else openDiary('', date)
  }
  function draw(...args) {
    return activity.measuring ? activity.measure('moyi', drawNow, args) : drawNow(...args)
  }
  function drawNow() {
    const recent = lastWeek()
    const sum = summarize(entries, day.slice(0, 7), day)
    const saved = entries.filter((e) => e.at.startsWith(day)).length
    const caption = saved ? '今天已写 ' + saved + ' 篇' : '今天的心情'
    const draft = [...drafts.values()].at(-1)
    write.innerHTML =
      '<div class="my-panel my-pad">' +
      head('pen', '墨忆速记', button('browse', '全部 · ' + entries.length)) +
      '<div class="my-caption"><time>' +
      Number(day.slice(5, 7)) +
      ' 月 ' +
      Number(day.slice(-2)) +
      ' 日</time><span>' +
      caption +
      '</span></div>' +
      feels +
      recent +
      '<div class="my-foot">' +
      glyph('import', '导入墨忆备份', 'importLog') +
      button('new', icon('pen', 15) + (draft ? '继续草稿' : '写一篇日记'), 'my-main') +
      '</div></div>'
    write.onclick = (event) => {
      const target = event.target.closest('button')
      if (!target) return
      if (target.dataset.recent) return openRecent(target.dataset.recent)
      if (target.dataset.mood) return editor({ ...empty('', day), mood: target.dataset.mood })
      if (target.dataset.my === 'import') return importView()
      if (target.dataset.my === 'browse') return browse()
      if (draft) return editor(draft)
      openDiary()
    }
    const total = sum.distribution.reduce((n, [, count]) => n + count, 0)
    let start = 0
    const segments = sum.distribution.map(([m, count]) => {
      const from = start
      start += count
      return moods[m][1] + ' ' + (from / total) * 100 + '% ' + (start / total) * 100 + '%'
    })
    review.innerHTML =
      '<div class="my-panel my-review">' +
      head('history', '时光回顾', button('year', '年报 ' + icon('next', 14))) +
      '<div class="my-report"><div class="my-ring" style="--ring:' +
      (segments.join(',') || '#384661 0 100%') +
      '"><div><b>' +
      sum.count +
      '</b>本月篇数</div></div>' +
      '<div class="my-metrics"><span><b>' +
      sum.days.size +
      '</b>记录天数</span>' +
      '<span><b>' +
      sum.streak +
      '</b>连续天数</span></div></div>' +
      distribution(sum) +
      recent +
      '<div class="my-foot">' +
      button('look', icon('history', 15) + ' 翻阅日记') +
      button('add', icon('plus', 16) + ' 记一笔') +
      '</div></div>'
    review.onclick = (event) => {
      const target = event.target.closest('button')
      if (target?.dataset.recent) return openRecent(target.dataset.recent)
      const id = target?.dataset.my
      if (id === 'year') yearly(Number(day.slice(0, 4)))
      if (id === 'look') browse()
      if (id === 'add') openDiary()
    }
    paintMonth()
  }
  function paintMonth(...args) {
    return activity.measuring
      ? activity.measure('moyi', paintMonthNow, args)
      : paintMonthNow(...args)
  }
  function paintMonthNow() {
    const [year, index] = month.split('-').map(Number)
    const start = new Date(month + '-01T00:00:00Z')
    const offset = (start.getUTCDay() + 6) % 7
    start.setUTCMonth(index, 0)
    const count = start.getUTCDate()
    const { days } = summarize(entries, month, day)
    const counts = new Map()
    for (const e of entries) {
      const date = e.at.slice(0, 10)
      counts.set(date, (counts.get(date) ?? 0) + 1)
    }
    const rows = Math.ceil((count + offset) / 7)
    let grid = ''
    for (let i = 1; i <= count; i++) {
      const date = month + '-' + pad(i),
        e = days.get(date)
      const label = e
        ? counts.get(date) + ' 篇日记' + (e.mood ? ' · ' + moods[e.mood][0] : '')
        : '写日记'
      grid +=
        '<button type="button" data-day="' +
        date +
        '" title="' +
        date +
        ' · ' +
        label +
        '" aria-label="' +
        date +
        ' ' +
        label +
        '" ' +
        (day === date ? 'aria-current="date" ' : '') +
        'style="' +
        (i === 1 ? 'grid-column:' + (offset + 1) + ';' : '') +
        (e ? '--tone:' + (moods[e.mood]?.[1] || '#bacfe2') : '') +
        '">' +
        i +
        (e ? '<i></i>' : '') +
        '</button>'
    }
    calendar.innerHTML =
      '<div class="my-panel my-month">' +
      head('calendar', '心情月历', button('current', '今天')) +
      '<div class="my-nav">' +
      glyph('prev', '上个月', 'back') +
      '<b>' +
      year +
      ' 年 ' +
      index +
      ' 月</b>' +
      glyph('next', '下个月', 'arrow') +
      '</div>' +
      '<div class="my-week">' +
      [...'一二三四五六日'].map((d) => '<span>' + d + '</span>').join('') +
      '</div><div class="my-grid" style="grid-template-rows:repeat(' +
      rows +
      ',1fr)">' +
      grid +
      '</div></div>'
    calendar.onclick = (event) => {
      const target = event.target.closest('button')
      if (!target) return
      const date = target.dataset.day
      if (date) return days.has(date) ? browse(date) : openDiary('', date)
      const shift = target.dataset.my === 'prev' ? -1 : 1
      const cursor = new Date(month + '-01T00:00:00Z')
      cursor.setUTCMonth(index - 1 + shift)
      if (target.dataset.my === 'current') month = day.slice(0, 7)
      else if (cursor.getUTCFullYear() > 0 && cursor.getUTCFullYear() < 10000)
        month = cursor.toISOString().slice(0, 7)
      paintMonth()
    }
  }

  function schedule() {
    clearTimeout(timer)
    if (!active || document.hidden) return
    const today = localDay()
    if (today !== day) {
      if (month === day.slice(0, 7)) month = today.slice(0, 7)
      day = today
      draw()
    }
    const end = new Date()
    timer = setTimeout(schedule, Math.max(1000, end.setHours(24, 0, 0, 80) - Date.now()))
  }
  document.addEventListener('visibilitychange', schedule)
  function leave() {
    if (busy) return
    dialog.close()
    dialog.replaceChildren()
    draw()
  }
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault()
    leave()
  })
  for (const name of ['keydown', 'click', 'input', 'change', 'submit']) {
    dialog.addEventListener(name, (e) => e.stopPropagation())
  }
  function panel(...args) {
    return activity.measuring ? activity.measure('moyi', panelNow, args) : panelNow(...args)
  }
  function panelNow(title, body) {
    dialog.innerHTML =
      '<div class="my-head">' +
      icon('pen', 20) +
      '<b id="my-heading">' +
      title +
      '</b>' +
      glyph('close', '关闭墨忆', 'x') +
      '</div>' +
      body +
      '<div class="my-warning" role="status"></div>'
    action('close').onclick = leave
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
  }
  async function guarded(work) {
    if (busy) return false
    busy = true
    dialog.inert = true
    try {
      return await work()
    } catch (err) {
      warn(err.message)
      return false
    } finally {
      dialog.inert = false
      busy = false
    }
  }
  async function save(next) {
    if (locked) {
      warn('无法读取原记录，本次操作未保存。')
      return false
    }
    const success = await guarded(() => store.save({ version: 1, entries: next }))
    if (!success) {
      warn('保存失败，原记录已保留。请检查本机可用空间或缩减文字。')
      return false
    }
    entries = next
    draw()
    return true
  }

  function empty(text, date) {
    const now = timeStamp()
    return {
      id: crypto.randomUUID(),
      title: '',
      text,
      at: date + now.slice(10),
      updated: now,
      mood: null,
      weather: null,
      tags: [],
    }
  }
  function openDiary(text = '', date = localDay()) {
    if (busy) return
    if (typeof text !== 'string' || text.length > maxText)
      return notify('一篇日记最多 20000 个字符。')
    editor(empty(text, validDay(date) ? date : localDay()))
  }
  function editor(entry, back) {
    if (busy) return
    const original = entries.find((e) => e.id === entry.id)
    const e = drafts.get(entry.id) || entry
    const options = Object.entries(weather)
      .map(([k, n]) => '<option value="' + k + '">' + n + '</option>')
      .join('')
    panel(
      original ? '编辑日记' : '写一篇日记',
      '<form class="my-writing"><div class="my-line"><input type="date" aria-label="日记日期" min="0001-01-01" max="9999-12-31" required>' +
        '<select aria-label="天气"><option value="">天气</option>' +
        options +
        '</select></div>' +
        feels +
        '<input class="my-title" maxlength="160" aria-label="日记标题" placeholder="标题（选填）">' +
        '<textarea aria-label="日记正文" maxlength="' +
        maxText +
        '" placeholder="今天有什么值得留下？" spellcheck="false"></textarea>' +
        '<input class="my-tags" aria-label="日记标签" maxlength="1000" placeholder="标签（用逗号分隔）">' +
        '<div class="my-guidance"><small>退出后清除草稿 · Ctrl + Enter 保存</small><small data-counter></small></div>' +
        '<div class="my-line">' +
        (back ? button('back', '列表') : '') +
        button('discard', '放弃草稿') +
        (original ? button('remove', '删除', 'my-danger') : '') +
        '<span></span>' +
        (makeCard ? button('card', '转为知识卡') : '') +
        '<button type="submit" class="my-main">保存日记</button></div></form>',
    )
    const date = find('input[type=date]'),
      title = find('.my-title'),
      text = find('textarea'),
      tags = find('.my-tags'),
      sky = find('select'),
      form = find('form')
    title.value = e.title
    text.value = e.text
    tags.value = e.tags.join('，')
    date.value = e.at.slice(0, 10)
    sky.value = e.weather || ''
    if (back) action('back').onclick = back
    let mood = e.mood
    const count = () => {
      find('[data-counter]').textContent =
        (drafts.has(e.id) ? '草稿 · ' : '') + text.value.trim().length + ' 字'
    }
    count()
    const update = () => {
      const value = {
        id: e.id,
        title: title.value,
        text: text.value,
        mood,
        weather: sky.value || null,
        tags: tags.value
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
        at: (date.value || e.at.slice(0, 10)) + e.at.slice(10),
        updated: timeStamp(),
      }
      // The most recently edited draft is the one the desktop resumes.
      drafts.delete(e.id)
      drafts.set(e.id, value)
      count()
      return value
    }
    if (!original && e.text) update()
    form.oninput = update
    function paintMood() {
      for (const btn of form.querySelectorAll('[data-mood]')) {
        btn.setAttribute('aria-pressed', String(mood === btn.dataset.mood))
        btn.onclick = () => {
          mood = mood === btn.dataset.mood ? null : btn.dataset.mood
          paintMood()
          update()
        }
      }
    }
    paintMood()
    form.onkeydown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
        event.preventDefault()
        form.requestSubmit()
      }
    }
    form.onsubmit = async (event) => {
      event.preventDefault()
      if (busy) return
      const value = update()
      if (!validDay(date.value)) return warn('请选择有效日期。')
      if (!value.title.trim() && !value.text.trim()) return warn('请写下标题或正文。')
      if (value.tags.length > 20 || value.tags.some((t) => t.length > 48))
        return warn('最多 20 个标签，每个标签不超过 48 个字符。')
      const others = entries.filter((item) => item.id !== value.id)
      let next
      try {
        next = mergeDiary(others, [value])
      } catch (err) {
        return warn(err.message)
      }
      if (await save(next)) {
        month = date.value.slice(0, 7)
        drafts.delete(e.id)
        leave()
        notify('日记已保存至本机')
        publish('diary.saved', { title: value.title.trim() || '日记', date: date.value })
      }
    }
    const confirm = (name, done) => {
      const btn = action(name)
      btn.onclick = () => {
        if (btn.hasAttribute('data-confirm')) return done()
        btn.textContent = '确认' + btn.textContent
        btn.setAttribute('data-confirm', '')
        if (name === 'remove') warn('删除后，已连接的墨忆日记也会同步删除。')
        else warn('放弃后无法找回尚未保存的内容。')
      }
    }
    confirm('discard', () => {
      drafts.delete(e.id)
      leave()
    })
    if (original)
      confirm('remove', async () => {
        if (await save(entries.filter((item) => item.id !== e.id))) {
          drafts.delete(e.id)
          if (back) back()
          else browse()
        }
      })
    if (makeCard)
      action('card').onclick = () => {
        if (!text.value.trim()) return warn('请先写下日记正文。')
        const data = {
          question: title.value.trim(),
          answer: text.value,
          source: '墨忆 · ' + date.value,
        }
        leave()
        makeCard(data)
      }
    text.focus()
  }

  function browse(period = '', state = {}) {
    if (busy) return
    panel(
      period || '我的日记',
      '<div class="my-line">' +
        button('new', icon('plus', 15) + ' 写日记', 'my-main') +
        (period ? button('all', '所有日期') : '') +
        '<span></span>' +
        button('import', '导入备份') +
        button('export', '导出副本') +
        '</div>' +
        '<div class="my-filters"><input type="search" aria-label="查找日记" placeholder="日期、正文、标签… 空格组合搜索" maxlength="200">' +
        '<select aria-label="日记筛选"><option value="">全部日记</option><option value="draft">草稿</option>' +
        Object.entries(moods)
          .map(([key, [name]]) => '<option value="' + key + '">' + name + '</option>')
          .join('') +
        '</select></div><div class="my-results"><small role="status"></small>' +
        button('clear', '清除筛选') +
        button('read', '连读 ' + icon('arrow', 15)) +
        '</div>' +
        '<div class="my-list my-browse"></div><small>只在本机查找。按 Enter 连读搜索结果，按 ← / → 翻篇。</small>',
    )
    const list = find('.my-list'),
      input = find('input'),
      filter = find('select')
    const saved = latest(entries).filter((e) => e.at.startsWith(period))
    const pending = latest([...drafts.values()]).filter((e) => e.at.startsWith(period))
    const records = [...pending, ...saved.filter((e) => !drafts.has(e.id))]
    input.value = state.query || ''
    filter.value = state.filter || ''
    const remember = () => ({ query: input.value, filter: filter.value, offset: list.scrollTop })
    function backToList() {
      const selection = remember()
      return () => browse(period, selection)
    }
    let rows
    const drawList = () => {
      const parts = input.value.toLowerCase().split(/\s+/).filter(Boolean)
      const selected = filter.value
      rows = records.filter((e) => {
        if (selected && (selected === 'draft' ? !drafts.has(e.id) : e.mood !== selected))
          return false
        if (!parts.length) return true
        const fields = [e.title, e.text, e.at, moods[e.mood]?.[0], weather[e.weather], ...e.tags]
          .join('\n')
          .toLowerCase()
        return parts.every((word) => fields.includes(word))
      })
      const filtered = !!(parts.length || selected)
      action('clear').hidden = !filtered
      action('read').disabled = !rows.length
      const exportable = filtered ? rows.filter((e) => !drafts.has(e.id)) : saved
      const download = action('export')
      download.disabled = !exportable.length
      download.textContent = filtered ? '导出匹配项' : '导出副本'
      download.title = filtered ? '只导出结果中已保存的日记，跳过草稿' : '导出已保存的日记'
      download.onclick = () => transfer(exportable, backToList())
      find('.my-results small').textContent = filtered
        ? '找到 ' + rows.length + ' / ' + records.length + ' 篇'
        : '共 ' + rows.length + ' 篇' + (pending.length ? ' · ' + pending.length + ' 篇草稿' : '')
      list.innerHTML =
        rows
          .map((e, i) => {
            const heading = (e.title.trim() || e.text.trim() || '空白草稿').slice(0, 120)
            const snippet = e.text && (e.title || parts.length) ? excerpt(e.text, parts) : ''
            return (
              '<div class="my-result"><button type="button" data-entry="' +
              i +
              '" title="编辑日记"><span>' +
              (drafts.has(e.id) ? '草稿 · ' : '') +
              e.at.slice(0, 10) +
              ' &ensp;' +
              moodLabel(e.mood) +
              (e.weather ? ' · ' + weather[e.weather] : '') +
              '</span><b>' +
              esc(heading) +
              '</b>' +
              snippet +
              '</button><button type="button" data-read="' +
              i +
              '">阅读 ' +
              icon('next', 13) +
              '</button></div>'
            )
          })
          .join('') ||
        '<div class="my-empty">' +
          (filtered
            ? '未找到日记，试试其他关键词或清除筛选。'
            : '还没有日记。写一篇，或导入墨忆备份。') +
          '</div>'
      list.scrollTop = 0
    }
    list.onclick = (event) => {
      const row = event.target.closest('button')
      if (!row) return
      if (row.hasAttribute('data-read')) reader(rows, Number(row.dataset.read), backToList())
      else editor(rows[Number(row.dataset.entry)], backToList())
    }
    input.oninput = filter.onchange = drawList
    action('clear').onclick = () => {
      input.value = filter.value = ''
      drawList()
      input.focus()
    }
    action('read').onclick = () => reader(rows, 0, backToList())
    input.onkeydown = (event) => {
      if (event.key === 'Enter' && !event.isComposing && !event.repeat && rows.length) {
        event.preventDefault()
        action('read').click()
      }
    }
    drawList()
    list.scrollTop = state.offset || 0
    if (period) action('all').onclick = () => browse('', { ...remember(), offset: 0 })
    action('new').onclick = () => editor(empty('', validDay(period) ? period : day), backToList())
    action('import').onclick = () => transfer(null, backToList())
    input.focus({ preventScroll: true })
  }

  function excerpt(value, parts) {
    const lower = parts.length ? value.toLowerCase() : ''
    const term = parts.find((word) => lower.includes(word))
    if (!term) return '<small>' + esc(value.slice(0, 75)) + '</small>'
    const index = lower.indexOf(term)
    const start = Math.max(0, index - 14)
    const snippet = value.slice(start, start + 80)
    const at = index - start
    return (
      '<small>' +
      (start ? '…' : '') +
      esc(snippet.slice(0, at)) +
      '<mark>' +
      esc(snippet.slice(at, at + term.length)) +
      '</mark>' +
      esc(snippet.slice(at + term.length)) +
      '</small>'
    )
  }

  // Browsing must not touch a draft, its timestamp, or the editor's saved revision.
  function reader(rows, index, back) {
    const entry = rows[index]
    panel(
      '翻阅日记',
      '<div class="my-nav my-read-nav">' +
        button('back', icon('list', 16) + ' 列表') +
        '<small aria-live="polite">' +
        (index + 1) +
        ' / ' +
        rows.length +
        '</small>' +
        button('edit', icon('pen', 15) + ' 编辑') +
        '</div>' +
        '<article class="my-page" tabindex="0" aria-label="日记内容"><div class="my-date">' +
        (drafts.has(entry.id) ? '草稿 · ' : '') +
        entry.at.slice(0, 10) +
        ' &ensp;' +
        moodLabel(entry.mood) +
        (entry.weather ? ' · ' + weather[entry.weather] : '') +
        '</div>' +
        (entry.title.trim() ? '<h3>' + esc(entry.title) + '</h3>' : '') +
        '<p>' +
        esc(entry.text || '（暂无正文）') +
        '</p>' +
        '<div class="my-chips">' +
        entry.tags.map((t) => '<span># ' + esc(t) + '</span>').join('') +
        '</div></article>' +
        '<div class="my-line">' +
        button('prev', icon('back', 15) + ' 上一篇') +
        '<span></span><small>' +
        entry.text.trim().length +
        ' 字</small><span></span>' +
        button('next', '下一篇 ' + icon('arrow', 15)) +
        '</div>',
    )
    action('back').onclick = back
    action('edit').onclick = () => editor(entry, back)
    action('prev').disabled = !index
    action('next').disabled = index === rows.length - 1
    action('prev').onclick = () => reader(rows, index - 1, back)
    action('next').onclick = () => reader(rows, index + 1, back)
    const page = find('.my-page')
    page.onkeydown = (e) => {
      if (e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || e.isComposing) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        action(e.key === 'ArrowLeft' ? 'prev' : 'next').click()
      }
    }
    page.focus({ preventScroll: true })
  }

  function yearly(year) {
    if (busy) return
    const title = String(year).padStart(4, '0')
    const sum = summarize(entries, title, day)
    const max = Math.max(1, ...sum.months)
    panel(
      '时光回顾',
      '<div class="my-nav">' +
        glyph('prev', '上一年', 'back') +
        '<b>' +
        title +
        ' 年</b>' +
        glyph('next', '下一年', 'arrow') +
        '</div>' +
        '<div class="my-caption">记录 ' +
        sum.days.size +
        ' 天 · 共 ' +
        sum.count +
        ' 篇</div>' +
        '<div class="my-bars">' +
        sum.months
          .map(
            (n, i) =>
              '<button type="button" data-num="' +
              (i + 1) +
              '" title="' +
              (i + 1) +
              ' 月，共 ' +
              n +
              ' 篇" ' +
              (n ? '' : 'disabled') +
              '>' +
              (n || '') +
              '<div style="height:' +
              (n / max) * 75 +
              'px"></div>' +
              (i + 1) +
              '月</button>',
          )
          .join('') +
        '</div>' +
        distribution(sum) +
        '<div class="my-foot">' +
        button('all', '全部日记') +
        button('show', '翻阅这一年', 'my-main') +
        '</div>',
    )
    action('prev').disabled = year <= 1
    action('prev').onclick = () => yearly(year - 1)
    action('next').disabled = year >= 9999
    action('next').onclick = () => yearly(year + 1)
    action('all').onclick = () => browse()
    action('show').onclick = () => browse(title)
    find('.my-bars').onclick = (event) => {
      const target = event.target.closest('button')
      if (target) browse(title + '-' + pad(target.dataset.num))
    }
  }

  function importView() {
    transfer(null)
  }

  // An account is needed for Moyi to display a restored diary. Read it only for this operation.
  function transfer(outgoing, back) {
    if (busy) return
    const isExport = !!outgoing
    panel(
      isExport ? '导出墨忆副本' : '导入墨忆日记',
      '<small>' +
        (isExport
          ? '选一份墨忆 v2 备份来识别目标账号，或填写该账号的 ID。导出的明文 JSON 每次生成新日记，重复导出会产生副本。'
          : '在墨忆的设置中导出 JSON 完整备份（v2，最多 16 MiB）。只保存勾选的文字日记，富文本转为纯文字，跳过媒体和同 ID 的记录。') +
        '</small><div class="my-line">' +
        button('file', icon('folder', 16) + ' 选择墨忆备份') +
        '<input type="file" accept=".json" aria-label="墨忆 JSON 备份" hidden>' +
        '<select aria-label="墨忆账号" hidden></select></div>' +
        (isExport
          ? '<input aria-label="墨忆账号 ID" maxlength="160" placeholder="目标墨忆账号 ID" spellcheck="false">'
          : '') +
        '<div class="my-caption"></div><div class="my-list my-pick" hidden></div>' +
        '<div class="my-nav my-pages" hidden>' +
        glyph('prev', '上一页', 'back') +
        '<span></span>' +
        glyph('next', '下一页', 'arrow') +
        '</div>' +
        '<div class="my-line">' +
        button('back', '日记列表') +
        '<span></span>' +
        button('select', '全选') +
        button('commit', isExport ? '导出副本' : '确认导入', 'my-main') +
        '</div>',
    )
    const upload = find('input[type=file]'),
      account = find('select'),
      pick = find('.my-pick')
    const user = find('[aria-label="墨忆账号 ID"]'),
      caption = find('.my-caption')
    const commit = action('commit'),
      all = action('select')
    let pack,
      rows = [],
      selected = new Set(),
      page = 0
    const pageSize = 60
    const existing = new Set(entries.map((e) => e.id))
    action('back').onclick = back || (() => browse())
    action('file').onclick = () => upload.click()
    const count = () => {
      all.disabled = !rows.length
      all.textContent = selected.size && selected.size === rows.length ? '取消全选' : '全选'
      commit.textContent = (isExport ? '导出副本' : '确认导入') + ' · ' + selected.size
      commit.disabled = !selected.size || (isExport && !user.value.trim())
    }
    const render = () => {
      const offset = page * pageSize
      find('.my-pages').hidden = rows.length <= pageSize
      find('.my-pages span').textContent = page + 1 + ' / ' + Math.ceil(rows.length / pageSize)
      action('prev').disabled = !page
      action('next').disabled = offset + pageSize >= rows.length
      pick.hidden = !rows.length
      pick.innerHTML = rows
        .slice(offset, offset + pageSize)
        .map(
          (e, i) =>
            '<label><input type="checkbox" value="' +
            (offset + i) +
            '"' +
            (selected.has(e) ? ' checked' : '') +
            '><span>' +
            e.at.slice(0, 10) +
            '</span><b>' +
            esc((e.title || e.text).slice(0, 80)) +
            '</b></label>',
        )
        .join('')
      pick.scrollTop = 0
    }
    action('prev').onclick = () => {
      page--
      render()
    }
    action('next').onclick = () => {
      page++
      render()
    }
    const choose = () => {
      selected = new Set()
      const available = isExport
        ? outgoing
        : pack?.diaries.filter((e) => e.userId === account.value) || []
      rows = isExport ? available : latest(available.filter((e) => !existing.has(e.id)))
      page = 0
      render()
      caption.textContent = isExport
        ? '可导出 ' + rows.length + ' 篇，导出后在墨忆中选择「导入数据」。'
        : !pack
          ? ''
          : '可导入 ' +
            rows.length +
            ' 篇，已存在 ' +
            (available.length - rows.length) +
            ' 篇。全文件另跳过 ' +
            pack.skipped +
            ' 条非文字、重复或不可用记录。'
      count()
    }
    if (isExport) user.oninput = count
    choose()
    all.onclick = () => {
      const on = selected.size !== rows.length
      selected = on ? new Set(rows) : new Set()
      for (const check of pick.querySelectorAll('input')) check.checked = on
      count()
    }
    pick.onchange = (event) => {
      const box = event.target
      selected[box.checked ? 'add' : 'delete'](rows[Number(box.value)])
      count()
    }
    account.onchange = () => {
      if (isExport) {
        user.value = account.value
        count()
      } else choose()
    }
    upload.onchange = async () => {
      const file = upload.files[0]
      if (!file) return
      upload.value = ''
      account.hidden = true
      pack = null
      if (isExport) user.value = ''
      choose()
      warn('')
      if (file.size > maxBackup) return warn('备份文件超过 16 MiB。')
      const parsed = await guarded(async () => readMoyi(await file.text()))
      if (!parsed) return
      if (!parsed.userIds.length) return warn('该备份中没有可识别的墨忆账号。')
      pack = parsed
      account.replaceChildren()
      if (pack.userIds.length > 1) account.add(new Option('选择墨忆账号', ''))
      for (const [i, id] of pack.userIds.entries())
        account.add(new Option('账号 ' + (i + 1) + ' · ' + id.slice(0, 6) + '…' + id.slice(-4), id))
      account.hidden = false
      account.onchange()
    }
    commit.onclick = async () => {
      if (!selected.size || busy) return
      warn('')
      if (isExport) {
        if (await guarded(() => exportText('moyi', moyiCopy([...selected], user.value.trim())))) {
          leave()
          notify('已导出 ' + selected.size + ' 篇墨忆文字副本')
        } else if (!find('.my-warning')?.textContent) warn('导出未完成，请检查保存位置和文件大小。')
      } else {
        let next
        try {
          next = mergeDiary(entries, selected)
        } catch (err) {
          return warn(err.message)
        }
        if (await save(next)) {
          leave()
          notify('已导入 ' + selected.size + ' 篇文字日记')
        }
      }
    }
  }
  draw()
  return {
    openDiary,
    blockChange: () => (drafts.size || dialog.open ? '请先保存或放弃墨忆日记草稿。' : ''),
    dispose() {
      active = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
      if (dialog.open) dialog.close()
      dialog.remove()
    },
    ready: () => !locked && !busy && !dialog.open,
    async syncRows(list) {
      if (!this.ready()) return false
      busy = true
      try {
        if (!(await store.save({ version: 1, entries: list }))) return false
        for (const [id, draft] of drafts) {
          const old = entries.find((e) => e.id === id)
          if (old && JSON.stringify(old) !== JSON.stringify(list.find((e) => e.id === id))) {
            const copy = { ...draft, id: crypto.randomUUID() }
            drafts.delete(id)
            drafts.set(copy.id, copy)
            notify('原日记已变化，未提交的草稿已留作新日记。')
          }
        }
        entries = list
        draw()
        return true
      } finally {
        busy = false
      }
    },
    setActive(enabled) {
      const on = ['moyiWrite', 'moyiMood', 'moyiReview'].some(enabled)
      if (on === active) return
      active = on
      schedule()
    },
  }
}
