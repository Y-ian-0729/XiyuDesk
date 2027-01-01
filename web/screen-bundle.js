import { validSwitches } from './conditions.js'
import {
  validateProfile,
  presets,
  slots,
  localComponent,
  layoutFields,
  palettes,
} from './workspace.js'
import { groupPath } from './layers.js'

const format = 'xiyu-screen-set'
const maxBytes = 4 * 1024 * 1024
const privateSlot = (id) => localComponent(id) || /^ext[0-5]$/.test(id)
const exact = (value, keys) =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((k) => Object.hasOwn(value, k))

function pickLayout(profile, local) {
  const pick = (pages) =>
    Object.fromEntries(
      Object.entries(pages).flatMap(([page, items]) => {
        const clean = Object.entries(items).filter(([k]) => privateSlot(k) === local)
        return clean.length ? [[page, Object.fromEntries(clean)]] : []
      }),
    )
  return layoutFields({ frames: pick(profile.frames), forms: pick(profile.forms) })
}
// Only visual settings and declarative timing rules may leave a window. The
// private snapshot used by undo is never broadcast or stored in the package.
function capture(prefs) {
  return structuredClone({
    active: prefs.sceneStatus?.().defaultSlot ?? prefs.state.active,
    profiles: slots.map((_, i) => prefs.current(i)),
    switches: prefs.state.switches || [],
  })
}
export function publicScreen(prefs) {
  const snapshot = capture(prefs)
  snapshot.profiles = snapshot.profiles.map((p) => {
    const appearance = Object.fromEntries(Object.keys(presets[0]).map((k) => [k, p[k]]))
    return { ...appearance, ...pickLayout(p, false) }
  })
  return validateScreen(snapshot)
}
function validateScreen(screen) {
  if (
    !exact(screen, ['active', 'profiles', 'switches']) ||
    ![0, 1, 2].includes(screen.active) ||
    !validSwitches(screen.switches) ||
    !Array.isArray(screen.profiles) ||
    screen.profiles.length !== 3
  )
    return null
  const profiles = []
  for (const profile of screen.profiles) {
    if (!exact(profile, Object.keys(presets[0]))) return null
    const clean = validateProfile(profile)
    if (!clean) return null
    for (const page of [...Object.values(profile.frames), ...Object.values(profile.forms)])
      if (Object.keys(page).some(privateSlot)) return null
    profiles.push(clean)
  }
  return { active: screen.active, profiles, switches: structuredClone(screen.switches) }
}
export function decodeScreens(text) {
  try {
    if (
      typeof text !== 'string' ||
      text.length > maxBytes ||
      new TextEncoder().encode(text).length > maxBytes
    )
      return null
    const data = JSON.parse(text)
    if (
      !exact(data, ['format', 'version', 'screens']) ||
      data.format !== format ||
      data.version !== 1 ||
      !Array.isArray(data.screens) ||
      !data.screens.length ||
      data.screens.length > 32
    )
      return null
    const screens = data.screens.map(validateScreen)
    return screens.every(Boolean) ? screens : null
  } catch {
    return null
  }
}
export function encodeScreens(screens) {
  const text = JSON.stringify({ format, version: 1, screens })
  const clean = decodeScreens(text)
  if (!clean) throw new Error('备份数据无效或超过容量。')
  return JSON.stringify({ format, version: 1, screens: clean })
}

// Keep local software and installed extensions at their original positions.
// A group ID is meaningful only on its source page. Remap local groups so
// importing an unrelated group cannot attach those cards to foreign content.
export function restoreScreen(received, local) {
  const next = validateScreen(received)
  if (!next) return null
  for (const [i, profile] of next.profiles.entries()) {
    const saved = pickLayout(local.profiles[i], true)
    for (const [page, frames] of Object.entries(saved.frames)) {
      Object.assign((profile.frames[page] ??= {}), frames)
      if (!saved.forms[page]) continue
      const forms = (profile.forms[page] ??= {})
      const used = new Set(Object.values(forms).flatMap(groupPath)),
        map = new Map()
      const allocate = (old) => {
        if (!map.has(old)) {
          let id = 1
          while (used.has(id)) id++
          used.add(id)
          map.set(old, id)
        }
        return map.get(old)
      }
      for (const [id, original] of Object.entries(saved.forms[page])) {
        const form = { ...original }
        if (form.group) form.group = allocate(form.group)
        if (form.parents) form.parents = form.parents.map(allocate)
        forms[id] = form
      }
    }
    if (!layoutFields({ frames: profile.frames, forms: profile.forms })) return null
  }
  return next
}

