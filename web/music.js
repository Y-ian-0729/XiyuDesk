import * as activity from './modules.js'
activity.registerCalls?.('music')
import { publish } from './work-events.js'
import { canSync } from './desktop.js'
import { mediaStore } from './media.js'
import { maxMusicBytes, metadata } from './media-schema.js'

// A single audio element survives Dock and modal redraws. Keep just the
// manifest in memory after a save and read a single track on demand.
let audio, lifetime, miniHost, restoring, activeWrite, shutdown
function bindPlayback() {
  const { signal } = lifetime
  const listen = (target, event, handler) => target.addEventListener(event, handler, { signal })
  listen(window, 'pagehide', (event) => {
    if (!event.persisted) {
      checkpoint(true)
      releaseSource()
    }
  })

  listen(audio, 'loadedmetadata', () => {
    if (!source || audio.currentSrc !== source || !audio.readyState || !resumeAt) return
    if (resumeAt < audio.duration) audio.currentTime = resumeAt
    resumeAt = 0
  })
  listen(audio, 'timeupdate', () => checkpoint(false))
  listen(document, 'visibilitychange', () => {
    if (document.hidden) checkpoint(true)
  })

  listen(audio, 'error', () => {
    if (!audio.error || !source) return
    message = '无法读取音频，请检查文件或更换格式'
    render()
  })
  listen(audio, 'ended', () => {
    if (!audio.ended || !source) return
    publish('music.end', { title: queue[index]?.name || '本地音乐' })
    if (playback === 'order' && index === queue.length - 1) {
      void persist()
      render()
    } else advance(1)
  })
  for (const event of ['play', 'pause', 'volumechange']) listen(audio, event, render)
  for (const event of ['timeupdate', 'durationchange', 'loadedmetadata'])
    listen(audio, event, syncTime)
}
const queue = []
const modes = { order: '顺序播放', one: '单曲循环', loop: '列表循环', shuffle: '随机播放' }
let index = -1
let source = ''
let releaseTrack
let message = ''
let playback = 'order'
let audibleVolume = 45
let refreshMiniTime
let save
let refreshPlayer
let history = []
let booted = false
let storage = 'reading'
let dirty = false
let writing = false
let resumeAt = 0
let loading = false
let playWhenReady = false
let generation = 0
let lastCheckpoint = 0
let notify

function storageLabel() {
  const bytes = queue.reduce((total, track) => total + track.size, 0)
  const size =
    bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB'
  return size + ' / 1 GiB'
}
function status() {
  const panel = document.getElementById('music-player')
  if (!panel) return
  const hint = panel.querySelector('.music-hint')
  const retry = panel.querySelector('.music-retry')
  retry.hidden = storage !== 'failed'
  hint.dataset.saved = String(storage === 'saved')
  const notes = {
    reading: '正在恢复本机列表…',
    saving: '正在保存到本机，请稍候再关闭工作台…',
    failed: '未能保存更改，请检查可用空间',
    unavailable: '无法读取本机列表，本次更改仅在当前页面生效',
  }
  hint.textContent =
    notes[storage] ||
    (panel.querySelector('.music-search').value
      ? '清除搜索后可调整顺序'
      : queue.length
        ? '已保存到本机 · ' + storageLabel() + ' · 支持拖动排序'
        : '仅保存本机副本 · 每首限 128 MiB，共 1 GiB')
}

async function restoreQueue() {
  try {
    const data = await mediaStore.read('music')
    if (data?.files.length) {
      queue.push(...data.files)
      index = data.index
      resumeAt = data.position
    }
    storage = 'saved'
  } catch {
    // Never overwrite an unreadable list with an empty snapshot.
    storage = 'unavailable'
  }
  if (shutdown) return
  const panel = document.getElementById('music-player')
  if (panel) {
    drawQueue(panel)
    if (queue.length) void loadCurrent(false)
  } else render()
}

function position() {
  if (audio.ended) return 0
  return resumeAt || (source && audio.readyState ? Math.round(audio.currentTime * 10) / 10 : 0)
}

