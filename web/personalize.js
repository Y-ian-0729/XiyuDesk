import { palettes, presets, slots, shareCode, readCode, shareLimit } from './workspace.js'
import { installed } from './packs.js'
let mediaStore
import { optional } from './modules.js'
const loadScenePanel = optional(() => import('./scene-panel.js'), 'scenes')

// Photo files live in their own per-profile media slots. They never become
// part of the JSON preferences or the appearance code. Only the visible slot
// keeps a decoded image. The file remains available for undo after import.
const photos = new Map()
const revisions = [0, 0, 0]
const photoStates = new Map()
let activePhoto
let ready
let report

function updatePhotoState(slot, state) {
  photoStates.set(slot, state)
  if (slot === activePhoto)
    document.getElementById('studio')?.dispatchEvent(new Event('photo-state'))
}

// Each slot keeps only an immutable id until it becomes visible. A retained
// backup contains the compressed File for undo, never a decoded canvas.
let resizeTimer
function releaseSurface(record) {
  const image = record?.image
  if (!image) return
  image.remove()
  image.width = image.height = 0
  record.image = null
}

function resizePhoto() {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    const record = photos.get(activePhoto)
    if (record?.loading) record.resized = true
    else if (record) showPhoto(activePhoto)
  }, 240)
}

function viewport() {
  return [
    Math.max(1, Math.round(window.innerWidth * window.devicePixelRatio)),
    Math.max(1, Math.round(window.innerHeight * window.devicePixelRatio)),
  ]
}

function loadPhoto(slot, record) {
  if (record.file) return Promise.resolve(record.file)
  return (record.pending ??= mediaStore
    .file('wall' + slot, record.id)
    .then((file) => {
      if (photos.get(slot) === record && slot === activePhoto) record.file = file
      return file
    })
    .finally(() => {
      record.pending = null
    }))
}

function showPhoto(slot) {
  if (activePhoto !== slot) {
    const previous = photos.get(activePhoto)
    releaseSurface(previous)
    if (previous && photoStates.get(activePhoto) === 'saved') previous.file = null
    activePhoto = slot
  }
  const record = photos.get(slot)
  if (!record) return
  const [width, height] = viewport()
  if (record.image) {
    if (!record.image.isConnected) document.getElementById('ambient').before(record.image)
    if (record.image.dataset.viewport === width + 'x' + height) return
  }
  if (record.loading || record.broken) return
  record.loading = true
  const active = () => activePhoto === slot && photos.get(slot) === record
  loadPhoto(slot, record)
    .then(async (file) => {
      if (!active()) return
      const info = (record.info ??= await inspectPhoto(file))
      if (!active()) return
      const image = await drawPhoto(file, info)
      if (!active()) {
        image.width = image.height = 0
        return
      }
      releaseSurface(record)
      record.image = image
      showPhoto(slot)
    })
    .catch(() => {
      if (photos.get(slot) !== record) return
      if (!record.image) {
        record.broken = true
        updatePhotoState(slot, 'broken')
        if (slot === activePhoto) report?.('背景图片已损坏，请在个性化中移除或重新选择。')
      }
    })
    .finally(() => {
      record.loading = false
      if (active() && !record.broken && (!record.image || record.resized)) {
        record.resized = false
        showPhoto(slot)
      }
    })
}

let photoEpoch = 0
export const photoBusy = () =>
  Array.from(photoStates.values()).some((v) => ['saving', 'removing'].includes(v))
export function releasePhotos() {
  photoEpoch++
  clearTimeout(resizeTimer)
  window.removeEventListener('resize', resizePhoto)
  for (const record of photos.values()) releaseSurface(record)
  ready = activePhoto = mediaStore = undefined
  photos.clear()
  photoStates.clear()
  revisions.fill(0)
  document.getElementById('local-scene')?.remove()
}
export function restorePhotos(prefs, notify) {
  const epoch = photoEpoch
  report = notify
  window.addEventListener('resize', resizePhoto)
  ready ??= import('./media.js').then((module) => {
    if (epoch !== photoEpoch) return
    mediaStore = module.mediaStore
    return Promise.all(
      slots.map(async (_, slot) => {
        try {
          const item = (await mediaStore.read('wall' + slot))?.files[0]
          if (epoch !== photoEpoch || revisions[slot]) return
          if (!item) return updatePhotoState(slot, 'empty')
          photos.set(slot, { id: item.id })
          if (prefs.state.active === slot) showPhoto(slot)
          updatePhotoState(slot, 'saved')
        } catch {
          if (epoch === photoEpoch && !revisions[slot]) updatePhotoState(slot, 'broken')
        }
      }),
    )
  })
  return ready
}

