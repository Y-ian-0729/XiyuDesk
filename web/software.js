import * as activity from './modules.js'
activity.registerCalls?.('software')
import { request, canSync } from './desktop.js'
import { types } from './studio-state.js'
import { publish } from './work-events.js'
import { installed } from './packs.js'

export const native = canSync && !!document.querySelector('meta[name="xiyu-studio"]')
const colors = { netease: '#ff909c', qq: '#67eac2', baidu: '#8eb3ff' }
const glyph = { player: 'music', downloads: 'folder', port: 'pulse', launcher: 'home' }
const size = (n) =>
  n < 1024
    ? n + ' B'
    : n < 1048576
      ? Math.round(n / 1024) + ' KB'
      : n < 1073741824
        ? (n / 1048576).toFixed(1) + ' MB'
        : (n / 1073741824).toFixed(2) + ' GB'
const clock = (n) => new Date(n).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
const captions = { play: '播放', pause: '暂停', next: '下一首', previous: '上一首' }

// A binding is a capability, not a command string. Only visibility enables sampling.
export function createSoftware({ store, desktop, icon, esc, settings }) {
  let disposed = false
  const views = new Map()
  const catalog = () =>
    disposed
      ? []
      : Object.entries(store.state.bindings).map(([id, b]) => [
          id,
          b.name,
          types[b.kind],
          glyph[b.kind],
          colors[id] || '#b2a7ff',
          328,
          236,
        ])
  const sync = (cards, enabled, editing) => {
    if (disposed) return
    for (const [id, view] of views)
      if (
        !cards.has(id) ||
        view.node !== cards.get(id).node ||
        view.spec !== JSON.stringify(store.state.bindings[id])
      ) {
        view.destroy()
        views.delete(id)
      }
    for (const [id, p] of cards) {
      const on = enabled(id) && !editing
      if (!views.has(id) && enabled(id)) views.set(id, widget(id, p.node, store.state.bindings[id]))
      views.get(id)?.active(on)
    }
  }
  function widget(id, node, b) {
    const player = b.kind === 'player',
      file = b.kind === 'downloads',
      port = b.kind === 'port'
    const $ = (s) => node.querySelector(s)
    node.innerHTML =
      '<div class="sw-pad"><header><i>' +
      icon(glyph[b.kind], 20) +
      '</i><b></b><button data-setup title="配置软件组件" aria-label="配置软件组件">' +
      icon('sliders', 17) +
      '</button></header><section></section><footer><span role="status"></span><button data-launch>打开应用</button></footer></div>'
    const area = $('section'),
      status = $('footer span'),
      launch = $('[data-launch]')
    $('header b').textContent = b.name
    launch.hidden = !b.app
    let enabled = false,
      token = 0,
      timer,
      busy = false,
      dead = false,
      prior,
      first,
      iconRead = false,
      html = '',
      sample,
      acting = false
    const set = (markup) => {
      if (html === markup) return
      const focus = area.contains(document.activeElement)
        ? document.activeElement.dataset.cmd
        : null
      const top = area.scrollTop
      html = markup
      area.innerHTML = markup
      area.scrollTop = top
      if (focus)
        Array.from(area.querySelectorAll('button'))
          .find((btn) => btn.dataset.cmd === focus)
          ?.focus({ preventScroll: true })
    }
    const setup = () => settings(id)
    $('[data-setup]').onclick = setup
    launch.onclick = async () => {
      launch.disabled = true
      try {
        if (!(await desktop.openApp(b.app))) throw new Error()
      } catch {
        status.textContent = '请重新绑定应用'
      } finally {
        launch.disabled = false
      }
    }
    function idle(...args) {
      return activity.measuring ? activity.measure('software', idleNow, args) : idleNow(...args)
    }
    function idleNow(message, tip) {
      sample = null
      set(
        '<b>' +
          esc(message) +
          '</b><small>' +
          esc(tip) +
          '</small><button data-config>配置组件 ' +
          icon('arrow', 14) +
          '</button>',
      )
      $('[data-config]').onclick = setup
    }
    function media(...args) {
      return activity.measuring ? activity.measure('software', mediaNow, args) : mediaNow(...args)
    }
    function mediaNow(data) {
      if (!data)
        return idle(
          '未检测到播放会话',
          '请先在播放器播放一首歌，并确认已启用 Windows 系统媒体控制。',
        )
      const control = data.playing ? 'pause' : 'play'
      set(
        '<b title="' +
          esc(data.title) +
          '">' +
          esc(data.title || data.name) +
          '</b><small>' +
          esc(data.artist || data.name) +
          '</small><div class="sw-bar">' +
          ['previous', control, 'next']
            .map(
              (k) =>
                '<button data-cmd="' +
                k +
                '" title="' +
                captions[k] +
                '" aria-label="' +
                captions[k] +
                '" ' +
                (data.controls.includes(k) ? '' : 'disabled') +
                '>' +
                { play: '▶', pause: 'Ⅱ', previous: '◀│', next: '│▶' }[k] +
                '</button>',
            )
            .join('') +
          '</div>',
      )
    }
    function downloads(...args) {
      return activity.measuring
        ? activity.measure('software', downloadsNow, args)
        : downloadsNow(...args)
    }
    function downloadsNow(data) {
      // A new final filename must remain unchanged for two consecutive polls.
      // Existing files, temporary suffixes and volume changes never signal success.
      const time = Date.now(),
        latest = new Map()
      for (const f of data.files) {
        const old = prior?.get(f.name)
        const fresh = old ? old.fresh : !!prior && f.modified >= first - 1500 && !f.partial
        const ready =
          fresh && old && !f.partial && old.bytes === f.bytes && old.modified === f.modified
        if (ready && installed('studio'))
          publish('download.new', {
            key: b.folder + ':' + f.modified + ':' + f.name,
            title: f.name,
          })
        latest.set(f.name, { fresh: fresh && !ready, bytes: f.bytes, modified: f.modified })
      }
      if (!prior) first = time
      prior = latest
      set(
        '<div class="sw-files">' +
          (data.files
            .map(
              (f) =>
                '<div><b title="' +
                esc(f.name) +
                '">' +
                esc(f.name) +
                '</b><small>' +
                esc(f.partial ? '临时文件' : clock(f.modified)) +
                ' · ' +
                size(f.bytes) +
                (f.growth > 0 ? '　+' + size(f.growth) : '') +
                '</small></div>',
            )
            .join('') || '<small>还没有文件</small>') +
          '</div>',
      )
    }
    function panel(...args) {
      return activity.measuring ? activity.measure('software', panelNow, args) : panelNow(...args)
    }
    function panelNow(data) {
      const s = data.state
      set(
        '<b>' +
          esc(s.title) +
          '</b><small>' +
          esc(s.status) +
          '</small>' +
          (s.progress == null
            ? ''
            : '<div class="sw-progress"><progress max="100" value="' +
              s.progress +
              '"></progress>' +
              s.progress +
              '%</div>') +
          '<div class="sw-choices">' +
          s.actions
            .map(
              (a, i) =>
                '<button data-cmd="' +
                i +
                '" ' +
                (data.pending ? 'disabled' : '') +
                '>' +
                esc(a.label) +
                '</button>',
            )
            .join('') +
          '</div>',
      )
    }
    area.onclick = async (e) => {
      const cmd = e.target.closest('[data-cmd]')?.dataset.cmd
      if (!enabled || acting || !cmd || !sample) return
      const data = sample
      acting = true
      try {
        if (player) {
          if (!(await request('player.control', { action: cmd, id: data.id })))
            throw new Error('播放器未接受操作，请检查媒体设置')
        } else if (port) {
          const a = data.state.actions[+cmd]
          if (!a || data.pending) return
          if (!window.confirm('允许「' + b.name + '」执行「' + a.label + '」？')) return
          const sent = await request('ports.send', {
            id: b.port,
            revision: data.state.revision,
            action: a.id,
            label: a.label,
          })
          if (!sent) throw new Error('软件状态已变化，请刷新后重试')
        }
        hint = ''
        restart()
      } catch (err) {
        hint = err.message
        status.textContent = hint
      } finally {
        acting = false
      }
    }
    let hint = ''
    const allowed = () =>
      enabled && !dead && !document.hidden && !document.body.classList.contains('watching')
    async function read() {
      if (!allowed() || busy) return
      const run = token
      if (b.app && !iconRead && native) {
        iconRead = true
        desktop
          .appIcon(b.app)
          .then((src) => {
            if (!src || dead || !/^data:image\/png;base64,/.test(src)) return
            const image = new Image()
            image.alt = ''
            image.src = src
            $('header i')?.replaceChildren(image)
          })
          .catch(() => {})
      }
      if (!native) {
        idle('需要 Windows 工作台', '在 Windows 版中绑定本机软件，浏览器预览不会访问电脑。')
        return
      }
      if (b.kind === 'launcher') {
        set('<small>已绑定 Windows 应用</small><b>' + esc(b.name) + '</b>')
        return
      }
      if (file && !b.folder) {
        idle('选择下载目录', '只观察你指定的文件夹，不读取账号或网盘内容。')
        return
      }
      if (file && !$('[data-folder]')) {
        const btn = document.createElement('button')
        btn.textContent = '打开目录'
        btn.dataset.folder = ''
        btn.onclick = () =>
          request('downloads.open', { id: b.folder }).catch(
            () => (status.textContent = '目录不可用'),
          )
        $('footer').append(btn)
      }
      busy = true
      try {
        const data = await request(
          player ? 'player.sample' : file ? 'downloads.sample' : 'ports.sample',
          { id: b.source || b.folder || b.port },
        )
        if (run !== token || !allowed()) return
        if (
          player &&
          data &&
          (typeof data.id !== 'string' ||
            !/^[a-f0-9]{64}$/.test(data.id) ||
            (b.source.length === 64 ? b.source !== data.id : b.source !== data.provider))
        )
          throw new Error('媒体来源已变化，请重新选择播放器')
        if (player) media(data)
        else if (file) downloads(data)
        else panel(data)
        sample = data
        status.textContent =
          hint ||
          (player
            ? data
              ? data.playing
                ? '正在播放'
                : '已暂停'
              : '等待播放器'
            : file
              ? data.name + (data.truncated ? ' · 部分文件' : '')
              : data.pending
                ? '等待软件接收'
                : '更新于 ' + clock(data.modified))
        status.title = status.textContent
        hint = ''
      } catch (error) {
        if (run === token) {
          prior = null
          idle('暂时不可用', error.message)
          status.textContent = '将自动重试'
        }
      } finally {
        busy = false
        if (allowed())
          timer = setTimeout(read, run !== token ? 0 : !sample ? 9000 : file ? 5000 : 3000)
      }
    }
    function restart() {
      clearTimeout(timer)
      token++
      if (!allowed()) {
        prior = null
        sample = null
        return
      }
      void read()
    }
    document.addEventListener('visibilitychange', restart)
    const observer = new MutationObserver(restart)
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    set('<small>等待连接</small>')
    return {
      node,
      spec: JSON.stringify(b),
      active(on) {
        if (on !== enabled) {
          enabled = on
          restart()
        }
      },
      destroy() {
        if (dead) return
        dead = true
        enabled = false
        restart()
        observer.disconnect()
        document.removeEventListener('visibilitychange', restart)
        node.replaceChildren()
      },
    }
  }
  function dispose() {
    disposed = true
    for (const view of views.values()) view.destroy()
    views.clear()
  }
  return { catalog, sync, dispose }
}