// Collapse rapid edits while a large import is being written. A snapshot
// already in flight keeps its order. New additions wait for the next save.
function persist() {
  if (!booted || storage === 'reading' || storage === 'unavailable') return
  dirty = true
  if (!writing) activeWrite = flush()
  return activeWrite
}
async function flush() {
  writing = true
  storage = 'saving'
  status()
  while (dirty) {
    dirty = false
    const entries = queue.slice()
    lastCheckpoint = performance.now()
    try {
      await mediaStore.write('music', {
        files: entries.map((entry) => ({ ...entry })),
        index: Math.max(0, index),
        position: position(),
      })
      for (const track of entries) delete track.file
      storage = dirty ? 'saving' : 'saved'
    } catch {
      if (!dirty) {
        storage = 'failed'
        notify?.('音乐列表未能保存，请检查本机空间后在播放器中重试。')
      }
    }
  }
  writing = false
  status()
}

function checkpoint(force) {
  if (
    !queue.length ||
    !source ||
    !audio.readyState ||
    storage === 'failed' ||
    storage === 'unavailable'
  )
    return
  if (force || (!audio.paused && !writing && performance.now() - lastCheckpoint > 10000))
    void persist()
}

function setPlayback(mode) {
  if (!Object.hasOwn(modes, mode)) return
  if (mode !== playback) history = []
  playback = mode
  audio.loop = mode === 'one'
}

export const musicPending = () =>
  writing || dirty || storage === 'failed' || (storage === 'unavailable' && queue.length > 0)
export function configureMusic({ volume, playback }, change, report) {
  if (shutdown) return
  if (report) notify = report
  if (!booted) {
    booted = true
    audio = new Audio()
    audio.preload = 'metadata'
    lifetime = new AbortController()
    bindPlayback()
    restoring = restoreQueue()
  }
  save = change
  if (Number.isInteger(volume) && volume >= 0 && volume <= 100) {
    audio.volume = volume / 100
    if (volume) audibleVolume = volume
  }
  setPlayback(playback)
  render()
}

// Stop playback first. Keep the live queue and File handles available for a
// retry when the final checkpoint cannot be committed.
export async function dispose() {
  if (shutdown) return shutdown
  if (!booted) return
  shutdown = stopPlayback()
  try {
    await shutdown
  } finally {
    shutdown = null
  }
}
async function stopPlayback() {
  playWhenReady = false
  generation++
  loading = false
  audio.pause()
  await restoring
  if (storage === 'failed' || (source && queue.length && audio.readyState)) await persist()
  else await activeWrite
  if (musicPending()) throw Error('音乐列表尚未保存，请在播放器中重试。')
  lifetime.abort()
  booted = false
  releaseSource()
  if (miniHost) {
    miniHost.ondrop = miniHost.ondragover = miniHost.ondragleave = null
    miniHost.classList.remove('music-dropping', 'playing')
    miniHost.replaceChildren()
  }
  document.getElementById('music-player')?.remove()
  queue.length = history.length = 0
  index = -1
  dirty = writing = false
  playback = 'order'
  audibleVolume = 45
  message = ''
  storage = 'reading'
  resumeAt = lastCheckpoint = 0
  miniHost =
    refreshPlayer =
    refreshMiniTime =
    save =
    notify =
    audio =
    lifetime =
    restoring =
    activeWrite =
      null
}

function releaseSource() {
  generation++
  loading = false
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  releaseTrack?.()
  releaseTrack = undefined
  source = ''
}

