import * as activity from './modules.js'
activity.registerCalls?.('extensions', 'market')
import { market } from './market-store.js'
import { marketStorage } from './desktop.js'
import { palettes, slots as profiles } from './workspace.js'
import { installed as hasPack } from './packs.js'
import { wallpaper } from './personalize.js'
import { examples, validateExtension } from './extensions.js'
import { createExtensionView } from './extension-view.js'
import {
  featured,
  makeTheme,
  decodePackage,
  validateTheme,
  resolveTheme,
  installSlot,
  refs,
  codePrefix,
  encodeMarket,
  limit,
} from './themes.js'
import { miniature, highlights } from './theme-cards.js'

const network = document.querySelector('meta[name="xiyu-community"]')?.content
const rollback = new Map()
export function clearThemeUndo() {
  rollback.clear()
  document.getElementById('theme-undo')?.remove()
}
const match = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const tabs = { featured: '精选主题', local: '我的桌面', community: '社区', extensions: '组件扩展' }
const pages = { home: '总览', live: '会话', flow: '流程', detail: '详情', welcome: '开始页' }
const descriptions = { 'world-clock': '世界时钟', timer: '专注计时', checklist: '清单' }
async function community(action, theme) {
  if (!network) throw new Error('未配置社区地址，仍可用文件或分享码交换桌面。')
  const result = await fetch('/api/community', {
    method: 'POST',
    mode: 'same-origin',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(18000),
    headers: { 'Content-Type': 'application/json', 'X-Xiyu-Community': network },
    body: JSON.stringify({ action, theme }),
  })
  if (!result.ok)
    throw new Error(
      { 409: '已有相同的投稿。', 429: '请求过多或社区已满，请稍后重试。' }[result.status] ||
        '暂时无法连接社区，请检查服务配置。',
    )
  return result.json()
}
async function portablePhoto(record) {
  if (!record) throw new Error('当前方案没有自选壁纸。')
  // Re-encode pixels under a size cap to omit file names and EXIF information.
  const source = await createImageBitmap(record.file)
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(
      1,
      2304 / Math.max(source.width, source.height),
      Math.sqrt(4000000 / (source.width * source.height)),
    )
    canvas.width = Math.max(1, Math.floor(source.width * scale))
    canvas.height = Math.max(1, Math.floor(source.height * scale))
    const ctx = canvas.getContext('2d', { alpha: false })
    ctx.fillStyle = '#081221'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.9, 0.78, 0.62, 0.46]) {
      const url = canvas.toDataURL('image/jpeg', quality)
      if (url.length <= 1600000) return url
    }
    throw new Error('壁纸压缩后仍过大，请取消勾选或换一张图片。')
  } finally {
    source.close()
  }
}
export function openMarket({
  section,
  prefs,
  modal,
  dismiss,
  notify,
  apply,
  icon,
  esc,
  openLibrary,
}) {
  const themes = hasPack('market'),
    extensions = hasPack('extensions')
  if (!themes && !extensions) return
  const enabledTab = (key) =>
    key === 'extensions' ? extensions : themes && Object.hasOwn(tabs, key)
  const importLabel = themes && extensions ? '导入桌面或组件' : themes ? '导入桌面' : '导入组件'
  modal(themes ? '主题市场' : '组件扩展', '<div id="theme-market"></div>')
  const pane = document.getElementById('theme-market'),
    slot = prefs.state.active
  const $ = (selector) => pane.querySelector(selector)
  const valid = () => pane.isConnected && slot === prefs.state.active
  let tab = !themes || (extensions && section === 'extensions') ? 'extensions' : 'featured',
    screen = 'grid',
    items = [],
    selected,
    query = '',
    busy = false,
    online = null,
    controller,
    photo,
    sharePhoto,
    wasImported = false,
    page = 'home'
  const saved = () => market.state.themes
  const installed = () => market.state.extensions
  const localIndex = (theme) => saved().findIndex((t) => match(theme, t))
  const installedKey = (manifest) =>
    Object.keys(installed()).find((k) => installed()[k].id === manifest.id)
  const msg = (text = '', bad = false) => {
    const el = $('.market-status')
    if (!el) return
    el.textContent = text
    el.classList.toggle('market-error', bad)
  }
  const action = (key, label, glyph = '', cls = '') =>
    `<button type="button" data-market="${key}" class="${cls}">${glyph ? icon(glyph, 17) : ''}${label}</button>`
  const chip = (t) => `<span class="market-chip">${esc(t)}</span>`
  const info = (theme) =>
    [palettes[theme.profile.palette][0], ...highlights(theme)].slice(0, 4).map(chip).join('')
  const top = () => `<div class="market-bar">
   <nav>${Object.entries(tabs)
     .filter(([key]) => enabledTab(key))
     .map(
       ([key, v]) =>
         `<button data-market="tab-${key}" aria-pressed="${tab === key && screen === 'grid'}">${v}${key === 'local' ? '<sup>' + saved().length + '</sup>' : ''}</button>`,
     )
     .join('')}</nav>
   <div class="market-actions">${themes && rollback.has(slot) ? action('undo', '撤销套用', 'reset') : ''}${action('import', '导入', 'importLog')}${themes ? action('create', '分享桌面', 'send', 'primary') : ''}</div></div>`
  const heading =
    () => `<div class="market-line"><div><strong>${tab === 'extensions' ? '组件扩展' : tab === 'local' ? '我的桌面' : tab === 'community' ? '社区主题' : '精选桌面'}</strong><span>${tab === 'extensions' ? '已安装 ' + Object.keys(installed()).length + ' / 6 · 仅运行内置视图' : tab === 'community' ? '经管理员审核后上架' : tab === 'local' ? '本机收藏与创作' : '一键套用到「' + profiles[slot] + '」，可撤销'}</span></div>
    <div class="market-actions">${tab === 'community' && network ? action('refresh', '刷新', 'reset') : ''}
    <label class="market-search">${icon('search', 17)}<input type="search" aria-label="搜索市场" placeholder="搜索名称、组件或作者"></label></div></div>`
  function list() {
    const board = $('.market-grid')
    if (!board) return
    let source
    if (tab === 'community') source = online || []
    else if (tab === 'extensions')
      source = [...Object.values(installed()), ...examples.filter((m) => !installedKey(m))]
    else source = tab === 'local' ? saved() : featured
    items = source.filter((t) =>
      [t.name, t.author, t.description, ...(t.profile ? highlights(t) : [descriptions[t.type]])]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    if (!items.length) {
      const communityTab = tab === 'community' && !online
      board.innerHTML = `<div class="market-empty">${icon(communityTab ? 'world' : 'layout', 40)}
        <b>${communityTab ? (network ? '连接已配置的主题社区' : '还没有连接主题社区') : query ? '没有匹配的结果' : tab === 'local' ? '收藏喜欢的桌面，或保存自己的设计' : '社区还没有上架的主题'}</b>
        <p>${communityTab ? (network ? '点击后仅获取公开主题，不会上传工作台内容。' : '团队可通过 XIYU_MARKET_URL 连接自建社区。也可以直接导入朋友分享的桌面包。') : query ? '试试搜索「日历」或「专注」。' : '用桌面包或分享码把喜欢的设计带到另一台电脑。'}</p>
        ${communityTab && network ? action('refresh', '加载社区', 'world', 'primary') : action('import', importLabel, 'importLog')}</div>`
      return
    }
    board.innerHTML = items
      .map((item, i) => {
        const fav = item.profile && localIndex(item) >= 0
        const color = palettes[item.profile?.palette || item.accent][1]
        const ext = !item.profile,
          applied = ext && installedKey(item)
        const cover = ext
          ? `<div class="extension-print"><i>${icon({ 'world-clock': 'world', checklist: 'list', timer: 'clock' }[item.type], 46, 1.5)}</i><b>${descriptions[item.type]}</b><small>${applied ? '已安装' : '可安装'}</small></div>`
          : miniature(item)
        return `<article class="market-card" data-index="${i}" style="--theme:${color}">
        <button class="market-cover" data-market="preview" aria-label="预览${esc(item.name)}">${cover}</button>
        ${ext ? '' : `<button class="market-star" aria-pressed="${!!fav}" data-market="favorite" title="${fav ? '移出我的桌面' : '收藏到我的桌面'}" aria-label="${fav ? '移出我的桌面' : '收藏到我的桌面'}">${icon('star', 17)}</button>`}
        <div class="market-cardbar"><div><b>${esc(item.name)}</b><small>${esc(item.author)} · ${ext ? esc(item.description) : highlights(item).slice(0, 3).map(esc).join(' / ') || '桌面布局'}</small></div>
        ${ext ? (applied ? action('place', '放到桌面', 'plus') : action('install', '安装', 'plus')) : action('apply', '套用', 'arrow2')}</div>
      </article>`
      })
      .join('')
  }
  function details() {
    if (!selected.profile) {
      const key = installedKey(selected)
      return `<div class="market-details"><div class="market-scene"><div class="utility-card" id="market-widget" style="--tint:${palettes[selected.accent][1]}"></div></div>
        <div class="market-copy">${chip('组件扩展 v1')}<h2>${esc(selected.name)}</h2><small>${esc(selected.author)} · ${esc(selected.id)}</small><p>${esc(selected.description)}</p>
        <p>使用内置${descriptions[selected.type]}视图。无脚本、网络、文件或会话权限。计时与勾选进度不会随包导出。</p>
        <div class="market-actions">${key ? (match(installed()[key], selected) ? action('place', '放到桌面', 'plus', 'primary') + action('remove-ext', '卸载') : '已有同 ID 的不同版本') : action('install', '安装组件', 'plus', 'primary')}${action('export', '导出', 'doc')}</div></div></div>`
    }
    const fav = localIndex(selected) >= 0
    return `<div class="market-details"><div><div class="market-scene">${miniature(selected, page)}</div>
      <div class="market-pages">${Object.entries(pages)
        .map(
          ([key, title]) =>
            `<button data-market="view-${key}" aria-pressed="${page === key}">${title}</button>`,
        )
        .join('')}</div></div>
      <div class="market-copy"><div>${info(selected)}</div><h2>${esc(selected.name)}</h2><small>${esc(selected.author)} · 布局示意</small><p>${esc(selected.description)}</p>
      <p>套用到「${profiles[slot]}」。${selected.wallpaper ? '含一张静态壁纸。' : '使用内置背景。'}${
        Object.keys(selected.extensions).length
          ? '同时安装 ' +
            Object.values(selected.extensions)
              .map((m) => esc(m.name))
              .join('、') +
            '。'
          : ''
      }保留本机日记、卡片、便签、待办、音乐和 Dock 应用。</p>
      <div class="market-actions">${action('apply', '一键套用', 'check', 'primary') + action('favorite', fav ? '移出我的桌面' : '收藏', 'star')}</div>
      <div class="market-actions">${action('export', '导出桌面包', 'doc') + action('copy', '分享码', 'copy')}</div>
      <textarea id="market-code" hidden readonly aria-label="桌面分享码"></textarea></div></div>`
  }
  function form() {
    const theme = makeTheme(prefs.current(), installed())
    if (!theme) return '<p>当前方案有缺失的扩展，请先恢复组件。</p>'
    return `<div class="market-details"><div><div class="market-scene">${miniature(theme)}</div>
   <p>分享当前「${profiles[slot]}」方案的各页布局、配色、组件形状、内容适配方式和已使用的扩展定义。不会包含本机软件绑定、会话、日记、知识卡、便签、待办、地理位置、账号、音乐或应用路径。</p>
   <p>${refs(theme.profile).length ? '包含扩展配置中的文字与城市，请在分享前确认内容。' : '可以保存到「我的桌面」，或导出后让其他人一键套用。'}</p></div>
   <div class="market-copy"><h2>分享我的桌面</h2>
     <div class="market-fields"><label>主题名称<input id="theme-name" maxlength="30" value="${profiles[slot]}工作台"></label><label>作者昵称<input id="theme-author" maxlength="22" placeholder="匿名"></label></div>
     <label>简介<textarea id="theme-description" maxlength="100" placeholder="介绍一下这套桌面的用法"></textarea></label>
     <label class="market-opt"><input type="checkbox" id="theme-wall" ${photo ? '' : 'disabled'}>${photo ? '包含自选壁纸 · 请确认有权分享' : '当前使用内置背景'}</label>
     <div class="market-actions">${action('save', '保存到我的桌面', 'star') + action('export', '导出桌面包', 'doc', 'primary') + action('copy', '分享码', 'copy')}</div>
     <textarea id="market-code" hidden readonly aria-label="桌面分享码"></textarea>
     ${network ? action('publish', '投稿到社区', 'world') : ''}<div id="market-review"></div></div></div>`
  }
  function importing() {
    return `<div class="market-import"><div class="market-drop">${icon('folder', 46)}<h2>${importLabel}</h2>
   <p>支持 ${[themes && '.xiyu.json 桌面', extensions && '.widget.json 组件'].filter(Boolean).join(' 和 ')}。导入后先预览，由你决定是否使用。</p>
   <input type="file" accept=".json,.txt" hidden id="market-file">${action('pick', '选择文件', 'plus', 'primary')}</div>
   <div class="market-copy"><label>或粘贴分享码<textarea id="market-source" maxlength="2097152" spellcheck="false" placeholder="${themes && extensions ? '桌面分享码或组件 JSON' : themes ? '粘贴桌面分享码' : '粘贴组件 JSON'}"></textarea></label>${action('decode', '读取并预览', 'arrow2')}</div></div>`
  }

  function dispose() {
    controller?.destroy()
    controller = null
  }
  function render(...args) {
    return activity.measuring
      ? activity.measure(tab === 'extensions' ? 'extensions' : 'market', renderNow, args)
      : renderNow(...args)
  }
  function renderNow() {
    dispose()
    const grid = screen === 'grid'
    const body = grid
      ? heading() + '<div class="market-grid"></div>'
      : `<div class="market-back">${action('back', '返回市场', 'back')}<span>${screen === 'details' ? (wasImported ? '导入预览' : '详情') : screen === 'create' ? '创建桌面包' : '本地导入'}</span></div>` +
        (screen === 'create' ? form() : screen === 'import' ? importing() : details())
    pane.innerHTML =
      top() +
      body +
      '<div class="market-note"><span class="market-status" role="status"></span><span>汐屿 · 桌面与组件</span></div>'
    if (grid) {
      $('.market-search input').value = query
      list()
    } else if ($('#market-widget')) {
      controller = createExtensionView({
        node: $('#market-widget'),
        manifest: selected,
        icon,
        notify: msg,
      })
      controller.setActive(true)
    }
    msg(
      market.locked
        ? '主题库读取失败，已保护原文件。'
        : screen === 'grid' && tab === 'community'
          ? '仅在点击刷新时连接社区。'
          : '',
      market.locked,
    )
  }
  function currentMeta() {
    return {
      name: $('#theme-name').value.trim(),
      author: $('#theme-author').value.trim() || '匿名',
      description: $('#theme-description').value.trim(),
    }
  }
  async function draft() {
    const meta = currentMeta()
    if (!meta.name) throw new Error('请填写主题名称。')
    const include = $('#theme-wall').checked
    if (include && !sharePhoto) sharePhoto = await portablePhoto(photo)
    const theme = makeTheme(prefs.current(), installed(), meta, include ? sharePhoto : null)
    if (!theme) throw new Error('请检查名称、简介与扩展内容，不能包含尖括号。')
    return theme
  }
  function preview(value, imported = false) {
    selected = value
    page = 'home'
    screen = 'details'
    wasImported = imported
    render()
  }
  async function read(text) {
    const value = decodePackage(text)
    if (!value) throw new Error('这份文件无效。请核对格式、版本和完整性。')
    if (value.profile && !themes) throw Error('这是桌面主题，请先在组件市场安装「主题市场」。')
    if (!value.profile && !extensions) throw Error('这是独立扩展，请先在组件市场安装「组件扩展」。')
    if (value.wallpaper) await wallpaper.decode(value.wallpaper)
    if (valid()) preview(value, true)
  }
  async function favorite(theme, addOnly = false) {
    const next = saved().slice(),
      index = localIndex(theme)
    if (index === -1) next.unshift(theme)
    else if (!addOnly) next.splice(index, 1)
    await market.save({ themes: next })
    if (!valid()) return
    if (addOnly) {
      screen = 'grid'
      tab = 'local'
      query = ''
    }
    const scroll = $('.market-grid')?.scrollTop
    render()
    if (scroll && $('.market-grid')) $('.market-grid').scrollTop = scroll
    msg(
      index === -1 || addOnly
        ? '已保存到「我的桌面」。'
        : '已移出「我的桌面」，正在使用的布局保持不变。',
    )
  }
  async function changeTheme(theme, undo = false, fromBar = false) {
    if (!themes) return
    if (!undo && !extensions && Object.keys(theme.extensions).length)
      throw Error('此主题包含第三方组件，请先在组件市场安装「组件扩展」。')
    if (!undo && theme.wallpaper && !hasPack('wallpaper'))
      throw Error('此主题包含自选壁纸，请先在组件市场安装「壁纸与海境」。')
    const proceed = () =>
      fromBar
        ? slot === prefs.state.active && !document.querySelector('#pop').children.length
        : valid()
    const before = hasPack('wallpaper') ? await wallpaper.current(slot) : null
    const backup = rollback.get(slot)
    if (undo && !backup) return
    const target = undo ? backup : resolveTheme(theme, installed())
    const wall = undo
      ? target.photo
      : theme.wallpaper
        ? await wallpaper.decode(theme.wallpaper)
        : null
    if (!proceed()) return
    if (!undo && !match(target.registry, installed()))
      await market.save({ extensions: target.registry })
    if (!proceed()) return
    const previous = { profile: prefs.current(), photo: before }
    if (!prefs.edit(target.profile)) throw new Error('方案空间不足，请精简常用指令后重试。')
    if (undo) rollback.delete(slot)
    else rollback.set(slot, previous)
    if (hasPack('wallpaper') && before !== wall) wallpaper.set(slot, wall)
    apply()
    dismiss()
    document.getElementById('theme-undo')?.remove()
    if (undo) {
      notify('已还原本次套用前的桌面。')
      return
    }
    const button = document.createElement('button')
    button.id = 'theme-undo'
    button.type = 'button'
    button.textContent = '已套用「' + theme.name + '」  ·  撤销'
    button.onclick = () => {
      if (slot === prefs.state.active && !document.querySelector('#pop').children.length)
        void changeTheme(null, true, true).catch((e) => notify(e.message))
    }
    document.querySelector('#desktop').append(button)
    setTimeout(() => button.remove(), 8500)
  }
  async function downloadOrCopy(value, copy) {
    if (!valid()) return
    const data = encodeMarket(value)
    if (copy) {
      const text = codePrefix + data
      try {
        await navigator.clipboard.writeText(text)
        msg('分享码已复制，可在另一台设备的主题市场中导入。')
      } catch {
        const field = $('#market-code')
        field.value = text
        field.hidden = false
        field.select()
        msg('分享码已选中，请按 Ctrl + C 复制。')
      }
    } else {
      const ok = await marketStorage.download(data, value.profile ? 'theme' : 'widget')
      msg(ok ? '已导出，可从其他设备的主题市场导入。' : '已取消导出。')
    }
  }
  async function handle(key, button) {
    if (key.startsWith('tab-')) {
      if (!enabledTab(key.slice(4))) return
      tab = key.slice(4)
      query = ''
      screen = 'grid'
      render()
      return
    }
    if (key.startsWith('view-')) {
      page = key.slice(5)
      render()
      return
    }
    const index = button.closest('[data-index]')?.dataset.index
    const item = index === undefined ? selected : items[Number(index)]
    if (key === 'preview') return preview(item)
    if (key === 'back') {
      screen = 'grid'
      render()
      return
    }
    if (key === 'import') {
      screen = 'import'
      render()
      return
    }
    if (key === 'pick') return $('#market-file').click()
    if (key === 'decode') return read($('#market-source').value)
    if (key === 'create') {
      if (!themes) return
      photo = hasPack('wallpaper') ? await wallpaper.current(slot) : null
      sharePhoto = null
      if (valid()) {
        screen = 'create'
        render()
      }
      return
    }
    if (key === 'save') return favorite(await draft(), true)
    if (key === 'favorite') return favorite(item)
    if (key === 'copy' || key === 'export')
      return downloadOrCopy(screen === 'create' ? await draft() : item, key === 'copy')
    if (key === 'apply' || key === 'undo') return changeTheme(item, key === 'undo')
    if (key === 'install') {
      if (!extensions) return
      const manifest = validateExtension(item)
      if (!manifest) throw new Error('组件校验失败。')
      const target = installSlot(installed(), manifest)
      await market.save({ extensions: { ...installed(), [target]: manifest } })
      if (valid()) {
        render()
        msg('已安装。点击「放到桌面」后可以调整位置并保存。')
      }
      return
    }
    if (key === 'place') {
      const id = installedKey(item)
      if (!id || !match(installed()[id], item)) return
      dismiss()
      openLibrary()
      const add = document.querySelector('#widget-library [data-toggle="' + id + '"]')
      if (add?.getAttribute('aria-pressed') === 'false') add.click()
      if (add) add.scrollIntoView({ block: 'nearest' })
      return
    }
    if (key === 'remove-ext') {
      const target = installedKey(item)
      if ((prefs.allProfiles?.() || prefs.state.profiles).some((p) => refs(p).includes(target)))
        throw new Error('仍有桌面使用此组件。请先在相应方案和页面中移除。')
      if ([...rollback.values()].some((t) => refs(t.profile).includes(target)))
        throw new Error('撤销记录正在使用此组件，请在重启后卸载。')
      const next = { ...installed() }
      delete next[target]
      await market.save({ extensions: next })
      if (valid()) {
        screen = 'grid'
        tab = 'extensions'
        apply()
        render()
        msg('组件已卸载。')
      }
      return
    }
    if (key === 'refresh') {
      msg('正在加载社区主题…')
      const result = await community('list')
      if (!Array.isArray(result.themes) || result.themes.length > 100)
        throw new Error('社区列表格式错误。')
      online = result.themes.map(validateTheme).filter((t) => t && t.wallpaper === null)
      if (valid()) {
        render()
        msg('已获取 ' + online.length + ' 套社区桌面。')
      }
      return
    }
    if (key === 'publish') {
      const submission = await draft()
      if (submission.wallpaper) throw new Error('社区不接收自选图片，请取消包含壁纸。')
      const review = $('#market-review')
      review.innerHTML = `<p>投稿会将名称、作者、简介、布局和扩展配置发往已配置的社区。审核后将公开展示，请确认你有权分享全部内容。</p>${action('confirm', '确认投稿', 'send', 'primary')}`
      review.dataset.submission = JSON.stringify(submission)
      return
    }
    if (key === 'confirm') {
      const next = await draft()
      if (JSON.stringify(next) !== $('#market-review').dataset.submission)
        throw new Error('内容有变化，请重新检查。')
      button.disabled = true
      const reply = await community('submit', next)
      if (!reply.submitted) throw new Error('社区未确认收到投稿。')
      if (valid()) {
        $('#market-review').textContent = '已投稿，等待管理员审核。'
        msg('投稿成功。')
      }
    }
  }
  async function run(work) {
    if (busy) return
    busy = true
    pane.setAttribute('aria-busy', 'true')
    try {
      await work()
    } catch (e) {
      if (valid())
        msg(e?.name === 'Error' ? e.message : '操作失败，请检查文件、网络或保存权限。', true)
    } finally {
      busy = false
      pane.removeAttribute('aria-busy')
    }
  }
  pane.addEventListener('click', (e) => {
    e.stopPropagation()
    const btn = e.target.closest('[data-market]')
    if (btn && !btn.disabled) void run(() => handle(btn.dataset.market, btn))
  })
  pane.addEventListener('input', (e) => {
    if (e.target.type === 'search') {
      query = e.target.value
      list()
    }
    if (screen === 'create') {
      $('#market-review').replaceChildren()
      $('#market-code').hidden = true
      if (e.target.id === 'theme-wall') {
        void run(async () => {
          const theme = await draft()
          if (valid() && screen === 'create') $('.market-scene').innerHTML = miniature(theme)
        })
      }
    }
  })
  pane.addEventListener('change', (e) => {
    if (e.target.id !== 'market-file') return
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    void run(async () => {
      if (file.size > limit) throw new Error('桌面包超过 2 MiB。')
      await read(await file.text())
    })
  })
  const observer = new MutationObserver(() => {
    if (!pane.isConnected) {
      dispose()
      observer.disconnect()
    }
  })
  observer.observe(document.getElementById('pop'), { childList: true })
  render()
}
