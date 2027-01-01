import { canSync, sessionKey } from './desktop.js'
import { installed } from './packs.js'

const labels = { moyi: '墨忆日记', kmp: '哪里不会点哪里' }
const available = canSync && !!document.querySelector('meta[name="xiyu-links"]')
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const fmt = (time) => new Date(time).toLocaleTimeString('zh-CN', { hour12: false })

export function connectLibraries({ personal, loadWidgets, planner, icon, notify }) {
  const withTasks = installed('tasks')
  const kinds = ['moyi', 'kmp'].filter(installed)
  const badge = document.getElementById('links-open')
  const panel = document.createElement('dialog')
  panel.className = 'library-links'
  panel.setAttribute('aria-labelledby', 'links-heading')
  panel.innerHTML = `<header><div><small>汐屿　/　本机连接</small><h2 id="links-heading">数据同步</h2></div>
    <button class="iconBtn" data-close aria-label="关闭">${icon('x', 21)}</button></header>
    <p>${available ? '首次连接会合并两边已有的记录。此后新增、修改和删除都会同步。' : '请启动 Windows 桌面版，预览页无法访问本机资料。'}</p>
    ${installed('moyi') && !withTasks ? '<p>仅同步墨忆日记。两端的待办各自保留。</p>' : ''}
    <div data-streams></div>
    <footer>${icon('exchange', 16)}<span>只在这台电脑上交换数据。关闭面板后继续同步，编辑时暂缓更新。</span></footer>`
  document.body.append(panel)
  panel.onkeydown = (e) => e.stopPropagation()
  panel.querySelector('[data-close]').onclick = () => panel.close()
  const rows = {},
    slots = {}
  for (const kind of kinds) {
    const row = (rows[kind] = document.createElement('section'))
    slots[kind] = { meta: {}, last: '' }
    row.dataset.link = kind
    row.innerHTML = `<div class="lk-title"><i>${icon(kind === 'moyi' ? 'pen' : 'doc', 21)}</i>
      <div><h3>${labels[kind]}</h3><small>${kind === 'moyi' ? '文字日记 · 心情标签' + (withTasks ? ' · 待办' : '') : '知识卡片 · 复习进度 · 到期日'}</small></div>
      <strong></strong></div><p></p><details hidden><summary></summary><div></div></details><div class="lk-actions"></div>`
    panel.querySelector('[data-streams]').append(row)
  }

  const lifetime = new AbortController()
  const { signal } = lifetime
  let key,
    inflight,
    timer,
    busy = false,
    failed = false,
    initialized = false
  async function send(action, kind, params) {
    key ??= await sessionKey()
    signal.throwIfAborted()
    const response = await fetch('/api/links', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'x-xiyu-links': key },
      body: JSON.stringify({ action, kind, ...params }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || '连接失败，请重新启动桌面版。')
    return result
  }
  function render() {
    let any = false,
      attention = false
    for (const kind of kinds) {
      const row = rows[kind],
        s = slots[kind],
        m = s.meta
      const { scope, bound, counts, enabled } = m
      const err = m.error || s.error
      const actions = []
      const add = (action, title, style = '') => actions.push([action, title, style])
      let status = '未连接',
        tone = '',
        note =
          kind === 'moyi'
            ? '在墨忆连接版确认账号，在「设置 → 存储位置」下方开启「汐屿工作台 · 双向同步」。'
            : '在 DSH 侧栏打开「汐屿卡片库」，选择「连接此工作区」。'
      any ||= !!enabled
      const origin = (scope || bound)?.slice(0, 8)
      const count =
        counts &&
        (kind === 'moyi'
          ? counts[0] + ' 篇日记' + (withTasks ? ' · ' + counts[1] + ' 条待办' : '')
          : counts[0] + ' 张卡片')
      if (available) {
        if (!initialized) status = '正在检测'
        if (enabled) add('pause', '暂停')
        if ((bound && !enabled) || (m.error && !bound)) add('forget', '解除关联')
        if (err || m.mismatch) {
          status = m.mismatch ? '来源变化' : '已暂停'
          tone = 'warn'
          note =
            err ||
            '当前来源与已关联的 ' +
              bound.slice(0, 8) +
              ' 不同。请切回原账号或工作区，或暂停后解除关联。'
          if (s.error) add('retry', '重试')
        } else if (scope) {
          note = origin + '　·　' + count
          if (!enabled) {
            status = bound ? '已暂停' : '可连接'
            add('enable', bound ? '恢复同步' : '连接并合并', 'primary')
          } else if (s.conflict) {
            tone = 'warn'
            status = '等待选择'
            note =
              s.conflict.count +
              ' 条记录存在冲突。' +
              (s.conflict.readOnly
                ? '含只读原件，保留两份会将本机改动另存为副本。'
                : '选择将应用于本次全部冲突。保留两份也会保留单边删除的记录。')
            if (!s.conflict.readOnly) add('local', '采用汐屿')
            add('remote', '采用来源')
            add('both', '保留两份', 'primary')
          } else if (m.pending || s.deferred || !m.last) {
            status = m.pending ? '待对端接收' : s.deferred ? '等待编辑结束' : '正在合并'
            if (m.pending) note += '　·　请保持来源打开'
          } else {
            tone = 'good'
            status = '已同步'
            note += '　·　' + fmt(m.last)
          }
          if (m.protected) note += '　·　' + m.protected + ' 项受保护'
        } else if (bound) status = enabled ? '等待来源' : '已暂停'
        if (s.confirm) {
          actions.length = 0
          add('cancel', '取消')
          if (s.confirm === 'enable') {
            note =
              '确认将汐屿当前全部' +
              (kind === 'moyi' ? (withTasks ? '日记和待办' : '日记') : '知识卡') +
              '与 ' +
              s.scope.slice(0, 8) +
              ' 合并？同步副本以明文保存在本机。'
            add('confirm', '确认同步', 'primary')
          } else {
            note = '清除本机关联、同步基线和上一份备份。两端现有记录会保留。'
            add('confirm', '确认解除', 'danger')
          }
        }
      }
      attention ||= tone === 'warn'
      row.dataset.tone = tone
      row.querySelector('strong').textContent = status
      row.querySelector('p').textContent = note
      const details = row.querySelector('details')
      const conflict = s.conflict
      details.hidden = status !== '等待选择'
      if (details.hidden) {
        details.open = false
        details.lastElementChild.replaceChildren()
        delete details.dataset.token
      } else if (details.dataset.token !== conflict.token) {
        details.dataset.token = conflict.token
        details.querySelector('summary').textContent =
          conflict.count > 20 ? '预览前 20 条差异' : '查看冲突内容'
        const compare = details.lastElementChild
        compare.replaceChildren()
        for (const item of conflict.details) {
          const block = document.createElement('p')
          block.textContent =
            { cards: '知识卡', tasks: '待办', entries: '日记' }[item.key] +
            (item.readOnly ? ' · 来源受保护' : '') +
            '\n汐屿　' +
            item.local +
            '\n来源　' +
            item.remote
          compare.append(block)
        }
      }
      const bar = row.querySelector('.lk-actions')
      if (bar.dataset.state !== JSON.stringify(actions)) {
        bar.dataset.state = JSON.stringify(actions)
        bar.replaceChildren(
          ...actions.map(([action, title, style]) => {
            const btn = document.createElement('button')
            btn.dataset.do = action
            btn.className = style
            btn.textContent = title
            return btn
          }),
        )
      }
    }
    if (badge) badge.dataset.state = attention ? 'attention' : any ? 'on' : ''
  }

  async function exchange(kind, choice) {
    const s = slots[kind],
      m = s.meta
    if (!m.enabled || m.mismatch || m.error || !m.scope || m.pending || s.error || s.confirm) return
    const { view, store } = await personal.access(kind)
    signal.throwIfAborted()
    const widgets = kind === 'moyi' && withTasks ? await loadWidgets() : null
    const ready = () =>
      !signal.aborted &&
      view.ready() &&
      store.ready() &&
      (!widgets || (widgets.ready() && planner()?.ready?.() !== false))
    const stamp = () => [m.scope, m.rev, m.ack, store.revision(), widgets?.revision()].join('/')
    const before = stamp()
    if (!choice && before === s.last) return
    s.deferred = !ready()
    if (s.deferred) return
    const valid = (await store.valid()) && (!widgets || (await widgets.valid()))
    if (!ready() || before !== stamp()) return
    if (!valid) throw new Error('本机资料已在其他窗口更改，请重新打开汐屿。')
    const local = {},
      missing = []
    const list = kind === 'moyi' ? 'entries' : 'cards'
    const saved = store.get()
    if (!saved) missing.push(list)
    local[list] = saved ? saved[list] : []
    if (widgets) {
      const tasks = widgets.get('tasks')
      if (!tasks) missing.push('tasks')
      if (tasks && tasks.version !== 1) throw new Error('本机待办版本无法读取。')
      local.tasks = tasks ? tasks.items : []
    }
    const proposal = await send('plan', kind, {
      local,
      missing,
      choice,
      token: s.conflict?.token,
      entriesOnly: kind === 'moyi' && !withTasks,
    })
    if (!ready() || before !== stamp() || proposal.retry) return
    const prior = s.conflict
    s.conflict = null
    if (proposal.count) {
      if (!prior) notify(labels[kind] + ' 有不同版本，请在「数据同步」选择保留方式。')
      s.conflict = proposal
      s.last = before
      return
    }
    if (!proposal.clean) {
      const { next, token } = proposal
      if (next) {
        const taskVersion = widgets?.revision()
        const updateTasks = widgets && !equal(local.tasks, next.tasks)
        if (updateTasks) {
          const libraryVersion = store.revision()
          const at = widgets.revision()
          const ok = widgets.saveTasks(next.tasks)
          if (widgets.revision() !== at) planner()?.replace(next.tasks)
          if (!(await ok)) throw new Error('待办未保存，请检查空间或本机组件文件。')
          if (widgets.revision() !== at + 1 || store.revision() !== libraryVersion || !ready())
            return
        }
        if (!equal(local[list], next[list]) && !(await view.syncRows(next[list])))
          throw new Error('本机写入失败，未向来源提交改动。')
        if (widgets && widgets.revision() !== taskVersion + Number(updateTasks)) return
      }
      const after = stamp()
      const reply = await send('commit', kind, { token })
      if (reply.retry || after !== stamp()) return
      m.pending = reply.pending
      m.last = Date.now()
      s.last = after
    } else s.last = before
  }

  function tick(kind, action) {
    if (signal.aborted || !available || !kinds.length || busy || (kind && !kinds.includes(kind)))
      return
    return (inflight = run(kind, action))
  }
  async function run(kind, action) {
    busy = true
    clearTimeout(timer)
    try {
      let choice
      if (kind) {
        const s = slots[kind]
        if (action === 'confirm') action = s.confirm
        s.confirm = null
        s.last = ''
        s.error = null
        if (['local', 'remote', 'both'].includes(action)) choice = action
        else {
          s.conflict = null
          if (action !== 'retry') await send(action, kind, { scope: s.scope })
        }
      }
      const data = await send('probe', undefined, { kinds, entriesOnly: !withTasks })
      signal.throwIfAborted()
      initialized = true
      failed = false
      // A connection first enabled in this window must also resume when the
      // canvas is replaced. Keep only the startup marker, never any records.
      if (
        kinds.some((name) => data[name]?.enabled) &&
        !document.querySelector('meta[name=xiyu-resume-links]')
      ) {
        const marker = document.createElement('meta')
        marker.name = 'xiyu-resume-links'
        marker.content = '1'
        document.head.append(marker)
      }
      for (const name of kinds) {
        signal.throwIfAborted()
        const s = slots[name]
        s.meta = data[name]
        if (s.revision !== s.meta.rev) {
          s.revision = s.meta.rev
          s.error = null
          s.last = ''
          s.conflict = null
        }
        try {
          await exchange(name, name === kind ? choice : undefined)
        } catch (e) {
          if (e.name === 'TimeoutError' || e.name === 'TypeError') throw e
          s.error = e.message
          s.conflict = null
        }
      }
    } catch (e) {
      failed = true
      for (const name of kinds) slots[name].meta = { error: e.message }
    } finally {
      busy = false
      if (!signal.aborted) {
        render()
        if (
          failed ||
          panel.open ||
          kinds.some(
            (name) =>
              slots[name].meta.enabled || (slots[name].meta.error && !slots[name].meta.scope),
          )
        )
          timer = setTimeout(() => tick(), failed ? 6000 : 1400)
      }
    }
  }
  panel.onclick = (e) => {
    const btn = e.target.closest('[data-do]')
    if (!btn) return
    const kind = btn.closest('section').dataset.link
    const action = btn.dataset.do,
      s = slots[kind]
    if (action === 'cancel') s.confirm = null
    else if (action === 'enable' || action === 'forget') {
      s.confirm = action
      s.scope = s.meta.scope
    } else {
      if (busy) return notify('正在检查来源，请稍后再试。')
      void tick(kind, action)
    }
    render()
  }
  panel.onclose = () => {
    for (const s of Object.values(slots)) s.confirm = null
    for (const details of panel.querySelectorAll('details')) details.open = false
  }
  if (available) void tick()
  return {
    async settled() {
      await inflight
      return !busy
    },
    dispose() {
      lifetime.abort()
      clearTimeout(timer)
      if (panel.open) panel.close()
      panel.remove()
      if (badge) delete badge.dataset.state
    },
    open() {
      if (signal.aborted) return
      render()
      panel.showModal()
      void tick()
    },
  }
}
