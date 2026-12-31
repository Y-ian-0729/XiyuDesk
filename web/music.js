/* The player belongs to the page, not the modal. Only the selected file has a URL. */
const audio = new Audio()
audio.preload = 'metadata'
const queue = []
let index = -1
let source = ''
let message = ''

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
  const minutes = Math.floor(seconds / 60)
  return minutes + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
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

function render() {
  const panel = document.getElementById('music-player')
  if (!panel) return
  const current = queue[index]
  const title = panel.querySelector('.music-title')
  title.textContent = current?.name || '选择本地音频'
  title.title = current?.name || ''
  const zero = audio.volume === 0 || audio.muted
  panel.querySelector('.music-status').textContent =
    message ||
    (zero
      ? '当前已静音，调高音量即可恢复声音'
      : !current
        ? '文件仅在本机播放，不会上传'
        : audio.ended
          ? '播放结束'
          : audio.paused
            ? '可继续播放'
            : '正在播放')
  panel.querySelector('.music-volume').value = Math.round(audio.volume * 100)
  panel.querySelector('.music-volume-text').textContent = Math.round(audio.volume * 100) + '%'
  const play = panel.querySelector('.music-play')
  play.disabled = !current
  play.textContent = audio.error ? '重试' : audio.paused ? '播放' : '暂停'
  panel.querySelector('.music-prev').disabled = queue.length < 2
  panel.querySelector('.music-next').disabled = queue.length < 2
  panel.querySelector('.music-clear').disabled = !current
  panel.querySelector('.music-count').textContent = '播放列表 · ' + queue.length
  const list = panel.querySelector('.music-list')
  if (list.childElementCount !== queue.length) {
    const buttons = queue.map((file, i) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = i + 1 + '.  ' + file.name
      button.title = file.name
      button.addEventListener('click', () => select(i, true))
      return button
    })
    list.replaceChildren(...buttons)
  }
  const selected = list.children[index]
  if (selected && !selected.hasAttribute('aria-current')) {
    list.querySelector('[aria-current]')?.removeAttribute('aria-current')
    selected.setAttribute('aria-current', 'true')
    selected.scrollIntoView({ block: 'nearest' })
  }
  syncTime()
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
  source = URL.createObjectURL(queue[index])
  audio.src = source
  render()
  if (autoplay) playCurrent()
}

audio.addEventListener('error', () => {
  if (!audio.error || !source) return
  message = '无法读取音频，请检查文件或更换格式'
  render()
})
audio.addEventListener('ended', () => {
  if (audio.ended && index + 1 < queue.length) select(index + 1, true)
  else render()
})
for (const event of ['play', 'pause', 'volumechange']) audio.addEventListener(event, render)
for (const event of ['timeupdate', 'durationchange', 'loadedmetadata'])
  audio.addEventListener(event, syncTime)

export function openMusic(modal) {
  modal(
    '本地音乐',
    `
    <div id="music-player">
      <input type="file" accept="audio/*,.mp3,.wav,.flac,.aac,.ogg,.opus,.m4a,.weba" multiple hidden>
      <div class="music-track">
        <div class="music-art" aria-hidden="true">♫</div>
        <div>
          <div class="music-title" dir="auto"></div>
          <div class="music-status" role="status"></div>
        </div>
      </div>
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
      <label class="music-line">
        音量
        <input type="range" class="music-volume" min="0" max="100" step="1" aria-label="音量">
        <span class="music-volume-text"></span>
      </label>
      <div class="music-toolbar">
        <strong class="music-count"></strong>
        <button class="music-clear">清空列表</button>
        <button class="btn music-add">添加音频</button>
      </div>
      <div class="music-list" role="group" aria-label="播放列表"></div>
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
    for (const file of accepted) queue.push(file)
    if (index < 0 && queue.length) select(0, false)
    if (files.length !== accepted.length) message = '已跳过非音频文件'
    render()
  }
  panel.querySelector('.music-add').onclick = () => field.click()
  panel.querySelector('.music-clear').onclick = () => {
    releaseSource()
    queue.length = 0
    index = -1
    message = ''
    render()
  }
  panel.querySelector('.music-play').onclick = () => {
    if (audio.error) select(index, true)
    else if (audio.paused) playCurrent()
    else audio.pause()
  }
  panel.querySelector('.music-prev').onclick = () =>
    select((index + queue.length - 1) % queue.length, true)
  panel.querySelector('.music-next').onclick = () => select((index + 1) % queue.length, true)
  panel.querySelector('.music-seek').oninput = (e) => {
    audio.currentTime = Number(e.target.value)
  }
  panel.querySelector('.music-volume').oninput = (e) => {
    audio.muted = false
    audio.volume = Number(e.target.value) / 100
  }
  render()
}