function changePhoto(slot, record) {
  if (!installed('wallpaper')) return
  if (!mediaStore) {
    void ready?.then(() => changePhoto(slot, record))
    return
  }
  const state = photoStates.get(slot)
  if (!record && !photos.has(slot) && (state === 'empty' || state === 'removing')) return
  const epoch = photoEpoch
  const revision = ++revisions[slot]
  if (record !== photos.get(slot)) releaseSurface(photos.get(slot))
  const files = []
  if (record) {
    const { id, file } = record
    files.push({ id, file, name: file.name, type: file.type, size: file.size })
    photos.set(slot, record)
  } else photos.delete(slot)
  showPhoto(slot)
  updatePhotoState(slot, record ? 'saving' : 'removing')
  mediaStore.write('wall' + slot, { files, index: 0, position: 0 }).then(
    () => {
      if (epoch !== photoEpoch || revision !== revisions[slot]) return
      if (record && slot !== activePhoto) record.file = null
      updatePhotoState(slot, record ? 'saved' : 'empty')
    },
    () => {
      if (epoch !== photoEpoch || revision !== revisions[slot]) return
      updatePhotoState(slot, record ? 'failed' : 'removeFailed')
      report?.(
        record
          ? '未能保存背景图片，本次调整仅在当前页面有效。'
          : '未能移除本机保存的图片，请重试。',
      )
    },
  )
}

function pixels(width, height, oriented = false) {
  if (!width || !height || width * height > 20000000)
    throw new Error('请使用 2000 万像素以内的图片。')
  return { width, height, oriented }
}

async function inspectPhoto(file, raw) {
  if (!file || file.size > 8 * 1024 * 1024 || !['image/png', 'image/jpeg'].includes(file.type))
    throw new Error('请选择 8 MB 以内的静态 PNG 或 JPEG 图片。')
  const bytes = raw ?? new Uint8Array(await file.arrayBuffer())
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (file.type === 'image/png') {
    if (
      bytes.length < 33 ||
      view.getUint32(0) !== 0x89504e47 ||
      view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 ||
      view.getUint32(12) !== 0x49484452
    )
      throw new Error('PNG 图片无效。')
    for (let i = 8; i + 12 <= bytes.length; i += 12 + view.getUint32(i)) {
      if (view.getUint32(i + 4) === 0x6163544c) throw new Error('请使用静态图片。')
    }
    return pixels(view.getUint32(16), view.getUint32(20))
  }
  // Reject oversized JPEGs from the frame header, before decoding a single
  // pixel. For EXIF images the browser determines the final orientation.
  if (bytes[0] === 255 && bytes[1] === 216) {
    let oriented = false
    for (let i = 2; i + 3 < bytes.length; ) {
      if (bytes[i] !== 255) break
      while (bytes[i] === 255) i++
      const marker = bytes[i++]
      if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      const length = view.getUint16(i)
      if (length < 2 || i + length > bytes.length) break
      if (marker === 0xe1) oriented = true
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (length < 8) break
        return pixels(view.getUint16(i + 5), view.getUint16(i + 3), oriented)
      }
      i += length
    }
  }
  throw new Error('JPEG 图片无效。')
}

// Fit the same centered cover crop as #local-scene. Never retain pixels
// outside the viewport or a second full-resolution Data URL representation.
async function drawPhoto(file, info) {
  const [width, height] = viewport()
  const image = document.createElement('canvas')
  image.id = 'local-scene'
  image.setAttribute('aria-hidden', 'true')
  image.dataset.viewport = width + 'x' + height
  let bitmap
  try {
    if (info.oriented) bitmap = await createImageBitmap(file)
    const src = bitmap ?? info
    pixels(src.width, src.height)
    const ratio = Math.min(src.width / width, src.height / height)
    const w = Math.max(1, Math.round(width * ratio))
    const h = Math.max(1, Math.round(height * ratio))
    const x = Math.floor((src.width - w) / 2),
      y = Math.floor((src.height - h) / 2)
    image.width = Math.min(width, w)
    image.height = Math.min(height, h)
    if (!bitmap) {
      bitmap = await createImageBitmap(file, x, y, w, h, {
        resizeWidth: image.width,
        resizeHeight: image.height,
        resizeQuality: 'high',
      })
      const dest = image.getContext('bitmaprenderer')
      if (dest) {
        dest.transferFromImageBitmap(bitmap)
        return image
      }
    }
    const ctx = image.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    if (info.oriented) ctx.drawImage(bitmap, x, y, w, h, 0, 0, image.width, image.height)
    else ctx.drawImage(bitmap, 0, 0)
    return image
  } finally {
    bitmap?.close()
  }
}