const uuid = () => crypto.randomUUID()
const key = 'xiyu.screen-set.v1'
const validID = (value) => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)
// Discovery carries no layout data. Only a window that enabled this component
// subscribes to its own random inbox. It issues a short-lived, single-use
// preview ticket and rejects writes after local edits or a screen change.
function exchange({ prefs, getCanvas, notify, apply }) {
  const id = uuid(),
    epoch = () => prefs.describe?.().epoch ?? 0
  const label = () => prefs.describe?.().name || '窗口 ' + id.slice(0, 4)
  const issued = new Map(),
    waiting = new Map()
  let discovery,
    inbox,
    disposed = false,
    writing = false,
    undo
  try {
    discovery = new BroadcastChannel(key)
    inbox = new BroadcastChannel(key + '.' + id)
  } catch {
    discovery?.close()
    discovery = undefined
  }
  const snapshot = () => JSON.stringify(capture(prefs))
  function grant(owner, collect) {
    const item = { ticket: uuid(), seen: snapshot(), epoch: epoch(), at: Date.now() }
    issued.set(owner, item)
    if (issued.size > 64) issued.delete(issued.keys().next().value)
    return { ticket: item.ticket, name: label(), screen: collect ? publicScreen(prefs) : undefined }
  }
  async function change(owner, request) {
    if (
      writing ||
      disposed ||
      getCanvas()?.editing ||
      prefs.describe?.().pending ||
      document.querySelector('dialog[open]:not(#components-center),#pop > *') ||
      document.body.classList.contains('watching') ||
      (owner !== id && document.activeElement?.matches('input,textarea,[contenteditable=true]'))
    )
      return '正在编辑或切屏'
    const rollback = request.kind === 'undo'
    const prior = rollback ? undo : issued.get(owner)
    if (
      !prior ||
      prior.ticket !== request.ticket ||
      prior.epoch !== epoch() ||
      (rollback ? prior.owner !== owner : Date.now() - prior.at > 180000)
    )
      return '映射已失效'
    if (prior.seen !== snapshot()) return '本屏已修改'
    const before = capture(prefs)
    const next = rollback ? prior.before : restoreScreen(request.screen, before)
    if (!next) return '数据无效'
    writing = true
    issued.clear()
    try {
      if (!(await prefs.restorePresets(next))) return '无法写入'
      prefs.resetScreen?.()
      undo = rollback
        ? null
        : { before, owner, ticket: request.op, epoch: prior.epoch, seen: snapshot() }
      apply()
      notify(rollback ? '已撤销本屏布局恢复' : '已恢复本屏三个布局方案')
      return '完成'
    } catch {
      return '无法写入'
    } finally {
      writing = false
    }
  }
  function post(to, request) {
    if (!disposed && inbox && validID(to)) {
      const channel = new BroadcastChannel(key + '.' + to)
      try {
        channel.postMessage({ ...request, from: id })
      } finally {
        channel.close()
      }
    }
  }
  if (inbox) {
    discovery.onmessage = ({ data: r }) => {
      if (!validID(r?.from) || r.from === id || !validID(r.op) || r.kind !== 'find') return
      const data = grant(r.from, r.collect === true)
      post(r.from, { kind: 'found', op: r.op, ...data })
    }
    inbox.onmessage = async ({ data: r }) => {
      if (!validID(r?.from) || !validID(r.op)) return
      if (r.kind === 'restore' || r.kind === 'undo') {
        const message = await change(r.from, r)
        post(r.from, { kind: 'result', op: r.op, message })
      } else waiting.get(r.op)?.receive(r)
    }
  }
  function wait(op, timeout, listen, fallback) {
    return new Promise((resolve) => {
      const finish = (value) => {
        clearTimeout(timer)
        waiting.delete(op)
        resolve(value)
      }
      const timer = setTimeout(() => finish(fallback), timeout)
      waiting.set(op, { receive: (r) => listen(r, finish), cancel: () => finish(fallback) })
    })
  }
  async function find(collect) {
    const op = uuid(),
      targets = new Map([[id, { ...grant(id, collect), name: label() + '（本屏）' }]])
    if (discovery) {
      const ready = wait(op, 800, (r) => {
        if (
          r.kind === 'found' &&
          validID(r.ticket) &&
          typeof r.name === 'string' &&
          r.name.length < 60
        )
          targets.set(r.from, { ticket: r.ticket, name: r.name, screen: r.screen })
      })
      discovery.postMessage({ kind: 'find', from: id, op, collect })
      await ready
    }
    return targets
  }
  async function send(target, request) {
    const op = uuid()
    const action = { ...request, op }
    if (target === id) return { message: await change(id, action), op }
    const result = wait(
      op,
      6500,
      (r, finish) => {
        if (r.from === target && r.kind === 'result' && typeof r.message === 'string')
          finish(r.message)
      },
      '未响应，请核对原屏幕',
    )
    post(target, action)
    return { message: await result, op }
  }
  function dispose() {
    disposed = true
    discovery?.close()
    inbox?.close()
    for (const job of waiting.values()) job.cancel()
    issued.clear()
    undo = null
  }
  return { find, send, dispose }
}

