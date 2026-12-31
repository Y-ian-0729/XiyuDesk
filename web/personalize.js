import { palettes, presets, slots, shareCode, readCode } from './workspace.js'

// A photo chosen in the inspector is a temporary layer, never part of a
// profile code, localStorage or the host preference file.
const photos = new Map()
function showPhoto(slot) {
  const next = photos.get(slot)
  const prev = document.getElementById('local-scene')
  if (next === prev) return
  prev?.remove()
  if (next) document.getElementById('ambient').before(next)
}
async function decodePhoto(file) {
  if (!file || file.size > 8 * 1024 * 1024 || !['image/png', 'image/jpeg'].includes(file.type))
    throw new Error('请选择 8 MB 以内的静态 PNG 或 JPEG 图片。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (file.type === 'image/png') {
    const view = new DataView(bytes.buffer)
    if (
      bytes.length < 33 ||
      view.getUint32(0) !== 0x89504e47 ||
      view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(16) * view.getUint32(20) > 20000000
    )
      throw new Error('PNG 无效或超过 2000 万像素。')
    for (let i = 8; i + 12 <= bytes.length; i += 12 + view.getUint32(i)) {
      if (view.getUint32(i + 4) === 0x6163544c) throw new Error('请使用静态图片。')
    }
  } else if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255)
    throw new Error('JPEG 文件无效。')
  const image = new Image()
  image.id = 'local-scene'
  image.alt = ''
  image.src = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
  await image.decode()
  if (image.naturalWidth * image.naturalHeight > 20000000)
    throw new Error('请使用 2000 万像素以内的图片。')
  return image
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
  body.dataset.scene = active.scene
  showPhoto(prefs.state.active)
  desk.dataset.layout = active.layout
  desk.dataset.dock = active.dockSize
  for (const flag of ['player', 'timer', 'cost', 'dense', 'largeText'])
    desk.classList.toggle('pref-' + flag, active[flag])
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
    return `<h3 class="row sb">桌面背景<button class="photoChoose row" id="choosePhoto" title="选择 8 MB 以内的 JPEG 或 PNG，仅本次使用">${icon('plus', 16)}${local ? '更换图片' : '本地图片'}</button></h3>
      <input id="localPhoto" type="file" accept="image/jpeg,image/png" hidden>
      ${local ? '<div class="photoNote row sb">图片仅在当前页面生效<button id="clearPhoto">移除图片</button></div>' : ''}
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
      <h3>总览布局</h3>
      <div class="layoutList">${[
        ['overview', '数据在左'],
        ['reverse', '仪表在左'],
        ['projects', '项目优先'],
      ]
        .map(
          ([id, label]) =>
            `<button data-setting="layout" data-choice="${id}" aria-pressed="${p.layout === id}"><i class="wire-${id}"><em></em><em></em><em></em></i>${label}</button>`,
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
    return `<h3>分享当前方案</h3><p>只包含外观与布局偏好，使用本地图片时分享内置背景。星标、常用指令、音乐、会话和账号信息均不会随方案分享。</p>
      <textarea aria-label="当前方案代码" readonly id="shareOut" spellcheck="false"></textarea>
      <button class="btn" id="copyStyle">${icon('copy', 17)}复制方案代码</button>
      <h3>导入方案</h3><p>点「应用」替换当前方案。关闭面板前，可撤销此方案最近一次导入，恢复导入前的设置。</p>
      <textarea aria-label="粘贴方案代码" id="shareIn" placeholder="XIYU-1 …" maxlength="1600" spellcheck="false"></textarea>
      <div class="row"><button class="btn cta" id="loadStyle">应用</button>
      <button class="btn" id="undoStyle" disabled>撤销导入</button></div>
      <p role="status" id="shareStatus"></p>`
  }
  function paint(focusTarget) {
    const previous = pane.querySelector('.studioPage')?.scrollTop || 0
    pane.innerHTML = `<div class="studioSlots">${slots.map((name, i) => `<button data-slot="${i}" title="Ctrl + Alt + ${i + 1}" aria-pressed="${prefs.state.active === i}"><i style="background:${palettes[prefs.state.profiles[i].palette][1]}"></i>${name}</button>`).join('')}</div>
      <p class="slotHint">每套方案独立保存 · Ctrl + Alt + 1 / 2 / 3 切换</p>
      <nav class="row">${[
        ['look', '外观布局'],
        ['tools', '组件与习惯'],
        ['code', '分享方案'],
      ]
        .map(
          ([key, label]) =>
            `<button data-studio-tab="${key}" aria-pressed="${key === page}">${label}</button>`,
        )
        .join('')}</nav>
      <div class="studioPage">${page === 'look' ? look() : page === 'tools' ? options() : transfer()}</div>
      <div class="row sb studioEnd"><button id="restoreProfile" class="row">${icon('reset', 17)}重置当前方案</button><button class="btn cta" data-act="close">完成</button></div>`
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
        const image = await decodePhoto(file)
        if (!f.isConnected || prefs.state.active !== slot) return
        photos.set(slot, image)
        showPhoto(slot)
        paint('#choosePhoto')
        notify('已使用本地图片，刷新后恢复内置背景。')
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
      focus.configure(prefs.state.minutes, prefs.state.rest)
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
      photos.delete(prefs.state.active)
      showPhoto(prefs.state.active)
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
      if (setting === 'scene') photos.delete(prefs.state.active)
      prefs.edit({ [setting]: choice })
      target = `[data-setting="${setting}"][data-choice="${choice}"]`
    } else if (flag) {
      prefs.edit({ [flag]: !prefs.current()[flag] })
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
      photos.delete(prefs.state.active)
      imports.delete(prefs.state.active)
      prefs.edit(presets[prefs.state.active])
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
      const snapshot = { profile: prefs.current(), photo: photos.get(active) }
      if (!prefs.edit(data)) return
      if (restore) imports.delete(active)
      else imports.set(active, snapshot)
      if (restore && undo.photo) photos.set(active, undo.photo)
      else photos.delete(active)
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