async function decodePhoto(file) {
  if (!file || file.size > 8 * 1024 * 1024)
    throw new Error('请选择 8 MB 以内的静态 PNG 或 JPEG 图片。')
  // Freeze a newly selected on-disk file once so moving the original cannot
  // break a queued save. Files restored from our own storage skip this copy.
  const bytes = new Uint8Array(await file.arrayBuffer())
  const info = await inspectPhoto(file, bytes)
  const name = file.type === 'image/png' ? 'wallpaper.png' : 'wallpaper.jpg'
  const copy = new File([bytes], name, { type: file.type })
  return { image: await drawPhoto(copy, info), file: copy, info }
}

export const wallpaper = {
  async current(slot) {
    await ready
    const record = photos.get(slot)
    if (!record) return null
    const file = await loadPhoto(slot, record)
    if (photos.get(slot) !== record) throw new Error('背景已切换，请重试。')
    return { id: record.id, file, info: record.info }
  },
  async decode(url) {
    const bytes = Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0))
    return {
      id: crypto.randomUUID(),
      ...(await decodePhoto(new File([bytes], 'wallpaper.jpg', { type: 'image/jpeg' }))),
    }
  },
  set(slot, record) {
    changePhoto(slot, record)
  },
}
export function applyAppearance(prefs) {
  const active = prefs.current()
  const body = document.body
  const desk = document.getElementById('desktop')
  const [, accent, secondary, shift] = palettes[active.palette]
  body.style.setProperty('--accent', accent)
  body.style.setProperty('--secondary', secondary)
  body.style.setProperty('--shift', shift + 'deg')
  body.style.setProperty('--shade', active.shade / 100)
  body.dataset.scene = installed('wallpaper') ? active.scene : 'ink'
  if (installed('wallpaper')) showPhoto(prefs.state.active)
  desk.dataset.layout = active.layout
  desk.dataset.dock = active.dockSize
  for (const flag of ['player', 'timer', 'cost', 'dense', 'largeText'])
    desk.classList.toggle(
      'pref-' + flag,
      active[flag] &&
        (flag !== 'timer' || installed('focus')) &&
        (flag !== 'player' || installed('music')),
    )
  document.getElementById('settings-open').title =
    '个性化 · ' + slots[prefs.state.active] + ' (Ctrl + ,)'
}

