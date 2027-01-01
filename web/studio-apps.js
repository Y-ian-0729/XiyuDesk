import { request } from './desktop.js'
import { installed } from './packs.js'
import { native } from './software.js'
import { templates, appSlots, types, validBinding } from './studio-state.js'

export function appEditor({
  store,
  desktop,
  icon,
  esc,
  body,
  show,
  run,
  message,
  pin,
  getCanvas,
  prefs,
}) {
  const $ = (s) => body.querySelector(s)
  const next = () => appSlots.find((id) => !store.state.bindings[id])
  const glyph = { player: 'music', downloads: 'folder', port: 'pulse', launcher: 'home' }
  const entries = () => ({ ...templates, ...store.state.bindings })
  const mark = (id, b) =>
    '<i class="st-mark ' + (templates[id] ? id : '') + '">' + icon(glyph[b.kind], 22) + '</i>'
  function cards() {
    body.innerHTML =
      '<div class="st-heading"><div><h2>把常用软件放到桌面</h2><p>按功能接入，也可以给自己的应用添加状态和操作按钮。</p></div><button class="hot" data-new ' +
      (!next() ? 'disabled' : '') +
      '>' +
      icon('plus', 16) +
      ' 自建组件</button></div>' +
      '<div class="st-grid">' +
      Object.entries(entries())
        .map(([id, b]) => {
          const saved = !!store.state.bindings[id]
          const tip =
            b.kind === 'player'
              ? '使用 Windows 媒体控制查看当前歌曲、播放、暂停和切歌。'
              : b.kind === 'downloads'
                ? '观察指定目录的文件和大小变化。不会访问网盘账号。'
                : b.kind === 'launcher'
                  ? '点击即可从工作台启动已绑定的应用。'
                  : '通过本机 JSON 文件读取状态、进度和操作。'
          return (
            '<article data-software="' +
            id +
            '"><header>' +
            mark(id, b) +
            '<div><b>' +
            esc(b.name) +
            '</b><small>' +
            types[b.kind] +
            ' · ' +
            (saved ? '已创建' : '预设') +
            '</small></div></header><p>' +
            tip +
            '</p><footer><button data-edit>' +
            (saved ? '配置' : '设置来源') +
            '</button><button class="tint" data-pin>' +
            icon('plus', 15) +
            ' 放到本页</button></footer></article>'
          )
        })
        .join('') +
      '</div><p class="st-help">' +
      (native
        ? '只在本机保存来源。媒体控制取决于播放器支持，下载目录仅在组件可见时采样。'
        : '浏览器可试用布局。连接本机应用、播放器和下载目录需要 Windows 客户端。') +
      '</p>'
    $('[data-new]').onclick = () => edit(next())
    for (const card of body.querySelectorAll('[data-software]')) {
      const id = card.dataset.software
      card.querySelector('[data-edit]').onclick = () => edit(id)
      card.querySelector('[data-pin]').onclick = () => run(() => pin([{ id }]))
    }
  }
  function edit(id) {
    if (!id) return
    const saved = store.state.bindings[id]
    const base = saved || templates[id] || { name: '', kind: 'launcher' }
    const kinds = Object.entries(types)
    const option = (key, label) => '<option value="' + esc(key) + '">' + esc(label) + '</option>'
    body.innerHTML =
      '<button data-back>' +
      icon('back', 15) +
      ' 所有软件组件</button><div class="st-heading"><h2>' +
      (saved ? '配置组件' : '创建软件组件') +
      '</h2></div>' +
      '<form class="st-form"><div class="st-pair"><label>名称<input name="name" autocomplete="off" required maxlength="24" placeholder="例如  设计素材库"></label>' +
      '<label>功能<select name="kind" ' +
      (templates[id] ? 'disabled' : '') +
      '>' +
      kinds.map(([k, label]) => option(k, label)).join('') +
      '</select></label></div>' +
      '<div class="st-group"><label>绑定应用 · 用于打开原软件</label><div class="st-line"><select aria-label="绑定应用" name="app"><option value="">未绑定</option></select><button type="button" data-scan>选择应用</button></div><input type="search" hidden placeholder="按应用名筛选" aria-label="按应用名筛选"></div>' +
      '<div data-fields></div><p role="status" data-info></p><div class="st-line">' +
      (saved ? '<button type="button" data-delete>删除组件</button>' : '') +
      '<span class="st-fill"></span><button type="submit" value="save">存到组件库</button><button type="submit" class="hot" value="pin">保存并放到本页</button></div></form>'
    const form = $('form'),
      field = $('[data-fields]'),
      name = $('[name=name]'),
      app = $('[name=app]'),
      kind = $('[name=kind]'),
      query = $('[type=search]')
    $('[data-back]').onclick = cards
    name.value = base.name
    kind.value = base.kind
    if (base.app) app.add(new Option('保留已绑定的应用', base.app, true, true))
    let apps = []
    const renderApps = () => {
      const previous = app.value,
        term = query.value.toLowerCase().trim()
      app.replaceChildren(new Option('未绑定', ''))
      for (const row of apps.filter((a) => a.name.toLowerCase().includes(term)))
        app.add(new Option(row.name + ' · ' + row.category, row.id))
      if (apps.some((a) => a.id === previous && a.name.toLowerCase().includes(term)))
        app.value = previous
      else if (previous && !term) app.add(new Option('原应用暂不可用', previous, true, true))
    }
    query.oninput = renderApps
    app.onchange = () => {
      if (!name.value.trim())
        name.value = apps.find((a) => a.id === app.value)?.name?.slice(0, 24) || ''
    }
    const requireNative = () => {
      if (!native) throw new Error('请在 Windows 客户端绑定软件来源。')
    }
    $('[data-scan]').onclick = () =>
      run(async () => {
        requireNative()
        apps = await desktop.apps(true)
        query.hidden = false
        renderApps()
        query.focus()
        message('已找到 ' + apps.length + ' 个应用。输入关键词，再从列表中选择。')
      })
    let folders = []
    const updateFolders = (selected) => {
      const el = $('[name=folder]')
      el.replaceChildren(new Option('稍后选择', ''))
      folders.forEach((f) => el.add(new Option(f.name + ' · ' + f.id.slice(-4), f.id)))
      el.value = selected || ''
    }
    function fields() {
      const type = kind.value
      if (type === 'player') {
        field.innerHTML =
          '<label>媒体来源</label><div class="st-line"><select name="source" aria-label="媒体来源"></select><button type="button" data-detect>检测会话</button></div><p>先在播放器播放一首歌，再检测。仅控制所选来源，不会改用其他正在播放的应用。</p>'
        const select = $('[name=source]')
        const list = (sessions) => {
          const chosen = select.value || base.source
          select.replaceChildren(
            new Option(
              templates[id] ? '自动匹配 ' + templates[id].name : '选择一个播放会话',
              templates[id]?.source || '',
            ),
          )
          for (const item of sessions)
            select.add(new Option(item.name + ' · ' + item.id.slice(-5), item.id))
          if (chosen) {
            if (chosen.length === 64 && !sessions.some((s) => s.id === chosen))
              select.add(new Option('原来源 · ' + chosen.slice(-5), chosen))
            select.value = chosen
          }
        }
        list([])
        $('[data-detect]').onclick = () =>
          run(async () => {
            requireNative()
            const sessions = await request('player.list')
            list(sessions)
            message(
              sessions.length
                ? '找到 ' + sessions.length + ' 个来源，请核对播放器。'
                : '尚无系统媒体会话，请检查播放器设置。',
            )
          })
      } else if (type === 'downloads') {
        field.innerHTML =
          '<label>下载文件夹</label><div class="st-line"><select name="folder" aria-label="已授权文件夹"></select><button type="button" data-pick>选择目录</button><button type="button" data-forget>撤销授权</button></div><p>仅查看本层最近文件、体积变化和临时文件。不会读取账号或更改下载任务。选择目录后立即授权，可随时撤销。</p>'
        folders = base.folder ? [{ id: base.folder, name: base.folderName }] : []
        updateFolders(base.folder)
        const fieldSelect = $('[name=folder]')
        if (native)
          request('downloads.list')
            .then((rows) => {
              if (fieldSelect.isConnected && rows && fieldSelect.value === (base.folder || '')) {
                folders = rows
                updateFolders(base.folder)
              }
            })
            .catch(() => {})
        $('[data-pick]').onclick = () =>
          run(async () => {
            requireNative()
            const row = await request('downloads.pick')
            if (!row) return
            folders.push(row)
            if (fieldSelect.isConnected) updateFolders(row.id)
          })
        $('[data-forget]').onclick = () =>
          run(async () => {
            requireNative()
            const key = fieldSelect.value
            if (!key) throw new Error('请先选择要撤销的目录')
            if (!window.confirm('撤销后，使用此目录的所有组件都会停止读取。继续吗？')) return
            if (!(await request('downloads.forget', { id: key }))) throw new Error('撤销授权失败')
            await store.change((draft) => {
              for (const b of Object.values(draft.bindings))
                if (b.folder === key) {
                  delete b.folder
                  delete b.folderName
                }
            })
            folders = folders.filter((f) => f.id !== key)
            updateFolders()
            getCanvas().refresh()
            message('已撤销目录授权。')
          })
      } else if (type === 'port') {
        field.innerHTML =
          '<label>组件标识<input name="port" maxlength="48" placeholder="例如  export-demo" pattern="[a-z][a-z0-9_\\-]{0,47}" required></label><p>让软件在下方目录更新 state.json，工作台就能显示标题、状态、进度和最多四个按钮。只有点击并确认后才会写入 request.json。详见安装包 docs/studio.md。</p><code></code><button type="button" data-test>测试读取</button>'
        const port = $('[name=port]')
        port.value = base.port || ''
        port.oninput = () =>
          (field.querySelector('code').textContent =
            '%LOCALAPPDATA%\\XiyuDesk\\Ports\\app-' + (port.value || '标识') + '\\state.json')
        port.oninput()
        $('[data-test]').onclick = () =>
          run(async () => {
            requireNative()
            if (!port.reportValidity()) return
            const data = await request('ports.sample', { id: port.value })
            message(
              data.state.title +
                ' · ' +
                data.state.status +
                ' · ' +
                data.state.actions.length +
                ' 个操作',
            )
          })
      } else
        field.innerHTML =
          '<p>从应用库选择软件。组件将显示应用入口，不需要填写文件路径。要显示播放、下载或软件状态，请在上方更换功能。</p>'
      if (!native) message('请在 Windows 客户端中连接本机软件。')
    }
    kind.onchange = fields
    fields()
    if (saved)
      $('[data-delete]').onclick = () =>
        run(async () => {
          const linked =
            installed('studio') &&
            store.state.rules.some((r) => r.action === 'open' && r.value === id)
          if (
            !window.confirm(
              linked
                ? '从各方案移除这个软件组件及其速览规则？原软件和文件将保留。'
                : '从各方案移除这个软件组件？原软件和文件将保留。',
            )
          )
            return
          const profiles = structuredClone(prefs.state.profiles)
          for (const p of profiles) for (const page of Object.values(p.frames)) delete page[id]
          if (!prefs.update({ profiles })) throw new Error('无法更新布局')
          prefs.removeDisplayWidget?.(id)
          await store.change((s) => {
            delete s.bindings[id]
            if (linked) s.rules = s.rules.filter((r) => r.action !== 'open' || r.value !== id)
          })
          getCanvas().refresh()
          show('apps')
          message('已删除软件组件。目录授权可在下载组件中单独撤销。')
        })
    form.onsubmit = (e) => {
      e.preventDefault()
      const place = e.submitter?.value === 'pin'
      run(async () => {
        const b = { name: name.value.trim(), kind: kind.value }
        if (app.value) b.app = app.value
        if (b.kind === 'player') b.source = $('[name=source]').value
        if (b.kind === 'downloads') {
          const folder = folders.find((f) => f.id === $('[name=folder]').value)
          if (folder) {
            b.folder = folder.id
            b.folderName = folder.name
          }
        }
        if (b.kind === 'port') b.port = $('[name=port]').value
        if (!validBinding(id, b)) throw new Error('请填写组件名称并绑定对应的软件来源。')
        if (Object.entries(entries()).some(([k, w]) => k !== id && w.name === b.name))
          throw new Error('此组件名已占用，请换一个名称。')
        await store.change((s) => (s.bindings[id] = b))
        getCanvas().refresh()
        if (place) await pin([{ id }])
        else {
          show('apps')
          message('已保存到组件库，可通过速览临时打开。')
        }
      })
    }
  }
  return { cards, edit }
}
