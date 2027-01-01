import { ids, installed, initial } from './packs.js'

// Descriptions and entry points are always bundled. No executable manifests.
const groups = ['全部', '已安装', '项目与学习', '日常记录', '桌面工具', '外观与扩展']
const entries = [
  ['sessions', 'DSH 会话', 'chat', 2, '同步本机项目，继续追问、处理审批或停止运行。', '主动连接'],
  [
    'archive',
    '会话归档',
    'importLog',
    2,
    '离线阅读 DSH 导出的会话，查看流程图和消息详情。',
    '无需连接 DSH',
  ],
  [
    'explain',
    '划词讲解',
    'spark',
    2,
    '选中或粘贴内容，用独立模型讲解、举例和出题。',
    'KMP · 独立模型',
  ],
  [
    'translation',
    '实时翻译',
    'cc',
    2,
    '在项目详情中按需翻译回复，随时对照原文。',
    'KMP · 独立模型',
  ],
  [
    'kmp',
    '知识卡盒',
    'doc',
    2,
    '创建、导入和检索知识卡，用自己的卡片进行间隔复习。',
    'KMP · 本机保存',
  ],
  [
    'focus',
    '专注计时',
    'clock',
    2,
    '设置工作与休息时长，跟踪本轮进度并接收到时提醒。',
    '侧栏计时器',
  ],
  ['notes', '便签', 'pen', 3, '随手写下想法，自动保存，跨页搜索。', '本机保存'],
  ['tasks', '待办事项', 'list', 3, '记录任务、设置日期和优先级，跟进完成情况。', '本机保存'],
  [
    'calendar',
    '日历',
    'calendar',
    3,
    '浏览月历、查看日期、返回今天。装有待办时可显示任务标记。',
    '月视图',
  ],
  [
    'countdown',
    '倒数日',
    'bell',
    3,
    '为纪念日或截止日期设定目标，查看剩余时间和进度。',
    '最多 8 个目标',
  ],
  ['moyi', '墨忆日记', 'paper', 3, '记录日记和心情，通过月历与回顾重温自己的记录。', '可同步墨忆'],
  ['apps', '应用库', 'home', 4, '搜索、分类和启动 Windows 应用，管理自定义分类。', '本机应用'],
  [
    'dock',
    'Dock 快捷栏',
    'layout',
    4,
    '固定常用应用，拖动排序，设置图标大小和悬停放大。',
    '底部快捷启动',
  ],
  [
    'organizer',
    '整理桌面',
    'folder',
    4,
    '预览文件分类，确认移动，必要时撤销上次整理。',
    'Windows 文件',
  ],
  [
    'software',
    '软件接入',
    'term',
    4,
    '按需绑定和管理单个软件组件，如网易云音乐、QQ 音乐或百度网盘。',
    '本机授权',
  ],
  ['music', '本地音乐', 'music', 4, '播放本地音乐，记住曲目列表、播放位置和音量。', '本机音频文件'],
  ['weather', '天气', 'world', 4, '搜索城市，查看天气预报和上次更新记录。', '选定城市后联网'],
  ['resources', '系统资源', 'activity', 4, '查看 CPU、内存和系统盘用量与实时曲线。', '显示时采样'],
  [
    'crossScreen',
    '跨屏工作台',
    'exchange',
    4,
    '多屏独立布局、移动与复制、方案联动、共享卡片和备份。',
    '共用一个开关',
  ],
  [
    'wallpaper',
    '壁纸与海境',
    'orbit',
    5,
    '切换动态海境、静态壁纸或本地图片，调整省电模式。',
    '按方案保存',
  ],
  [
    'designer',
    '专业布局设计',
    'sliders',
    5,
    '多选与组合、图层、吸附、旋转、材质和显示条件。',
    '编辑单个布局',
  ],
  [
    'scenes',
    '动态布局',
    'history',
    5,
    '按时间、项目状态或屏幕比例自动切换桌面方案。',
    '自动切换方案',
  ],
  ['studio', '智能联动', 'bolt', 5, '用自然语言配置桌面，设置触发条件与自动操作。', '本机规则'],
  ['market', '主题市场', 'layout', 5, '浏览和套用主题，设计、分享或导入整套桌面。', '文件或分享码'],
  [
    'extensions',
    '组件扩展',
    'model',
    5,
    '导入、预览和管理第三方组件，使用内置视图显示数据。',
    '本地扩展文件',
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
  open,
  mayReload,
  settle,
}) {
  if (document.querySelector('#pack-center')) return
  const dialog = document.createElement('dialog')
  dialog.id = 'pack-center'
  dialog.setAttribute('aria-labelledby', 'packs-heading')
  dialog.innerHTML = `<header><div class="pack-logo">${icon('layout', 24)}</div><div><h2 id="packs-heading">组件中心</h2><p>每个组件都能单独安装、使用和卸载</p></div>
   <label>${icon('search', 18)}<input type="search" aria-label="搜索组件或功能" placeholder="搜索组件或功能" maxlength="60"></label>
   <button data-close aria-label="关闭组件中心">${icon('x', 21)}</button></header>
 <div class="pack-shelf">
 <aside><nav>${groups.map((g, i) => '<button data-group="' + i + '">' + g + '<small></small></button>').join('')}</nav>
 <section><h3>安装偏好</h3><button data-preset="empty">仅基础工作台</button><button data-preset="initial">恢复默认</button></section>
 <p>卸载后保留资料、位置和样式。跨屏工作台由所有屏幕共同管理。</p></aside>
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
          : '组件随应用提供，无需下载。可从组件库把卡片放到桌面。')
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
          const launch = !ext && on && installed(id) && !diff().length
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
          return `<article style="--pack-tint:${colors[entries.indexOf(row) % colors.length]}" data-pack="${id}" data-selected="${on}" data-change="${changed}">
 <div><i>${icon(glyph, 21)}</i><h3>${name}</h3><small>${label}</small></div>
 <p>${desc}</p><div><span>${tip}</span>${launch ? `<button data-open="${id}" aria-label="打开${name}" ${busy ? 'disabled' : ''}>打开</button>` : ''}<button data-toggle="${id}" aria-label="${text}${name}" ${busy || (!ext && packages.locked) ? 'disabled' : ''}>${text}</button></div></article>`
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
    const { group, toggle, preset, open: id } = b.dataset
    error = ''
    if (b.hasAttribute('data-close')) return dialog.close()
    if (id && installed(id) && !diff().length) {
      dialog.close()
      return open(id)
    }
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
      chosen = new Set(preset === 'empty' ? [] : initial)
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