export function customize({ prefs, modal, icon, apply, focus, notify, clearStars }) {
  modal('个性化', '<div id="studio"></div>')
  const pane = document.getElementById('studio')
  let page = 'look'
  // Keep one pre-import snapshot per profile while the drawer is open.
  const imports = new Map()
  const segment = (key, options) =>
    `<div class="choices">${options
      .map(
        ([value, name]) =>
          `<button data-setting="${key}" data-choice="${value}" aria-pressed="${prefs.current()[key] === value}">${name}</button>`,
      )
      .join('')}</div>`
  function toggle(key, label) {
    return `<button class="studioSwitch row sb" data-switch="${key}" role="switch" aria-checked="${prefs.current()[key]}">${label}<i></i></button>`
  }
  function look() {
    const p = prefs.current()
    const scenes = [
      ['planet', '星际'],
      ['aurora', '极光'],
      ['grid', '网格'],
      ['ink', '纯色'],
    ]
    const local = photos.has(prefs.state.active)
    const free = ['home', 'live', 'welcome'].some(
      (key) => Object.keys(p.frames?.[key] || {}).length,
    )
    return `<h3 class="row sb">桌面背景<button class="photoChoose row" id="choosePhoto" title="选择 8 MB 以内的 JPEG 或 PNG，图片将随当前方案保存在本机">${icon('plus', 16)}${local ? '更换图片' : '本地图片'}</button></h3>
      <input id="localPhoto" type="file" accept="image/jpeg,image/png" hidden>
      <div class="photoNote row sb"><span role="status"></span><button id="clearPhoto">移除图片</button></div>
      <div class="sceneList">${scenes
        .map(
          ([id, label]) =>
            `<button data-setting="scene" data-choice="${id}" aria-pressed="${!local && p.scene === id}"><i class="scene-${id}"></i>${label}</button>`,
        )
        .join('')}</div>
      <label class="shadeField row">背景压暗<input type="range" data-shade aria-label="背景压暗" min="0" max="80" step="5" value="${p.shade}"><output>${p.shade}%</output></label>
      <h3 class="row sb">主题色<span>${palettes[p.palette][0]}</span></h3>
      <div class="swatches row sb">${Object.entries(palettes)
        .map(
          ([key, [name, a, b]]) =>
            `<button data-setting="palette" data-choice="${key}" aria-label="${name}" title="${name}" aria-pressed="${key === p.palette}" style="--sw:${a};--end:${b}">${key === p.palette ? icon('check', 20, 2.6) : ''}</button>`,
        )
        .join('')}</div>
      <h3>总览布局 ${free ? '<span>已自定义，选预设将还原总览排布</span>' : ''}</h3>
      <div class="layoutList">${[
        ['overview', '数据在左'],
        ['reverse', '仪表在左'],
        ['projects', '项目优先'],
      ]
        .map(
          ([id, label]) =>
            `<button data-setting="layout" data-choice="${id}" aria-pressed="${!free && p.layout === id}"><i class="wire-${id}"><em></em><em></em><em></em></i>${label}</button>`,
        )
        .join('')}</div>
      <h3>Dock 图标大小</h3>${segment('dockSize', [
        ['small', '小'],
        ['normal', '标准'],
        ['large', '大'],
      ])}`
  }
  function options() {
    return `<h3>界面与阅读</h3><div class="switches">
    ${toggle('compact', '收起左侧项目栏')}${toggle('dense', '紧凑项目列表')}
    ${toggle('largeText', '放大结论与消息文字')}${toggle('cost', '显示示例费用')}
    ${toggle('player', '显示底部播放器')}${toggle('timer', '显示专注计时器')}</div>
    <h3>进入项目时</h3>${segment('opening', [
      ['last', '沿用上次'],
      ['flow', '流程图'],
      ['detail', '会话详情'],
    ])}
    <h3>计时时长 <span>所有方案共用，下一轮生效</span></h3>
    <div class="row sb times">${[
      ['minutes', '专注', 120],
      ['rest', '休息', 30],
    ]
      .map(
        ([key, title, max]) =>
          `<label>${title}<input type="number" min="1" max="${max}" value="${prefs.state[key]}" data-duration="${key}" aria-label="${title}分钟"> 分钟</label>`,
      )
      .join('')}</div>
    <p>示例图表范围、类型和项目排序会按方案记住。</p>
    ${prefs.state.bookmarks.length ? `<button id="cleanStars" class="cleanStars">清除保存在本机的 ${prefs.state.bookmarks.length} 个星标</button>` : ''}`
  }
  function transfer() {
    return `<button type="button" class="btn" data-act="packs">组件市场</button> <button class="btn cta" data-act="market">主题市场 · 分享整套桌面</button> <button type="button" class="btn" data-act="components">跨屏工作台</button><h3>分享当前方案</h3><p>简版代码只含内置组件与外观偏好。要包含扩展或自选壁纸，请使用主题市场。星标、常用指令、音乐、会话和账号信息均不会随方案分享。</p>
      <textarea aria-label="当前方案代码" readonly id="shareOut" spellcheck="false"></textarea>
      <button class="btn" id="copyStyle">${icon('copy', 17)}复制方案代码</button>
      <h3>导入方案</h3><p>点「应用」替换当前方案。关闭面板前，可撤销此方案最近一次导入，恢复导入前的设置。</p>
      <textarea aria-label="粘贴方案代码" id="shareIn" placeholder="XIYU-1 …" maxlength="${shareLimit}" spellcheck="false"></textarea>
      <div class="row"><button class="btn cta" id="loadStyle">应用</button>
      <button class="btn" id="undoStyle" disabled>撤销导入</button></div>
      <p role="status" id="shareStatus"></p>`
  }
  function reflectPhoto() {
    const note = pane.querySelector('.photoNote')
    if (!note) return
    const active = prefs.state.active
    const local = photos.has(active)
    const labels = {
      saved: '当前方案的背景已保存到本机',
      saving: '正在保存背景图片…',
      failed: '保存失败，图片仅本次有效',
      removing: '正在移除本机副本…',
      removeFailed: '移除失败，请重试',
      broken: '无法读取保存的图片',
    }
    const state = photoStates.get(active)
    pane.querySelector('#choosePhoto').lastChild.textContent = local ? '更换图片' : '本地图片'
    for (const scene of pane.querySelectorAll('[data-setting="scene"]'))
      scene.setAttribute(
        'aria-pressed',
        String(!local && scene.dataset.choice === prefs.current().scene),
      )
    note.hidden = !labels[state]
    note.querySelector('span').textContent = labels[state] || ''
    note.querySelector('button').hidden = state === 'removing'
    note.dataset.state = state || 'reading'
  }
  pane.addEventListener('photo-state', reflectPhoto)
  function paint(focusTarget) {
    const previous = pane.querySelector('.studioPage')?.scrollTop || 0
    pane.innerHTML = `<div class="studioSlots">${slots.map((name, i) => `<button data-slot="${i}" title="Ctrl + Alt + ${i + 1}" aria-pressed="${prefs.state.active === i}"><i style="background:${palettes[prefs.current(i).palette][1]}"></i>${name}</button>`).join('')}</div>
      <p class="slotHint">每套方案独立保存 · Ctrl + Alt + 1 / 2 / 3 切换</p>
      <nav class="row">${[
        ['look', '外观布局'],
        ['tools', '组件与习惯'],
        ['scenes', '动态布局'],
        ['code', '分享方案'],
      ]
        .map(
          ([key, label]) =>
            `<button data-studio-tab="${key}" aria-pressed="${key === page}">${label}</button>`,
        )
        .join('')}</nav>
      <div class="studioPage">${page === 'look' ? look() : page === 'tools' ? options() : page === 'scenes' ? '<div id="scene-settings"></div>' : transfer()}</div>
      <div class="row sb studioEnd"><button id="restoreProfile" class="row">${icon('reset', 17)}重置当前方案</button><button class="btn cta" data-act="close">完成</button></div>`
    if (!installed('scenes')) pane.querySelector('[data-studio-tab=scenes]')?.remove()
    if (!installed('market')) pane.querySelector('[data-act=market]')?.remove()
    if (!installed('music')) pane.querySelector('[data-switch=player]')?.remove()
    if (!installed('focus')) {
      pane.querySelector('[data-switch=timer]')?.remove()
      const times = pane.querySelector('.times')
      times?.previousElementSibling?.remove()
      times?.remove()
    }
    if (!installed('dock')) {
      const dock = pane.querySelector('[data-setting=dockSize]')?.parentElement
      dock?.previousElementSibling?.remove()
      dock?.remove()
    }
    if (!installed('wallpaper')) {
      for (const node of pane.querySelectorAll(
        'h3:has(#choosePhoto),#localPhoto,.photoNote,.sceneList,.shadeField',
      ))
        node.remove()
    }
    if (page === 'look') reflectPhoto()
    if (page === 'scenes' && installed('scenes')) {
      const target = pane.querySelector('#scene-settings')
      loadScenePanel()
        .then(({ scenePanel }) => {
          if (target.isConnected) scenePanel(target, prefs, notify)
        })
        .catch(() => {
          if (target.isConnected) target.textContent = '动态布局载入失败，请重新打开设置。'
        })
    }
    if (page === 'code') {
      pane.querySelector('#shareOut').value = shareCode(prefs.current())
      pane.querySelector('#undoStyle').disabled = !imports.has(prefs.state.active)
    }
    if (focusTarget) pane.querySelector(focusTarget)?.focus({ preventScroll: true })
    pane.querySelector('.studioPage').scrollTop = previous
  }
  pane.oninput = (e) => {
    if (!e.target.matches('[data-shade]')) return
    const value = e.target.valueAsNumber
    document.body.style.setProperty('--shade', value / 100)
    pane.querySelector('output').textContent = value + '%'
  }
  pane.onchange = async (e) => {
    const f = e.target,
      key = f.dataset.duration
    if (f.id === 'localPhoto') {
      const slot = prefs.state.active
      const file = f.files[0]
      if (!file) return
      try {
        const photo = await decodePhoto(file)
        if (!f.isConnected || prefs.state.active !== slot) return releaseSurface(photo)
        changePhoto(slot, { id: crypto.randomUUID(), ...photo })
        paint('#choosePhoto')
      } catch (e) {
        f.value = ''
        notify(e.name === 'Error' ? e.message : '无法显示图片，请选择静态 PNG 或 JPEG。')
      }
      return
    }
    if (key) {
      if (!f.value || !f.validity.valid || !Number.isInteger(f.valueAsNumber)) {
        f.value = prefs.state[key]
        notify('请输入 1 到 ' + f.max + ' 之间的整数')
        return
      }
      prefs.update({ [key]: f.valueAsNumber })
      focus?.configure(prefs.state.minutes, prefs.state.rest)
    }
    if (f.matches('[data-shade]')) prefs.edit({ shade: f.valueAsNumber })
  }
  pane.onclick = async (e) => {
    const btn = e.target.closest('button')
    if (!btn || btn.disabled || btn.dataset.act) return
    e.stopPropagation()
    const { slot, setting, choice, studioTab } = btn.dataset
    const flag = btn.dataset.switch
    let target
    if (btn.id === 'choosePhoto') return pane.querySelector('#localPhoto').click()
    if (btn.id === 'clearPhoto') {
      changePhoto(prefs.state.active)
      return paint('#choosePhoto')
    }
    if (btn.id === 'cleanStars') {
      if (!btn.dataset.armed) {
        btn.dataset.armed = 'yes'
        btn.textContent = '再次点击确认清除本机星标'
        return
      }
      prefs.update({ bookmarks: [] })
      clearStars()
      paint()
      return
    }
    if (studioTab) {
      page = studioTab
      paint(`[data-studio-tab="${page}"]`)
      pane.querySelector('.studioPage').scrollTop = 0
      return
    } else if (slot !== undefined) {
      prefs.update({ active: +slot })
      target = `[data-slot="${slot}"]`
    } else if (setting) {
      const patch = { [setting]: choice }
      if (setting === 'layout') {
        const frames = { ...prefs.current().frames }
        for (const key of ['home', 'live', 'welcome']) delete frames[key]
        patch.frames = frames
      }
      if (!prefs.edit(patch)) return
      if (setting === 'scene') changePhoto(prefs.state.active)
      target = `[data-setting="${setting}"][data-choice="${choice}"]`
    } else if (flag) {
      const patch = { [flag]: !prefs.current()[flag] }
      if (flag === 'timer' || flag === 'player') {
        // An explicit profile-wide switch clears per-page visibility overrides.
        const id = flag === 'timer' ? 'focus' : 'music'
        patch.frames = structuredClone(prefs.current().frames)
        for (const boxes of Object.values(patch.frames)) delete boxes[id]
      }
      prefs.edit(patch)
      target = `[data-switch="${flag}"]`
    } else if (btn.id === 'restoreProfile') {
      if (!btn.dataset.armed) {
        btn.dataset.armed = 'yes'
        btn.textContent = '再次点击确认重置'
        setTimeout(() => {
          if (btn.isConnected) {
            delete btn.dataset.armed
            btn.textContent = '重置当前方案'
          }
        }, 4000)
        return
      }
      if (!prefs.edit(presets[prefs.state.active])) return
      changePhoto(prefs.state.active)
      imports.delete(prefs.state.active)
      target = '#restoreProfile'
    } else if (btn.id === 'copyStyle') {
      const code = pane.querySelector('#shareOut')
      const status = pane.querySelector('#shareStatus')
      try {
        await navigator.clipboard.writeText(code.value)
        status.textContent = '方案代码已复制'
      } catch {
        code.select()
        status.textContent = '已选中方案代码，按 Ctrl + C 复制'
      }
      return
    } else if (btn.id === 'loadStyle' || btn.id === 'undoStyle') {
      const restore = btn.id === 'undoStyle'
      const undo = imports.get(prefs.state.active)
      const data = restore ? undo?.profile : readCode(pane.querySelector('#shareIn').value)
      if (!data) {
        pane.querySelector('#shareStatus').textContent =
          '无法识别这份方案，请检查是否粘贴了完整的 XIYU-1 代码。'
        return
      }
      const active = prefs.state.active
      await ready
      if (!btn.isConnected || prefs.state.active !== active) return
      let photo
      try {
        if (!restore) photo = await wallpaper.current(active)
      } catch {
        pane.querySelector('#shareStatus').textContent =
          '无法保存当前背景快照，请重新选择或移除损坏的图片。'
        return
      }
      if (!btn.isConnected || prefs.state.active !== active) return
      const snapshot = { profile: prefs.current(), photo }
      if (!prefs.edit(data)) return
      if (restore) imports.delete(active)
      else imports.set(active, snapshot)
      changePhoto(active, restore ? undo.photo : null)
      apply()
      paint('#loadStyle')
      pane.querySelector('#shareStatus').textContent = restore
        ? '已撤销导入。'
        : '已应用到当前方案。'
      return
    } else return
    apply()
    paint(target)
  }
  paint()
}
