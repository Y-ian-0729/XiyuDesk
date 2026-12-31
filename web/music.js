/* A single player and a single object URL survive Dock and modal redraws.
   File objects, names and listening history never leave this page. */
const audio = new Audio()
audio.preload = 'metadata'
const queue = []
const modes = { order: '顺序播放', one: '单曲循环', loop: '列表循环', shuffle: '随机播放' }
let index = -1
let source = ''
let message = ''
let playback = 'order'
let save
let refreshPlayer
let history = []

function setPlayback(mode) {
  if (!Object.hasOwn(modes, mode)) return
  if (mode !== playback) history = []
  playback = mode
  audio.loop = mode === 'one'
}

export function configureMusic({ volume, playback }, change) {
  save = change
  if (Number.isInteger(volume) && volume >= 0 && volume <= 100) audio.volume = volume / 100
  setPlayback(playback)
  render()
}

function releaseSource() {
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  if (source) URL.revokeObjectURL(source)
  source = ''
}

window.addEventListener('pagehide', (event) => {
  if (!event.persisted) releaseSource()
})

function time(seconds) {
  if (!Number.isFinite(seconds)) return '--:--'
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

function syncTime() {
  const panel = document.getElementById('music-player')
  if (!panel) return
  const seek = panel.querySelector('.music-seek')
  const valid = Number.isFinite(audio.duration) && audio.duration > 0
  seek.disabled = !valid
  seek.max = valid ? audio.duration : 1
  seek.value = valid ? audio.currentTime : 0
  seek.setAttribute('aria-valuetext', time(audio.currentTime))
  panel.querySelector('.music-now').textContent = time(audio.currentTime)
  panel.querySelector('.music-total').textContent = time(audio.duration)
}

function toggleTrack() {
  if (audio.error) select(index, true)
  else if (audio.paused) playCurrent()
  else audio.pause()
}

async function playCurrent() {
  const expected = source
  if (!expected) return
  message = ''
  try {
    await audio.play()
  } catch (error) {
    if (source !== expected || error.name === 'AbortError') return
    message =
      error.name === 'NotAllowedError'
        ? '请点击播放以允许声音'
        : '无法播放该文件，请检查格式或选择其他音频'
  }
  render()
}

function select(next, autoplay) {
  releaseSource()
  index = next
  message = ''
  if (queue[index]) {
    source = URL.createObjectURL(queue[index].file)
    audio.src = source
  }
  render()
  if (autoplay) playCurrent()
}

function advance(step) {
  if (!queue.length) return
  let next = (index + step + queue.length) % queue.length
  if (playback === 'shuffle' && queue.length > 1) {
    if (step > 0) {
      // Draw from every position except the one currently playing. Queue
      // entry identity survives sorting and duplicate names.
      next = Math.floor(Math.random() * (queue.length - 1))
      if (next >= index) next++
      history.push(queue[index])
      if (history.length > queue.length) history.shift()
    } else if (history.length) next = queue.indexOf(history.pop())
  }
  select(next, true)
}

audio.addEventListener('error', () => {
  if (!audio.error || !source) return
  message = '无法读取音频，请检查文件或更换格式'
  render()
})
audio.addEventListener('ended', () => {
  if (!audio.ended || !source) return
  if (playback === 'order' && index === queue.length - 1) render()
  else advance(1)
})
for (const event of ['play', 'pause', 'volumechange']) audio.addEventListener(event, render)
for (const event of ['timeupdate', 'durationchange', 'loadedmetadata'])
  audio.addEventListener(event, syncTime)

export function mountPlayer(host, icon, open) {
  host.innerHTML = `<button class="nowTitle row" aria-label="打开本地音乐">
    <span class="record">${icon('music', 18)}</span><span dir="auto"></span></button>
    <button class="nowToggle iconBtn"></button>
    <button class="nowNext iconBtn" title="下一首" aria-label="下一首">${icon('skip', 20, 2)}</button>`
  const title = host.querySelector('.nowTitle')
  const play = host.querySelector('.nowToggle')
  const next = host.querySelector('.nowNext')
  title.onclick = open
  play.onclick = () => (queue.length ? toggleTrack() : open())
  next.onclick = () => advance(1)
  refreshPlayer = () => {
    const active = !audio.paused && !audio.error
    const name = queue[index]?.file.name ?? '本地音乐'
    title.lastElementChild.textContent = name
    title.title = name
    title.setAttribute('aria-label', '打开播放器 · ' + name)
    host.classList.toggle('playing', active)
    next.disabled = queue.length < 2
    play.title = !queue.length ? '添加本地音频' : audio.error ? '重试' : active ? '暂停' : '播放'
    play.setAttribute('aria-label', play.title)
    play.innerHTML = icon(active ? 'pause' : 'play', 20, 2)
  }
  refreshPlayer()
}

function render() {
  refreshPlayer?.()
  const panel = document.getElementById('music-player')
  if (!panel) return
  const current = queue[index]?.file
  const title = panel.querySelector('.music-title')
  title.textContent = current?.name || '选择本地音频'
  title.title = current?.name || ''
  panel.querySelector('.music-status').textContent =
    message ||
    (!current
      ? '文件仅在本机播放，不会上传'
      : audio.volume === 0 || audio.muted
        ? '当前已静音，调高音量即可恢复声音'
        : audio.ended
          ? '播放结束'
          : (audio.paused ? '已暂停' : '正在播放') + '  ·  ' + (index + 1) + ' / ' + queue.length)
  const percent = Math.round(audio.volume * 100)
  panel.querySelector('.music-volume').value = percent
  panel.querySelector('.music-volume-text').textContent = percent + '%'
  const play = panel.querySelector('.music-play')
  play.disabled = !current
  play.textContent = audio.error ? '重试' : audio.paused ? '播放' : '暂停'
  panel.querySelector('.music-prev').disabled = queue.length < 2
  panel.querySelector('.music-next').disabled = queue.length < 2
  for (const button of panel.querySelectorAll('[data-playback]'))
    button.setAttribute('aria-pressed', String(button.dataset.playback === playback))
  const selected = panel.querySelector(`[data-track="${index}"] .music-pick`)
  if (!selected?.hasAttribute('aria-current')) {
    panel.querySelector('.music-pick[aria-current]')?.removeAttribute('aria-current')
    selected?.setAttribute('aria-current', 'true')
    if (!panel.querySelector('.music-search').value) selected?.scrollIntoView({ block: 'nearest' })
  }
  syncTime()
}

const paths = {
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  remove: 'M6 6l12 12M6 18 18 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  add: 'M5 12h14M12 5v14',
  sort: 'M4 6h10M4 12h7M4 18h4M17 5v14m-4-4 4 4 4-4',
}
const glyph = (name) =>
  `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`

function drawQueue(panel, focus) {
  const list = panel.querySelector('.music-list')
  const search = panel.querySelector('.music-search')
  if (!queue.length) search.value = ''
  const query = search.value.trim().toLowerCase()
  search.disabled = queue.length === 0
  panel.querySelector('.music-clear').disabled = !queue.length || !!query
  panel.querySelector('.music-sort').disabled = queue.length < 2 || !!query
  const rows = []
  queue.forEach(({ file }, i) => {
    if (!file.name.toLowerCase().includes(query)) return
    const row = document.createElement('div')
    row.dataset.track = i
    row.draggable = !query && queue.length > 1
    row.innerHTML = `<button class="music-pick"><span>${String(i + 1).padStart(2, '0')}</span><b dir="auto"></b></button>
      <button class="music-up" title="上移" ${query || i === 0 ? 'disabled' : ''}>${glyph('up')}</button>
      <button class="music-down" title="下移" ${query || i === queue.length - 1 ? 'disabled' : ''}>${glyph('down')}</button>
      <button class="music-remove" title="移出列表">${glyph('remove')}</button>`
    row.querySelector('b').textContent = file.name
    row.querySelector('.music-pick').title = file.name
    for (const action of row.querySelectorAll('button[title]'))
      action.setAttribute(
        'aria-label',
        (action.classList.contains('music-pick') ? '播放' : action.title) + ' ' + file.name,
      )
    rows.push(row)
  })
  panel.querySelector('.music-count').textContent =
    '播放列表 · ' + (query ? rows.length + ' / ' : '') + queue.length
  list.replaceChildren(...rows)
  if (!rows.length) {
    list.innerHTML = `<button class="music-empty">
      <svg width="80" height="52" viewBox="0 0 80 52" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" aria-hidden="true">
        <path d="M4 24v4m9-12v20m9-26v32m9-24v16m9-29v42m9-34v26m9-18v10m9-15v20m9-12v4"/>
      </svg>
      <strong>${query ? '没有找到匹配的音频' : '选择音频文件'}</strong>
      <span>${query ? '点击清除搜索' : '可一次添加多首'}</span>
    </button>`
    list.firstElementChild.onclick = () => {
      if (!query) return panel.querySelector('input[type=file]').click()
      search.value = ''
      drawQueue(panel)
      search.focus()
    }
  }
  panel.querySelector('.music-hint').textContent = query
    ? '搜索不改变播放顺序，清除搜索后可调整列表'
    : queue.length
      ? '拖动或使用箭头排序，刷新页面后列表清空'
      : '支持 MP3、WAV、FLAC 等本地音频'
  render()
  if (focus !== undefined) {
    const target = rows.find((row) => Number(row.dataset.track) >= focus) ?? rows.at(-1)
    const button =
      target?.querySelector('.music-pick') ??
      panel.querySelector(queue.length ? '.music-search' : '.music-add')
    button.focus()
  }
}

function reorder(panel, from, to) {
  if (from === to || !queue[from] || !queue[to]) return
  const active = queue[index]
  queue.splice(to, 0, queue.splice(from, 1)[0])
  index = queue.indexOf(active)
  drawQueue(panel, to)
}

function remove(panel, i) {
  const active = queue[index]
  const [removed] = queue.splice(i, 1)
  history = history.filter((item) => item !== removed)
  if (removed === active) select(Math.min(i, queue.length - 1), !audio.paused)
  else index = queue.indexOf(active)
  drawQueue(panel, i)
}

function bindQueue(panel) {
  const list = panel.querySelector('.music-list')
  const search = panel.querySelector('.music-search')
  search.oninput = () => drawQueue(panel)
  search.onkeydown = (e) => {
    if (e.key !== 'Escape' || !search.value || e.isComposing) return
    e.preventDefault()
    e.stopPropagation()
    search.value = ''
    drawQueue(panel)
  }
  panel.querySelector('.music-sort').onclick = () => {
    const active = queue[index]
    const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
    queue.sort((a, b) => collator.compare(a.file.name, b.file.name))
    index = queue.indexOf(active)
    drawQueue(panel)
  }
  panel.querySelector('.music-clear').onclick = () => {
    history = []
    queue.length = 0
    select(-1, false)
    drawQueue(panel, 0)
  }
  list.onclick = (e) => {
    const button = e.target.closest('button')
    if (!button || button.disabled || !button.closest('[data-track]')) return
    const i = Number(button.closest('[data-track]').dataset.track)
    if (button.classList.contains('music-pick')) {
      history = []
      select(i, true)
    } else if (button.classList.contains('music-remove')) remove(panel, i)
    else reorder(panel, i, i + (button.classList.contains('music-up') ? -1 : 1))
  }
  let moving
  const clearDrag = () => {
    list.querySelector('.music-target')?.classList.remove('music-target')
    moving = undefined
  }
  list.ondragstart = (e) => {
    const row = e.target.closest('[data-track]')
    if (!row?.draggable) return
    moving = Number(row.dataset.track)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', row.dataset.track)
  }
  list.ondragover = (e) => {
    if (moving === undefined) return
    e.preventDefault()
    list.querySelector('.music-target')?.classList.remove('music-target')
    e.target.closest('[data-track]')?.classList.add('music-target')
  }
  list.ondrop = (e) => {
    if (moving === undefined) return
    e.preventDefault()
    const row = e.target.closest('[data-track]')
    if (row) reorder(panel, moving, Number(row.dataset.track))
    clearDrag()
  }
  list.ondragend = clearDrag
}

export function openMusic(modal) {
  modal(
    '本地音乐',
    `<div id="music-player">
      <input type="file" accept="audio/*,.mp3,.wav,.flac,.aac,.ogg,.opus,.m4a,.weba" multiple hidden>
      <section class="music-track" aria-label="播放器">
        <div class="music-art" aria-hidden="true"></div>
        <div class="music-title" dir="auto"></div>
        <div class="music-status" role="status"></div>
        <div class="music-line">
          <span class="music-now"></span>
          <input type="range" class="music-seek" min="0" step="0.1" aria-label="播放进度">
          <span class="music-total"></span>
        </div>
        <div class="music-controls">
          <button class="btn music-prev">上一首</button>
          <button class="btn cta music-play">播放</button>
          <button class="btn music-next">下一首</button>
        </div>
        <div class="music-modes" role="group" aria-label="播放模式">
          ${Object.entries(modes)
            .map(([id, name]) => `<button data-playback="${id}">${name}</button>`)
            .join('')}
        </div>
        <label class="music-line">
          音量
          <input type="range" class="music-volume" min="0" max="100" step="1" aria-label="音量">
          <span class="music-volume-text"></span>
        </label>
      </section>
      <section class="music-queue" aria-label="队列管理">
        <div class="music-toolbar">
          <strong class="music-count"></strong>
          <button class="music-clear" title="清空当前页面的播放列表">清空列表</button>
          <button class="btn music-add">${glyph('add')}添加音频</button>
        </div>
        <div class="music-tools">
          <label>${glyph('search')}<input type="search" class="music-search" placeholder="搜索文件名" aria-label="搜索音频" autocomplete="off"></label>
          <button class="music-sort" title="按文件名升序排列">${glyph('sort')}按名称排序</button>
        </div>
        <div class="music-list" role="group" aria-label="播放列表"></div>
        <span class="music-hint"></span>
      </section>
    </div>`,
  )
  const panel = document.getElementById('music-player')
  const field = panel.querySelector('input[type=file]')
  field.onchange = () => {
    const files = [...field.files]
    field.value = ''
    const accepted = files.filter(
      (f) => f.type.startsWith('audio/') || /\.(mp3|wav|flac|aac|ogg|opus|m4a|weba)$/i.test(f.name),
    )
    for (const file of accepted) queue.push({ file })
    if (index < 0 && queue.length) select(0, false)
    if (!audio.error) message = files.length !== accepted.length ? '已跳过非音频文件' : ''
    panel.querySelector('.music-search').value = ''
    drawQueue(panel)
  }
  panel.querySelector('.music-add').onclick = () => field.click()
  panel.querySelector('.music-play').onclick = toggleTrack
  panel.querySelector('.music-prev').onclick = () => advance(-1)
  panel.querySelector('.music-next').onclick = () => advance(1)
  panel.querySelector('.music-seek').oninput = (e) => {
    audio.currentTime = Number(e.target.value)
  }
  const volume = panel.querySelector('.music-volume')
  volume.oninput = () => {
    audio.muted = false
    audio.volume = Number(volume.value) / 100
  }
  volume.onchange = () => save?.({ volume: Number(volume.value) })
  for (const button of panel.querySelectorAll('[data-playback]'))
    button.onclick = () => {
      if (button.dataset.playback === playback) return
      setPlayback(button.dataset.playback)
      render()
      save?.({ playback })
    }
  bindQueue(panel)
  drawQueue(panel)
}
