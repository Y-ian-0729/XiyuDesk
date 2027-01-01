import { ids, installed, initial } from './packs.js'

// Descriptions and entry points are always bundled. No executable manifests.
const groups = ['全部', '已安装', '工作学习', '桌面工具', '外观与扩展']
const entries = [
  [
    'sessions',
    'DSH 会话',
    'chat',
    2,
    '导入归档、同步已有项目，追问、审批和停止任务。',
    '需主动连接 · 本机 DSH',
  ],
  [
    'agenda',
    '日程与记录',
    'calendar',
    2,
    '日历、待办、便签和倒数日，可把便签转成任务。',
    '4 张卡片 · 本地保存',
  ],
  ['focus', '专注计时', 'clock', 2, '专注与休息计时、时长设置和进度提醒。', '侧栏计时器'],
  [
    'moyi',
    '墨忆日记',
    'pen',
    2,
    '速记、心情月历和往年回顾。与墨忆联动需日程组件。',
    '3 张卡片 · 本地日记',
  ],
  [
    'kmp',
    'KMP 学习',
    'doc',
    2,
    '哪里不会点哪里、知识卡、自测、划词讲解与实时翻译。',
    '独立模型 · 需配置',
  ],
  [
    'desktop',
    '应用与桌面',
    'home',
    3,
    '应用库、Dock 固定与排序、桌面文件分类和撤销。',
    'Windows 应用与文件',
  ],
  ['music', '本地音乐', 'music', 3, '播放本地音乐，记住曲目列表、播放位置和音量。', '本机音频文件'],
  ['weather', '天气', 'world', 3, '城市搜索、天气预报和上次更新记录。', '选定城市后联网'],
  ['resources', '系统资源', 'activity', 3, 'CPU、内存和系统盘用量与实时曲线。', '显示时采样'],
  [
    'crossScreen',
    '跨屏工作台',
    'exchange',
    3,
    '多屏独立布局、移动与复制、方案联动、共享卡片和备份。',
    '所有屏幕共用一个开关',
  ],
  ['wallpaper', '壁纸与海境', 'orbit', 4, '动态海境、静态壁纸、本地图片和省电模式。', '按方案保存'],
  [
    'designer',
    '专业布局设计',
    'sliders',
    4,
    '组合、图层、锁定、吸附、旋转、材质、显示条件与自动布局切换。',
    '保留已保存的外观',
  ],
  [
    'studio',
    '智能联动与软件',
    'spark',
    4,
    '自然语言配置、联动规则、网易云音乐、QQ 音乐和百度网盘等软件卡片。',
    '软件绑定 · 需授权',
  ],
  [
    'market',
    '主题与扩展',
    'layout',
    4,
    '主题市场、整套桌面分享和第三方组件扩展。',
    '本地安装 · 可选社区',
  ],
]
const colors = [
  '#68e1ca',
  '#84baff',
  '#f2c476',
  '#e8a7bb',
  '#b19aff',
  '#79bbfb',
  '#f09fbf',
  '#84d9ef',
  '#96afff',
  '#75dfd6',
  '#88c8ff',
  '#bba8ff',
  '#f3c082',
  '#94d6bb',
]
export async function manage({
  packages,
  icon,
  target,
  notify,
  cross,
  openComponents,
  mayReload,
  settle,
}) {
  if (document.querySelector('#pack-center')) return
  const dialog = document.createElement('dialog')
  dialog.id = 'pack-center'
  dialog.setAttribute('aria-labelledby', 'packs-heading')
  dialog.innerHTML = `<header><div class="pack-logo">${icon('layout', 24)}</div><div><h2 id="packs-heading">组件中心</h2><p>按使用场景安装，卸载保留资料和布局</p></div>
   <label>${icon('search', 18)}<input type="search" aria-label="搜索组件或功能" placeholder="搜索组件或功能" maxlength="60"></label>
   <button data-close aria-label="关闭组件中心">${icon('x', 21)}</button></header>
 <div class="pack-shelf">
 <aside><nav>${groups.map((g, i) => '<button data-group="' + i + '">' + g + '<small></small></button>').join('')}</nav>
 <section><h3>快速选择</h3><button data-preset="empty">仅基础工作台</button><button data-preset="initial">默认配置</button><button data-preset="all">全部常规组件</button></section>
 <p>基础工作台始终保留项目概览、流程与详情、基础布局和偏好设置。跨屏单独确认。</p></aside>
 <div class="pack-area"><div class="pack-summary"><b></b><span></span></div><div class="pack-grid"></div></div>
 </div>
 <footer><div><strong role="status"></strong><p></p></div><button data-reset>撤销选择</button><button data-later>下次启动生效</button><button data-apply>应用并重载</button></footer>`
  document.body.append(dialog)
  const $ = (s) => dialog.querySelector(s)
  const search = $('input'),
    grid = $('.pack-grid')
  let filter = 0,
    busy = false,
    original = [],
    chosen = new Set(),
    error = ''
  const order = () => ids.filter((id) => chosen.has(id))
  const has = (id) => (id === 'crossScreen' ? cross() : chosen.has(id))
  const diff = () => ids.filter((id) => has(id) !== original.includes(id))
  const pending = () => ids.filter((id) => has(id) !== installed(id))
  const shown = (row, i) => !i || (i === 1 && has(row[0])) || row[3] === i
  const status = () => {
    const edits = diff(),
      changes = pending(),
      block = mayReload()
    $('footer strong').textContent =
      error ||
      (packages.locked
        ? '安装清单只读'
        : edits.length
          ? '已选择 ' + edits.length + ' 项更改'
          : changes.length
            ? '有 ' + changes.length + ' 项将在重载后生效'
            : '当前配置已保存')
    $('footer p').textContent = packages.locked
      ? '请检查清单版本或读写权限。'
      : block ||
        (changes.length
          ? '重载会中断本窗口的播放，请先保存编辑。其他窗口重载后生效。'
          : '组件随应用提供，无需下载。移除桌面卡片不会卸载组件。')
    $('[data-reset]').hidden = !edits.length
    $('[data-later]').disabled = busy || packages.locked || !edits.length
    $('[data-apply]').disabled =
      busy || packages.locked || !!block || (!changes.length && !edits.length)
    $('[data-apply]').textContent = changes.length
      ? '应用并重载'
      : edits.length
        ? '保存更改'
        : '应用并重载'
    $('[data-close]').disabled = busy
  }
  function render() {
    const cleaned = search.value.trim().toLowerCase()
    const visible = entries.filter(
      (row) =>
        shown(row, filter) &&
        [row[0], row[1], row[4], row[5]].join(' ').toLowerCase().includes(cleaned),
    )
    for (const el of dialog.querySelectorAll('[data-group]')) {
      const i = +el.dataset.group
      el.setAttribute('aria-pressed', String(i === filter))
      el.querySelector('small').textContent = entries.filter((row) => shown(row, i)).length
    }
    $('.pack-summary b').textContent = cleaned ? '搜索结果' : groups[filter] + '组件'
    $('.pack-summary span').textContent =
      '已选 ' + (chosen.size + Number(cross())) + ' / ' + entries.length
    grid.innerHTML =
      visible
        .map((row) => {
          const [id, name, glyph, , desc, tip] = row
          const ext = id === 'crossScreen',
            on = has(id),
            changed = !ext && diff().includes(id)
          const text = ext ? '管理' : changed ? '撤销' : on ? '卸载' : '安装'
          const label = changed
            ? on
              ? '待安装'
              : '待卸载'
            : !ext && on !== installed(id)
              ? '重载后生效'
              : on
                ? '已安装'
                : ''
          return `<article style="--pack-tint:${colors[entries.indexOf(row)]}" data-pack="${id}" data-selected="${on}" data-change="${changed}">
 <div><i>${icon(glyph, 21)}</i><h3>${name}</h3><small>${label}</small></div>
 <p>${desc}</p><div><span>${tip}</span><button data-toggle="${id}" aria-label="${text}${name}" ${busy || (!ext && packages.locked) ? 'disabled' : ''}>${text}</button></div></article>`
        })
        .join('') || '<p class="pack-empty">未找到匹配组件。试试其他关键词或切换到「全部」。</p>'
    status()
  }
  await packages.refresh()
  original = packages.selected
  chosen = new Set(original)
  if (ids.includes(target)) search.value = entries.find((x) => x[0] === target)[1]
  if (document.querySelector('dialog[open]')) {
    dialog.remove()
    return
  }
  render()
  dialog.onclose = () => dialog.remove()
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault()
  }
  dialog.onkeydown = (e) => e.stopPropagation()
  search.oninput = () => {
    render()
    $('.pack-area').scrollTop = 0
  }
  dialog.onclick = async (e) => {
    const b = e.target.closest('button')
    if (!b || b.disabled || busy) return
    const { group, toggle, preset } = b.dataset
    error = ''
    if (b.hasAttribute('data-close')) return dialog.close()
    if (toggle === 'crossScreen') {
      if (diff().length) {
        error = '请先保存或撤销当前选择，再管理跨屏工作台。'
        return status()
      }
      dialog.close()
      return openComponents()
    }
    if (group !== undefined) {
      filter = Number(group)
      search.value = ''
      $('.pack-area').scrollTop = 0
    } else if (preset) {
      chosen = new Set(preset === 'empty' ? [] : preset === 'initial' ? initial : ids)
      filter = 0
      search.value = ''
    } else if (toggle) {
      if (chosen.has(toggle)) chosen.delete(toggle)
      else chosen.add(toggle)
    } else if (b.hasAttribute('data-reset')) chosen = new Set(original)
    else if (b.hasAttribute('data-apply') || b.hasAttribute('data-later')) {
      const reload = b.hasAttribute('data-apply') && pending().length
      busy = true
      render()
      try {
        if (reload && (!(await settle()) || mayReload()))
          throw Error('当前工作尚未保存，已取消重载。')
        await packages.save(order(), original)
        original = packages.selected
        if (reload && !mayReload()) {
          location.reload()
          return
        }
        dialog.close()
        notify(packages.pending ? '已保存，下次启动或重新加载后生效。' : '组件清单已保存。')
        return
      } catch (e) {
        error = e.message.includes('其他窗口')
          ? '清单已由其他窗口更新，请重新打开核对。'
          : e.message.includes('重载')
            ? e.message
            : '保存失败，已保留原清单。请重试。'
      } finally {
        busy = false
      }
    }
    render()
    if (toggle) $('[data-toggle="' + toggle + '"]')?.focus({ preventScroll: true })
  }
  dialog.showModal()
  search.focus()
}