function drawPreviews(container, screens, targets) {
  container.replaceChildren()
  for (const [i, screen] of screens.entries()) {
    const row = document.createElement('article')
    row.innerHTML =
      '<header><b>屏幕 ' +
      (i + 1) +
      ' · ' +
      slots[screen.active] +
      '</b><small>' +
      screen.switches.length +
      ' 条切换规则</small></header><div></div><select aria-label="屏幕 ' +
      (i + 1) +
      ' 恢复位置"><option value="">跳过此屏幕</option></select>'
    const preview = row.querySelector('div')
    for (const [j, p] of screen.profiles.entries()) {
      const card = document.createElement('span')
      const page = p.frames.home || p.frames.live || Object.values(p.frames)[0]
      const count = Object.values(page || {}).filter(Boolean).length
      card.style.setProperty('--pack-color', palettes[p.palette][1])
      card.textContent = slots[j] + ' · ' + (count ? count + ' 项' : '默认')
      card.title =
        palettes[p.palette][0] +
        ' · ' +
        (count ? '首个布局页有 ' + count + ' 个自定义组件' : '沿用默认位置')
      preview.append(card)
    }
    const select = row.querySelector('select')
    for (const [target, data] of targets) select.add(new Option(data.name, target))
    container.append(row)
  }
}
export function mount(ctx) {
  const { panel } = ctx
  const api = exchange(ctx)
  panel.innerHTML = `<div class="screen-set">
   <p class="component-note">备份跨屏工作台的在线窗口，每屏含三套方案和切换规则。仅含内置组件布局，不含本地软件、扩展、壁纸、屏幕标识或个人内容。</p>
   <div class="set-actions">
    <button class="component-btn" type="button" data-bundle-action="collect">备份在线屏幕</button>
    <button class="component-btn" type="button" data-bundle-action="copy" disabled>复制分享码</button>
    <button class="component-btn" type="button" data-bundle-action="download" disabled>导出 JSON</button>
   </div>
   <textarea aria-label="多屏布局分享码" spellcheck="false" rows="2" placeholder="粘贴分享码，或选择 JSON 文件"></textarea>
   <input type="file" accept=".json,application/json" hidden>
   <div class="set-actions">
    <button class="component-btn" type="button" data-bundle-action="file">选择文件</button>
    <button class="component-btn" type="button" data-bundle-action="preview">预览映射</button>
    <button class="component-btn" type="button" data-bundle-action="undo" hidden>撤销上次恢复</button>
   </div>
   <p role="status" class="component-note" data-bundle-status></p>
   <section hidden>
    <p class="component-note">选择想要覆盖的工作台。每个窗口限选一次，保留本地软件和扩展的位置。恢复前请先保存编辑。</p>
    <div data-bundle-map></div>
    <button type="button" class="component-btn" data-bundle-action="restore" disabled>按映射恢复</button>
   </section>
 </div>`
  const body = panel.querySelector('.screen-set'),
    input = body.querySelector('textarea'),
    file = body.querySelector('input')
  const action = (k) => body.querySelector('[data-bundle-action=' + k + ']')
  const preview = body.querySelector('section'),
    mapping = body.querySelector('[data-bundle-map]')
  const status = (text) => {
    body.querySelector('[role=status]').textContent = text
  }
  const save = action('restore')
  input.maxLength = maxBytes
  action('download').hidden = !!window.chrome?.webview
  let screens,
    targets,
    restoreJobs = [],
    undoJobs = [],
    confirm = false,
    busy = false,
    disposed = false
  function clearMapping() {
    action('copy').disabled = action('download').disabled = true
    preview.hidden = true
    targets = null
    screens = null
    mapping.replaceChildren()
    restoreJobs = []
    confirm = false
    save.textContent = '按映射恢复'
    save.disabled = true
  }
  input.oninput = () => {
    clearMapping()
    status('请点「预览映射」检查内容。')
  }
  mapping.onchange = () => {
    const jobs = []
    const chosen = new Set()
    for (const [i, select] of mapping.querySelectorAll('select').entries()) {
      if (!select.value) continue
      const target = select.value
      const { name, ticket } = targets.get(target)
      jobs.push({ name, target, ticket, screen: screens[i], kind: 'restore' })
      chosen.add(target)
    }
    restoreJobs = jobs
    save.disabled = !jobs.length || jobs.length !== chosen.size
    status(
      jobs.length !== chosen.size
        ? '同一窗口只能作为一个恢复目标。'
        : '将恢复 ' + jobs.length + ' 个工作台。',
    )
    confirm = false
    save.textContent = '按映射恢复'
  }
  async function inspect(collect) {
    clearMapping()
    if (!collect) {
      screens = decodeScreens(input.value)
      if (!screens) return status('无法识别该布局包，请检查版本和内容。')
    }
    status('正在查找参与备份的窗口…')
    targets = await api.find(collect)
    if (disposed) return
    if (collect) {
      const incoming = encodeScreens([...targets.values()].map((t) => t.screen))
      input.value = incoming
      screens = decodeScreens(incoming)
    }
    action('copy').disabled = action('download').disabled = false
    drawPreviews(mapping, screens, targets)
    preview.hidden = false
    status(
      (collect ? '已备份 ' : '已读取 ') +
        screens.length +
        ' 屏 · 当前可选 ' +
        targets.size +
        ' 个窗口。',
    )
  }
  async function runJobs(undo) {
    if (!undo && !confirm) {
      confirm = true
      save.textContent = '确认覆盖 ' + restoreJobs.length + ' 屏'
      status('将替换所选工作台的三个方案和切换规则。可在本次运行中撤销最近一批。')
      return
    }
    const jobs = undo ? undoJobs : restoreJobs
    const nextUndo = [],
      failures = []
    let done = 0
    const results = await Promise.all(jobs.map((job) => api.send(job.target, job)))
    if (disposed) return
    results.forEach(({ message, op }, i) => {
      const { target, name } = jobs[i]
      if (message === '完成') {
        done++
        if (!undo) nextUndo.push({ name, target, kind: 'undo', ticket: op })
      } else {
        failures.push(name + ' · ' + message)
        if (undo) nextUndo.push(jobs[i])
      }
    })
    if (undo || done) undoJobs = nextUndo
    action('undo').hidden = !undoJobs.length
    clearMapping()
    action('copy').disabled = action('download').disabled = false
    status(
      (undo ? '已撤销 ' : '已恢复 ') + done + ' / ' + jobs.length + ' 屏。' + failures.join('，'),
    )
  }
  function handle(fn) {
    if (busy || disposed) return
    busy = true
    body.inert = true
    Promise.resolve()
      .then(fn)
      .catch(() => {
        if (!disposed) status('操作未完成。请检查前台窗口、布局包格式及存储权限。')
      })
      .finally(() => {
        body.inert = false
        busy = false
      })
  }
  file.onchange = () =>
    handle(async () => {
      const picked = file.files?.[0]
      file.value = ''
      if (!picked) return
      if (picked.size > maxBytes) return status('请选择不超过 4 MiB 的 JSON 布局包。')
      const text = await picked.text()
      if (disposed) return
      input.value = text
      await inspect(false)
    })
  body.onclick = (e) => {
    const key = e.target.closest('button')?.dataset.bundleAction
    if (!key || busy || disposed) return
    if (key === 'file') return file.click()
    if (key === 'copy') {
      navigator.clipboard
        ?.writeText?.(input.value)
        ?.then(() => status('分享码已复制。'), selectText) ?? selectText()
      return
    }
    if (key === 'download') {
      const a = document.createElement('a')
      a.download = '汐屿-多屏布局.json'
      a.href = URL.createObjectURL(new Blob([input.value], { type: 'application/json' }))
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      return
    }
    if (key === 'collect' || key === 'preview') return handle(() => inspect(key === 'collect'))
    if (key === 'restore' || key === 'undo') return handle(() => runJobs(key === 'undo'))
  }
  function selectText() {
    input.focus()
    input.select()
    status('分享码已选中，按 Ctrl + C 复制。')
  }
  function dispose() {
    if (disposed) return
    disposed = true
    api.dispose()
    undoJobs = []
    window.removeEventListener('pagehide', dispose)
    panel.replaceChildren()
  }
  window.addEventListener('pagehide', dispose, { once: true })
  return dispose
}