function time(seconds) {
  if (!Number.isFinite(seconds)) return '--:--'
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

function syncTime(...args) {
  return activity.measuring ? activity.measure('music', syncTimeNow, args) : syncTimeNow(...args)
}
function syncTimeNow() {
  if (!booted) return
  refreshMiniTime?.()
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
  if (!booted || shutdown) return
  if (loading) {
    playWhenReady = !playWhenReady
    render()
  } else if (!source || audio.error) void loadCurrent(true)
  else if (audio.paused) void playCurrent()
  else {
    audio.pause()
    checkpoint(true)
  }
}

async function playCurrent() {
  const expected = source,
    player = audio
  if (!expected) return
  message = ''
  try {
    await audio.play()
  } catch (error) {
    if (audio !== player || source !== expected || error.name === 'AbortError') return
    message =
      error.name === 'NotAllowedError'
        ? '请点击播放以允许声音'
        : '无法播放该文件，请检查格式或选择其他音频'
  }
  if (audio === player) render()
}

async function loadCurrent(autoplay) {
  if (!booted || shutdown) return
  const track = queue[index]
  releaseSource()
  message = ''
  if (!track) return render()
  const ticket = generation
  loading = true
  playWhenReady = autoplay
  render()
  try {
    const playback = await mediaStore.playback(track)
    if (ticket !== generation) return playback.release()
    source = playback.url
    releaseTrack = playback.release
    audio.src = source
    loading = false
    if (playWhenReady) return playCurrent()
  } catch {
    if (ticket !== generation) return
    loading = false
    message = '未能读取本地副本，请重试或重新添加'
  }
  render()
}

function select(next, autoplay) {
  index = next
  resumeAt = 0
  void loadCurrent(autoplay)
  void persist()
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

export async function localPlayback(action) {
  if (!booted || shutdown) throw Error('本地播放器尚未就绪。')
  const player = audio
  if (action === 'pause') {
    playWhenReady = false
    if (!audio.paused) {
      audio.pause()
      checkpoint(true)
    }
    render()
    return
  }
  if (action !== 'play' || !queue[index]) throw new Error('请先在本地播放器添加曲目')
  if (loading) throw new Error('本地曲目仍在加载')
  if (!source || audio.error) await loadCurrent(true)
  else if (audio.paused) await playCurrent()
  if (player !== audio || player.paused || !source) throw new Error(message || '请检查本地播放权限')
}
export function mountPlayer(host, icon, open) {
  if (!booted || shutdown) return
  miniHost = host
  host.innerHTML = `<button class="nowTitle row" aria-label="打开本地音乐">
    <span class="record">${icon('music', 18)}</span><span class="nowName" dir="auto"></span></button>
    <button class="nowPrev iconBtn" title="上一首" aria-label="上一首">${icon('skip', 20, 2)}</button>
    <button class="nowToggle iconBtn"></button>
    <button class="nowNext iconBtn" title="下一首" aria-label="下一首">${icon('skip', 20, 2)}</button>`
  const title = host.querySelector('.nowTitle')
  const play = host.querySelector('.nowToggle')
  const next = host.querySelector('.nowNext')
  const previous = host.querySelector('.nowPrev')
  previous.onclick = () => advance(-1)
  bindFileDrop(host)
  let latest = -1
  refreshMiniTime = () => {
    const valid = source && Number.isFinite(audio.duration) && audio.duration > 0
    const progress = valid ? Math.round((audio.currentTime / audio.duration) * 100) : 0
    if (progress !== latest) {
      title.style.setProperty('--played', progress + '%')
      latest = progress
    }
  }
  title.onclick = open
  play.onclick = () => (queue.length ? toggleTrack() : open())
  next.onclick = () => advance(1)
  refreshPlayer = () => {
    const active = loading ? playWhenReady : !audio.paused && !audio.error
    const name = queue[index]?.name ?? '本地音乐'
    title.lastElementChild.textContent = name
    title.title = name
    title.setAttribute('aria-label', '打开播放器 · ' + name)
    host.classList.toggle('playing', active)
    next.disabled = queue.length < 2
    previous.hidden = queue.length < 2
    refreshMiniTime()
    play.title = !queue.length ? '添加本地音频' : audio.error ? '重试' : active ? '暂停' : '播放'
    play.setAttribute('aria-label', play.title)
    play.innerHTML = icon(active ? 'pause' : 'play', 20, 2)
  }
  refreshPlayer()
}

function render(...args) {
  return activity.measuring ? activity.measure('music', renderNow, args) : renderNow(...args)
}
function renderNow() {
  if (!booted) return
  refreshPlayer?.()
  const panel = document.getElementById('music-player')
  if (!panel) return
  const current = queue[index]
  const title = panel.querySelector('.music-title')
  title.textContent = current?.name || '选择本地音频'
  title.title = current?.name || ''
  panel.querySelector('.music-status').textContent =
    message ||
    (loading
      ? '正在读取音频…'
      : !current
        ? '文件仅在本机保存，不会上传'
        : audio.volume === 0 || audio.muted
          ? '已静音 · 点击扬声器恢复音量'
          : audio.ended
            ? '播放结束'
            : (audio.paused ? '已暂停' : '正在播放') + '  ·  ' + (index + 1) + ' / ' + queue.length)
  const percent = Math.round(audio.volume * 100)
  panel.querySelector('.music-volume').value = percent
  panel.querySelector('.music-volume').setAttribute('aria-valuetext', percent + '%')
  panel.querySelector('.music-volume-text').textContent = percent + '%'
  const mute = panel.querySelector('.music-mute')
  const muted = !percent || audio.muted
  if (mute.getAttribute('aria-pressed') !== String(muted)) {
    mute.setAttribute('aria-pressed', String(muted))
    mute.innerHTML = glyph(muted ? 'muted' : 'speaker')
  }
  mute.title = muted ? '恢复音量（' + audibleVolume + '%）' : '静音'
  mute.setAttribute('aria-label', mute.title)
  const play = panel.querySelector('.music-play')
  play.disabled = !current
  play.textContent = audio.error
    ? '重试'
    : (loading ? playWhenReady : !audio.paused)
      ? '暂停'
      : '播放'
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
  speaker: 'M3 9v6h4l5 4V5L7 9H3 M16 9a4.5 4.5 0 0 1 0 6 M19 6a8 8 0 0 1 0 12',
  muted: 'M3 9v6h4l5 4V5L7 9H3 M16 9l6 6 M22 9l-6 6',
  sort: 'M4 6h10M4 12h7M4 18h4M17 5v14m-4-4 4 4 4-4',
}
const glyph = (name) =>
  `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`

function drawQueue(...args) {
  return activity.measuring ? activity.measure('music', drawQueueNow, args) : drawQueueNow(...args)
}
function drawQueueNow(panel, focus) {
  confirmClear(panel, false)
  const list = panel.querySelector('.music-list')
  const search = panel.querySelector('.music-search')
  if (!queue.length) search.value = ''
  const query = search.value.trim().toLowerCase()
  panel.querySelector('.music-add').disabled = storage === 'reading'
  search.disabled = queue.length === 0
  panel.querySelector('.music-clear').disabled = !queue.length || !!query
  panel.querySelector('.music-sort').disabled = queue.length < 2 || !!query
  const rows = []
  queue.forEach((file, i) => {
    if (!file.name.toLowerCase().includes(query)) return
    const row = document.createElement('div')
    row.dataset.track = i
    row.draggable = !query && queue.length > 1
    row.innerHTML = `<button class="music-pick"><span>${String(i + 1).padStart(2, '0')}</span><b dir="auto"></b></button>
      <button class="music-up" title="上移" ${query || i === 0 ? 'disabled' : ''}>${glyph('up')}</button>
      <button class="music-down" title="下移" ${query || i === queue.length - 1 ? 'disabled' : ''}>${glyph('down')}</button>
      <button class="music-remove" title="移出列表">${glyph('remove')}</button>`
    row.querySelector('b').textContent = file.name
    const pick = row.querySelector('.music-pick')
    pick.title = file.name + ' · 按 ↑↓ 选曲' + (query ? '' : '，Alt + ↑↓ 调序')
    if (!query) pick.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown')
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
      <span>${query ? '点击清除搜索' : canSync ? '可一次添加多首' : '支持多选，也可将音频拖到这里'}</span>
    </button>`
    list.firstElementChild.disabled = storage === 'reading'
    list.firstElementChild.onclick = () => {
      if (!query) return panel.querySelector('input[type=file]').click()
      search.value = ''
      drawQueue(panel)
      search.focus()
    }
  }
  status()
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
  void persist()
  drawQueue(panel, to)
}

function remove(panel, i) {
  const active = queue[index]
  const [removed] = queue.splice(i, 1)
  history = history.filter((item) => item !== removed)
  if (removed === active)
    select(Math.min(i, queue.length - 1), loading ? playWhenReady : !audio.paused)
  else {
    index = queue.indexOf(active)
    void persist()
  }
  drawQueue(panel, i)
}

function confirmClear(panel, armed) {
  const toolbar = panel.querySelector('.music-toolbar')
  const clear = toolbar.querySelector('.music-clear')
  toolbar.querySelector('.music-count').hidden = armed
  toolbar.querySelector('.music-add').hidden = armed
  toolbar.querySelector('.music-warning').hidden = !armed
  toolbar.querySelector('.music-cancel').hidden = !armed
  clear.textContent = armed ? '确认清空' : '清空列表'
  clear.setAttribute('aria-expanded', String(armed))
  if (armed) {
    toolbar.querySelector('.music-warning').textContent =
      '移除 ' + queue.length + ' 首本机副本？保留原文件。'
    toolbar.querySelector('.music-cancel').focus()
  }
}

function bindQueue(panel) {
  const list = panel.querySelector('.music-list')
  const search = panel.querySelector('.music-search')
  search.oninput = () => drawQueue(panel)
  search.onkeydown = (e) => {
    if (e.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      const first = list.querySelector('.music-pick')
      if (!first) return
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'ArrowDown') first.focus()
      else if (!e.repeat) first.click()
      return
    }
    if (e.key !== 'Escape' || !search.value) return
    e.preventDefault()
    e.stopPropagation()
    search.value = ''
    drawQueue(panel)
  }
  panel.querySelector('.music-sort').onclick = () => {
    const active = queue[index]
    const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
    queue.sort((a, b) => collator.compare(a.name, b.name))
    index = queue.indexOf(active)
    void persist()
    drawQueue(panel)
  }
  panel.querySelector('.music-retry').onclick = () => void persist()
  const clear = panel.querySelector('.music-clear')
  const cancel = panel.querySelector('.music-cancel')
  cancel.onclick = () => {
    confirmClear(panel, false)
    clear.focus()
  }
  panel.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !cancel.hidden && !e.isComposing) {
        e.preventDefault()
        e.stopPropagation()
        cancel.click()
      }
    },
    true,
  )
  panel.addEventListener('focusin', (e) => {
    if (!cancel.hidden && !e.target.closest('.music-toolbar')) confirmClear(panel, false)
  })
  clear.onclick = () => {
    if (cancel.hidden) return confirmClear(panel, true)
    history = []
    queue.length = 0
    select(-1, false)
    drawQueue(panel, 0)
  }
  list.onkeydown = (e) => {
    const button = e.target.closest('.music-pick')
    if (!button || e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey) return
    const direction = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!direction) return
    e.preventDefault()
    e.stopPropagation()
    const row = button.closest('[data-track]')
    const neighbor = direction === 1 ? row.nextElementSibling : row.previousElementSibling
    if (e.altKey) {
      if (!search.value.trim() && neighbor)
        reorder(panel, +row.dataset.track, +neighbor.dataset.track)
    } else if (neighbor) neighbor.querySelector('.music-pick')?.focus()
    else if (direction < 0) search.focus()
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

function bindFileDrop(host) {
  // The Windows host deliberately disables external file drops.
  if (canSync) return
  const external = (event) => event.dataTransfer?.types.includes('Files')
  host.ondragover = (event) => {
    if (!external(event)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = storage === 'reading' ? 'none' : 'copy'
    if (storage !== 'reading') host.classList.add('music-dropping')
  }
  host.ondragleave = (event) => {
    if (!host.contains(event.relatedTarget)) host.classList.remove('music-dropping')
  }
  host.ondrop = (event) => {
    host.classList.remove('music-dropping')
    if (!external(event)) return
    event.preventDefault()
    event.stopPropagation()
    addFiles([...event.dataTransfer.files])
  }
}

function addFiles(files) {
  if (!booted || shutdown || storage === 'reading') return
  const initial = queue.length
  let size = queue.reduce((sum, item) => sum + item.size, 0)
  let skipped = ''
  for (const file of files) {
    if (queue.length >= 300 || size + file.size > maxMusicBytes) {
      skipped = '已跳过超限音频，最多 300 首或 1 GiB'
      continue
    }
    const id = crypto.randomUUID()
    const type = /^audio\/[a-z0-9.+_-]+$/i.test(file.type) ? file.type : ''
    const entry = { id, name: file.name, type, size: file.size }
    try {
      // A bad filename or MIME type must not block all subsequent saves.
      metadata('music', { files: [entry] })
    } catch {
      skipped =
        file.size > 128 * 1024 ** 2 ? '已跳过超过 128 MiB 的音频' : '已跳过无效或不支持的音频'
      continue
    }
    queue.push({ ...entry, file })
    size += file.size
  }
  if (index < 0 && queue.length) select(0, false)
  else if (queue.length > initial) void persist()
  if (skipped) notify?.(skipped)
  if (!audio.error) message = skipped

  const panel = document.getElementById('music-player')
  if (panel) {
    panel.querySelector('.music-search').value = ''
    drawQueue(panel)
  } else {
    if (queue.length > initial && !skipped)
      notify?.('已添加 ' + (queue.length - initial) + ' 首本地音频')
    render()
  }
}
export function openMusic(modal) {
  if (!booted || shutdown) return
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
        <div class="music-line">
          <button class="music-mute" type="button"></button>
          <input type="range" class="music-volume" min="0" max="100" step="1" aria-label="音量">
          <span class="music-volume-text"></span>
        </div>
      </section>
      <section class="music-queue" aria-label="队列管理">
        <div class="music-toolbar">
          <strong class="music-count"></strong>
          <span class="music-warning" role="alert" hidden></span>
          <button class="music-cancel" type="button" hidden>取消</button>
          <button class="music-clear" title="清空列表和汐屿内的副本，保留原文件">清空列表</button>
          <button class="btn music-add">${glyph('add')}添加音频</button>
        </div>
        <div class="music-tools">
          <label>${glyph('search')}<input type="search" class="music-search" placeholder="搜索文件名 · 回车播放" aria-label="搜索音频" autocomplete="off"></label>
          <button class="music-sort" title="按文件名升序排列">${glyph('sort')}按名称排序</button>
        </div>
        <div class="music-list" role="group" aria-label="播放列表"></div>
        <div class="music-save">
          <span class="music-hint" role="status"></span>
          <button class="music-retry" hidden>重新保存</button>
        </div>
      </section>
    </div>`,
  )
  const panel = document.getElementById('music-player')
  const field = panel.querySelector('input[type=file]')
  field.onchange = () => {
    const files = [...field.files]
    field.value = ''
    addFiles(files)
  }
  bindFileDrop(panel)
  panel.querySelector('.music-add').onclick = () => field.click()
  panel.querySelector('.music-play').onclick = toggleTrack
  panel.querySelector('.music-prev').onclick = () => advance(-1)
  panel.querySelector('.music-next').onclick = () => advance(1)
  panel.querySelector('.music-seek').oninput = (e) => {
    audio.currentTime = Number(e.target.value)
  }
  panel.querySelector('.music-seek').onchange = () => checkpoint(true)
  const volume = panel.querySelector('.music-volume')
  volume.oninput = () => {
    audio.muted = false
    audio.volume = Number(volume.value) / 100
  }
  volume.onchange = () => {
    if (Number(volume.value)) audibleVolume = Number(volume.value)
    save?.({ volume: Number(volume.value) })
  }
  panel.querySelector('.music-mute').onclick = () => {
    const current = Math.round(audio.volume * 100)
    if (current && !audio.muted) audibleVolume = current
    const value = current && !audio.muted ? 0 : audibleVolume
    audio.muted = false
    audio.volume = value / 100
    save?.({ volume: value })
    render()
  }
  for (const button of panel.querySelectorAll('[data-playback]'))
    button.onclick = () => {
      if (button.dataset.playback === playback) return
      setPlayback(button.dataset.playback)
      render()
      save?.({ playback })
    }
  bindQueue(panel)
  drawQueue(panel)
  if (queue.length && !source && !loading) void loadCurrent(false)
}
