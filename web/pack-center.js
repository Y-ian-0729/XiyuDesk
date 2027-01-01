import { installed } from './packs.js'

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
  ['resources', '系统资源', 'activity', 4, '查看应用与组件占用排行，追踪 CPU、内存、磁盘、网络和 GPU。', '显示时采样'],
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

const sizeOf = (bytes) =>
  bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MiB' : (bytes / 1024).toFixed(1) + ' KiB'
export async function manage({ packages, icon, target, open, openComponents, cross }) {
  if (document.querySelector('dialog[open],#pack-center')) return
  const dialog = document.createElement('dialog')
  dialog.id = 'pack-center'
  dialog.setAttribute('aria-labelledby', 'packs-heading')
  const filters = [...groups, '可更新']
  if (packages.previous?.length) filters.push('旧版已选')
  dialog.innerHTML = `<header><div class="pack-logo">${icon('layout', 24)}</div><div><h2 id="packs-heading">组件市场</h2><p>单独安装、更新和卸载，立即生效</p></div>
 <label>${icon('search', 18)}<input type="search" aria-label="搜索组件或功能" placeholder="搜索组件或功能" maxlength="60"></label>
 <button data-close aria-label="关闭组件市场">${icon('x', 21)}</button></header>
 <div class="pack-shelf"><aside><nav>${filters.map((g, i) => '<button data-group="' + i + '">' + g + '<small></small></button>').join('')}</nav>
 <section><h3>本机存储</h3><p data-usage></p></section><p>卸载会移除组件文件。已保存的内容和布局会保留。</p></aside>
 <div class="pack-area"><div class="pack-summary"><b></b><span></span></div><div class="pack-grid"></div></div></div>
 <footer><div><strong role="status"></strong><p></p></div><button data-refresh>${icon('reset', 15)} 检查更新</button></footer>`
  document.body.append(dialog)
  const $ = (s) => dialog.querySelector(s)
  const search = $('input'),
    grid = $('.pack-grid')
  let filter = 0,
    busy = false,
    message = '',
    failed = false,
    confirming = ''
  const get = (id) => packages.status.installed[id]
  const next = (id) => packages.status.available[id]
  const update = (id) =>
    !!(
      get(id) &&
      next(id) &&
      next(id).version.localeCompare(get(id).version, 'en', { numeric: true }) > 0
    )
  const shown = ([id, , , group], i) =>
    i === 0 ||
    (i === 1 && get(id)) ||
    group === i ||
    (i === 6 && update(id)) ||
    (i === 7 && packages.previous?.includes(id))
  function render() {
    const query = search.value.trim().toLowerCase()
    const visible = entries.filter(
      (row) =>
        shown(row, filter) &&
        [row[0], row[1], row[4], row[5]].join(' ').toLowerCase().includes(query),
    )
    const on = Object.values(packages.status.installed)
    const upgrades = entries.filter(([id]) => update(id)).length
    for (const button of dialog.querySelectorAll('[data-group]')) {
      const i = +button.dataset.group
      button.setAttribute('aria-pressed', String(filter === i))
      button.querySelector('small').textContent = entries.filter((row) => shown(row, i)).length
    }
    $('.pack-summary b').textContent = query ? '搜索结果' : filters[filter]
    $('.pack-summary span').textContent =
      '已安装 ' + on.length + ' / ' + entries.length + '　·　' + upgrades + ' 项更新'
    $('[data-usage]').textContent = packages.local
      ? '本地预览模式'
      : sizeOf(on.reduce((n, item) => n + item.size, 0)) + ' · 组件文件'
    const button = (attr, id, label, name, cls = '') =>
      `<button data-${attr}="${id}" class="${cls}" aria-label="${label}${name}" ${busy ? 'disabled' : ''}>${label}</button>`
    grid.innerHTML =
      visible
        .map((row) => {
          const [id, name, glyph, , description, tip] = row
          const item = get(id),
            available = next(id),
            upgrade = update(id),
            confirm = confirming === id
          const version = packages.local
            ? '本机'
            : item
              ? 'v' + item.version + (upgrade ? ' → ' + available.version : '')
              : available
                ? 'v' + available.version + ' · ' + sizeOf(available.size)
                : '暂无版本'
          let controls = ''
          if (confirm)
            controls =
              button('cancel', id, '取消', name) + button('toggle', id, '确认卸载', name, 'danger')
          else if (item) {
            const canOpen = id === 'crossScreen' || installed(id)
            if (canOpen)
              controls += button(
                packages.local && id === 'crossScreen' ? 'toggle' : 'open',
                id,
                id === 'crossScreen' ? '管理' : '打开',
                name,
              )
            if (upgrade) controls += button('upgrade', id, '更新', name, 'accent')
            if (!packages.local || id !== 'crossScreen')
              controls += button('toggle', id, '卸载', name)
          } else if (available)
            controls = button('toggle', id, packages.local ? '启用' : '下载安装', name, 'accent')
          const label = confirm
            ? '保留个人数据'
            : upgrade
              ? '有更新'
              : item
                ? id === 'crossScreen' && cross()
                  ? '运行中'
                  : '已安装'
                : ''
          return `<article data-pack="${id}" data-selected="${!!item}" data-change="${confirm || upgrade}" style="--pack-tint:${colors[entries.indexOf(row) % colors.length]}">
    <div><i>${icon(glyph, 21)}</i><h3>${name}</h3><small>${label}</small></div><p>${description}</p>
    <div class="component-version">${version} · ${tip}</div><div class="component-actions">${controls}</div></article>`
        })
        .join('') ||
      '<p class="pack-empty">' +
        (filter === 6 && !query
          ? '当前没有可用更新。'
          : filter === 1 && !query
            ? '尚未安装组件。可在「全部」中选择需要的工具。'
            : '未找到匹配的组件。') +
        '</p>'
    $('footer strong').textContent =
      message ||
      (packages.pending ? '其他窗口已更改组件，结束编辑后自动同步。' : packages.error || '组件市场')
    $('footer strong').classList.toggle('failed', failed || !!packages.error)
    $('footer p').textContent = packages.local
      ? '当前为静态兼容模式。'
      : filter === 7
        ? '按旧版清单展示，选择需要恢复的组件即可。'
        : '安装前自动验证发布签名与文件完整性。'
    $('[data-refresh]').disabled = busy
    $('[data-close]').disabled = busy
  }
  async function run(id, action) {
    busy = true
    failed = false
    confirming = ''
    const name = entries.find((row) => row[0] === id)?.[1] || ''
    message =
      action === 'refresh'
        ? '正在检查市场…'
        : action === 'remove'
          ? '正在卸载' + name + '…'
          : '正在下载并校验' + name + '…'
    render()
    try {
      if (action === 'refresh') {
        await packages.refresh()
        message = packages.error || '已检查更新'
      } else {
        await packages.change(action, id)
        message =
          name + { install: '已安装', update: '已更新', remove: '已卸载，内容和布局已保留' }[action]
      }
    } catch (error) {
      failed = true
      message = error.message || '操作失败，请重试。'
    } finally {
      busy = false
      render()
    }
  }
  dialog.onclick = (event) => {
    const b = event.target.closest('button')
    if (!b || b.disabled || busy) return
    const { group, toggle, open: id, upgrade } = b.dataset
    if (b.hasAttribute('data-close')) return dialog.close()
    if (b.hasAttribute('data-refresh')) return run(null, 'refresh')
    if (group !== undefined) {
      filter = Number(group)
      search.value = ''
      confirming = ''
      message = ''
      failed = false
      $('.pack-area').scrollTop = 0
    } else if (packages.local && toggle === 'crossScreen') {
      dialog.close()
      return openComponents()
    } else if (id) {
      dialog.close()
      return id === 'crossScreen' ? openComponents() : open(id)
    } else if (upgrade) return run(upgrade, 'update')
    else if (toggle) {
      if (!get(toggle)) return run(toggle, 'install')
      if (confirming === toggle) return run(toggle, 'remove')
      confirming = toggle
    } else confirming = ''
    render()
  }
  dialog.onkeydown = (e) => e.stopPropagation()
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault()
  }
  const sync = () => {
    if (!busy) {
      confirming = ''
      message = ''
      render()
    }
  }
  window.addEventListener('xiyu:components-changed', sync)
  dialog.onclose = () => {
    window.removeEventListener('xiyu:components-changed', sync)
    dialog.remove()
  }
  search.value = entries.find((row) => row[0] === target)?.[1] || ''
  search.oninput = () => {
    confirming = ''
    render()
    $('.pack-area').scrollTop = 0
  }
  dialog.showModal()
  search.focus()
  await run(null, 'refresh')
}
