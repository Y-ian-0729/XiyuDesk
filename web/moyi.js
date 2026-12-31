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
  function draw() {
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
      '<div class="my-foot">' +
      glyph('import', '导入墨忆备份', 'importLog') +
      button('new', icon('pen', 15) + (draft ? '继续草稿' : '写一篇日记'), 'my-main') +
      '</div></div>'
    write.onclick = (event) => {
      const target = event.target.closest('button')
      if (!target) return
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
      '<div class="my-foot">' +
      button('look', icon('history', 15) + ' 翻阅日记') +
      button('add', icon('plus', 16) + ' 记一笔') +
      '</div></div>'
    review.onclick = (event) => {
      const id = event.target.closest('button')?.dataset.my
      if (id === 'year') yearly(Number(day.slice(0, 4)))
      if (id === 'look') browse()
      if (id === 'add') openDiary()
    }
    paintMonth()
  }
  function paintMonth() {
    const [year, index] = month.split('-').map(Number)
    const start = new Date(month + '-01T00:00:00Z')
    const offset = (start.getUTCDay() + 6) % 7
    start.setUTCMonth(index, 0)
    const count = start.getUTCDate()
    const { days } = summarize(entries, month, day)
    const rows = Math.ceil((count + offset) / 7)
    let grid = ''
    for (let i = 1; i <= count; i++) {
      const date = month + '-' + pad(i),
        e = days.get(date)
      const label = e ? '已有日记' + (e.mood ? ' · ' + moods[e.mood][0] : '') : '写日记'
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
  function panel(title, body) {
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
  function editor(entry) {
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
        '<small>仅保存在本机。未保存的草稿在退出工作台时清除。</small>' +
        '<div class="my-line">' +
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
    let mood = e.mood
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
      drafts.set(e.id, value)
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
      }
    }
    const confirm = (name, done) => {
      const btn = action(name)
      btn.onclick = () => {
        if (btn.hasAttribute('data-confirm')) return done()
        btn.textContent = '确认' + btn.textContent
        btn.setAttribute('data-confirm', '')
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
          browse()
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

  function browse(period = '') {
    panel(
      period || '我的日记',
      '<div class="my-line">' +
        button('new', icon('plus', 15) + ' 写日记', 'my-main') +
        (period ? button('all', '所有日期') : '') +
        '<span></span>' +
        button('import', '导入备份') +
        button('export', '导出副本') +
        '</div>' +
        '<input type="search" aria-label="查找日记" placeholder="搜索日期、标题、正文或标签">' +
        '<div class="my-list"></div><small>本机文字记录。日记内容不会随主题分享。</small>',
    )
    const list = find('.my-list'),
      input = find('input')
    const saved = latest(entries).filter((e) => e.at.startsWith(period))
    const temporary = latest([...drafts.values()]).filter((e) => e.at.startsWith(period))
    const drawList = () => {
      const query = input.value.trim().toLowerCase()
      const rows = [...temporary, ...saved.filter((e) => !drafts.has(e.id))].filter(
        (e) =>
          !query || [e.title, e.text, e.at, ...e.tags].some((s) => s.toLowerCase().includes(query)),
      )
      list.innerHTML =
        rows
          .map(
            (e, i) =>
              '<button type="button" data-entry="' +
              i +
              '">' +
              '<span>' +
              (drafts.get(e.id) === e ? '草稿 · ' : '') +
              e.at.slice(0, 10) +
              ' &ensp;' +
              moodLabel(e.mood) +
              (e.weather ? ' · ' + weather[e.weather] : '') +
              '</span><b>' +
              esc((e.title || e.text).slice(0, 120)) +
              '</b></button>',
          )
          .join('') ||
        '<div class="my-empty">' +
          (query ? '没有匹配的日记' : '还没有日记。写一篇，或导入墨忆备份。') +
          '</div>'
      list.onclick = (event) => {
        const row = event.target.closest('button')
        if (row) editor(rows[Number(row.dataset.entry)])
      }
    }
    input.oninput = drawList
    drawList()
    if (period) action('all').onclick = () => browse()
    action('new').onclick = () => openDiary('', validDay(period) ? period : day)
    action('import').onclick = importView
    action('export').disabled = saved.length === 0
    action('export').onclick = () => transfer(saved)
  }

  function yearly(year) {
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
  function transfer(outgoing) {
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
    action('back').onclick = () => browse()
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
