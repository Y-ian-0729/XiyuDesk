import * as activity from './modules.js'
activity.registerCalls?.('translation')
import { sheet } from './modules.js'
import { translatable, unsafeText, tutorSettings, official } from './tutor-text.js'
import { canSync, sessionKey } from './desktop.js'

const key = document.querySelector('meta[name=xiyu-tutor]')?.content
const failures = {
  busy: '独立模型正忙，请稍后重试。',
  auth: '模型鉴权失败，请检查独立模型密钥。',
  limit: '模型请求受限，请稍后重试。',
  invalid: '选文、追问或上下文含疑似凭证或超出长度限制，请检查。',
  timeout: '独立模型响应超时，请重试。',
  provider: '模型未返回完整回答，请检查模型地址、网络或输出长度。',
  access: '工作台连接已失效，请重新打开工作台。',
  settings:
    '请检查模型 ID 和 API 基址。云端需要 HTTPS 地址和密钥，请勿包含 /chat/completions、查询参数或凭证。',
  stale: '独立模型连接已变化，请关闭面板后重新确认。',
}

async function post(body, signal, setupToken) {
  const response = await fetch('/api/tutor', {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      'x-xiyu-tutor': key,
      ...(setupToken ? { 'x-xiyu-setup': setupToken } : {}),
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error((await response.json()).error)
  return response
}

async function configure(settings, signal) {
  if (!canSync || current?.on) throw new Error('busy')
  const token = await sessionKey()
  if (!token || signal.aborted) throw new Error('access')
  return (await post({ action: 'configure', ...settings }, signal, token)).json()
}

function wizard(container, signal) {
  container.hidden = false
  container.innerHTML =
    '<div class="tu-presets"><button data-local>本机模型</button><button data-cloud>DeepSeek</button><button data-other>其他兼容服务</button></div>' +
    '<label>API 基址<input type="url" maxlength="1024" spellcheck="false" autocomplete="off" data-base placeholder="https://…/v1"></label>' +
    '<label>模型 ID<input maxlength="160" spellcheck="false" autocomplete="off" data-model placeholder="服务中可用的模型名称"></label>' +
    '<label>密钥 · 本机可选<input type="password" maxlength="4096" autocomplete="off" data-secret placeholder="仅用于本次启动"></label>' +
    '<small>请使用可信的服务。配置只保存在内存中，完全退出汐屿后清除。此步仅检查格式，不会发送选文或联系模型。</small>' +
    '<div class="tu-warning" role="status"></div>' +
    '<div class="km-actions"><button class="km-main" data-configure>应用本次配置</button></div>'
  const get = (s) => container.querySelector(s)
  const base = get('[data-base]')
  const model = get('[data-model]')
  const secret = get('[data-secret]')
  const warning = get('.tu-warning')
  const clear = () => {
    secret.value = ''
    warning.textContent = ''
  }
  base.oninput = model.oninput = clear
  function choose(address, name) {
    clear()
    base.value = address
    model.value = name
    const selected =
      address === official ? '[data-cloud]' : address ? '[data-local]' : '[data-other]'
    for (const preset of container.querySelectorAll('.tu-presets button'))
      preset.setAttribute('aria-pressed', String(preset.matches(selected)))
    ;(name ? secret : address ? model : base).focus()
  }
  get('[data-local]').onclick = () => choose('http://127.0.0.1:11434/v1', '')
  get('[data-cloud]').onclick = () => choose(official, 'deepseek-flash')
  get('[data-other]').onclick = () => choose('', '')
  get('[data-local]').click()
  return new Promise((resolve) => {
    signal.addEventListener(
      'abort',
      () => {
        clear()
        resolve(null)
      },
      { once: true },
    )
    get('[data-configure]').onclick = async () => {
      const data = tutorSettings({
        baseURL: base.value.trim(),
        model: model.value.trim(),
        apiKey: secret.value.trim(),
      })
      if (!data) {
        warning.textContent = failures.settings
        return
      }
      clear()
      container.inert = true
      try {
        const info = await configure(data, signal)
        container.hidden = true
        container.replaceChildren()
        resolve(info)
      } catch (error) {
        warning.textContent = failures[error.message] || failures.access
      } finally {
        container.inert = false
      }
    }
  })
}

async function answer(body, signal, chunk) {
  const response = await post(body, signal)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw new Error('provider')
      const lines = (pending + value).split('\n')
      pending = lines.pop()
      for (const line of lines) {
        const event = JSON.parse(line)
        if (event.done) return
        if (event.error) throw new Error(event.error)
        chunk(event.text)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function panel(title, body) {
  const dialog = document.createElement('dialog')
  dialog.className = 'km-dialog tutor-dialog'
  dialog.setAttribute('aria-label', title)
  dialog.innerHTML =
    '<div class="km-head"><h2></h2><button data-dismiss aria-label="关闭独立模型面板">关闭</button></div>' +
    '<div class="tu-provider"><div class="tu-model">正在读取独立模型配置…</div><button data-forget-model hidden>清除并更换</button></div>' +
    '<div class="tu-wizard" hidden></div>' +
    '<div class="tu-setup" hidden>尚未配置独立模型。可在启动汐屿前设置以下环境变量，再重新打开工作台。' +
    '<p>本机模型示例</p><code>XIYU_TUTOR_BASE_URL=http://127.0.0.1:11434/v1<br>XIYU_TUTOR_MODEL=本机已安装的模型名称</code>' +
    '<p>云端模型</p>设置 XIYU_TUTOR_API_KEY 使用默认 DeepSeek 服务，或同时指定兼容的 HTTPS 地址和模型。请勿把密钥填入选文或聊天框。' +
    '<p>使用独立网页版或 Windows 桌面版，无需开启 DSH 会话。</p></div>' +
    '<div class="tu-content">' +
    body +
    '</div>' +
    '<div class="tu-status" role="status"></div>'
  const find = (s) => dialog.querySelector(s)
  find('h2').textContent = title
  const lifetime = new AbortController()
  dialog.onkeydown = (event) => event.stopPropagation()
  dialog.onclose = () => {
    lifetime.abort()
    dialog.remove()
  }
  find('[data-dismiss]').onclick = () => dialog.close()
  document.body.append(dialog)
  dialog.showModal()

  // Inspect only local configuration. No provider traffic until consent.
  async function ready(reopen) {
    if (!key) {
      find('.tu-model').textContent = '独立模型未连接'
      find('.tu-setup').hidden = false
      return false
    }
    try {
      let info = await (await post({ action: 'info' }, lifetime.signal)).json()
      if (!dialog.open) return null
      if (info.setup) {
        if (!canSync) {
          find('.tu-model').textContent = '请在汐屿 Windows 桌面窗口中设置独立模型。'
          return null
        }
        find('.tu-model').textContent = '首次连接独立模型'
        find('.tu-content').hidden = true
        info = await wizard(find('.tu-wizard'), lifetime.signal)
        if (!info || !dialog.open) return null
        find('.tu-content').hidden = false
      }
      const { host, model, local, version } = info
      find('.tu-model').textContent = (local ? '本机' : '云端') + '  /  ' + model + '  ·  ' + host
      if (version && canSync) {
        const reset = find('[data-forget-model]')
        reset.hidden = false
        reset.disabled = !!current?.on
        reset.title = reset.disabled ? '请先关闭实时翻译' : '清除此临时连接和密钥，重新设置独立模型'
        reset.onclick = async () => {
          dialog.inert = true
          try {
            await configure({ clear: true, version }, lifetime.signal)
            if (dialog.open) {
              dialog.close()
              void reopen()
            }
          } catch (error) {
            find('.tu-status').textContent = failures[error.message] || failures.access
          } finally {
            dialog.inert = false
          }
        }
      }
      return info
    } catch {
      find('.tu-model').textContent = failures.access
      return false
    }
  }
  return { dialog, find, lifetime, ready }
}

export async function openTutor({ text, mode, openCard }) {
  const { dialog, find, lifetime, ready } = panel(
    mode === '讲解' ? '独立讲解' : '独立讲解 · ' + mode,
    '<div class="tu-excerpt"></div>' +
      '<small>发送上方选文给此模型，追问会附上最近 3 轮独立讲解。可能产生费用，请先移除敏感内容。不会操作 DSH 会话。</small>' +
      '<div class="tu-answers" tabindex="0" aria-label="独立回答" hidden></div>' +
      '<textarea rows="2" maxlength="1000" placeholder="继续追问…  Ctrl + Enter 发送" aria-label="追问" hidden></textarea>' +
      '<div class="km-actions"><button data-tutor-save hidden>存为知识卡</button>' +
      '<button data-tutor-stop hidden>停止讲解</button><button class="km-main" data-tutor-submit disabled>发送并讲解</button></div>',
  )
  const excerpt = text.trim()
  find('.tu-excerpt').textContent = excerpt
  const status = find('.tu-status')
  const log = find('.tu-answers')
  const question = find('textarea')
  const submit = find('[data-tutor-submit]')
  const save = find('[data-tutor-save]')
  const stop = find('[data-tutor-stop]')
  const info = await ready(() => openTutor({ text, mode, openCard }))
  if (!info || !dialog.open) return
  if (unsafeText(excerpt) || !excerpt || excerpt.length > 6000) {
    status.textContent = '请返回修改选文，移除疑似密钥等敏感内容，长度需在 1 至 6000 字之间。'
    return
  }
  let pending, latest
  const history = []
  const refresh = () => {
    stop.hidden = !pending
    question.hidden = !history.length
    question.disabled = !!pending
    submit.hidden = !!pending
    submit.textContent = history.length ? '发送追问' : '发送并' + mode
    submit.disabled = !!history.length && !question.value.trim()
    save.hidden = !openCard || !!pending || !latest
    if (info.version) find('[data-forget-model]').disabled = !!pending || !!latest || !!current?.on
  }
  question.oninput = refresh
  question.onkeydown = (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault()
      if (!event.repeat) submit.click()
    }
  }
  save.onclick = () => {
    if (!openCard) return
    dialog.close()
    openCard({
      question: (latest.question || mode + ' · ' + excerpt).slice(0, 512),
      answer: latest.answer,
      source: '独立讲解 · ' + excerpt.slice(0, 3900),
    })
  }
  stop.onclick = () => pending?.abort()
  lifetime.signal.addEventListener('abort', () => pending?.abort())
  submit.onclick = async () => {
    if (pending) return
    const next = question.value.trim()
    if (unsafeText(next)) {
      status.textContent = '追问含疑似凭证，请修改后再发送。'
      return
    }
    pending = new AbortController()
    refresh()
    status.textContent = '正在生成…'
    const turn = document.createElement('div')
    turn.innerHTML = '<strong></strong><div></div>'
    turn.querySelector('strong').textContent = next || mode
    log.hidden = false
    log.append(turn)
    log.scrollTop = log.scrollHeight
    const output = turn.lastElementChild
    let response = ''
    try {
      await answer(
        { action: 'explain', mode, text: excerpt, history, question: next, version: info.version },
        pending.signal,
        (text) => {
          const bottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 8
          response += text
          output.textContent = response
          if (bottom) log.scrollTop = log.scrollHeight
        },
      )
      latest = { question: next, answer: response }
      history.push({ question: next, answer: response.slice(0, 3000) })
      if (history.length > 3) history.shift()
      if (log.children.length > 12) log.firstElementChild.remove()
      question.value = ''
      status.textContent = '回答仅在本次面板保留，可将最新一轮存为知识卡。'
    } catch (error) {
      turn.remove()
      status.textContent = pending.signal.aborted
        ? '已停止本次讲解。'
        : failures[error.message] || failures.provider
    } finally {
      pending = null
      log.hidden = !history.length
      refresh()
      if (dialog.open) (history.length ? question : submit).focus()
    }
  }
  refresh()
  submit.focus()
}

// A grant belongs only to the currently open detail view. Neither rows,
// answers nor the grant are written to a project, browser store or DSH.
let current

function markButton(view) {
  const button = view.button
  if (!button) return
  button.setAttribute('aria-pressed', String(view.on))
  button.title = view.on ? '关闭实时翻译并清除译文' : '实时翻译'
  button.setAttribute('aria-label', button.title)
}

function disable(view) {
  view.on = false
  view.prompt?.close()
  view.controller?.abort()
  view.queue.length = 0
  view.results.clear()
  view.seen.clear()
  view.nodes.clear()
  view.log.querySelectorAll('.tu-translation').forEach((node) => node.remove())
  view.log.querySelectorAll('.speech[hidden]').forEach((node) => (node.hidden = false))
  markButton(view)
}

export function stopTranslation() {
  if (!current) return
  disable(current)
  current = null
}

function eligible(row) {
  return (row?.[1] === 'ai' || row?.[1] === 'answer') && translatable(row[3])
}
const signature = (row) => JSON.stringify([row[0], row[2], row[3]])

function paintResult(...args) {
  return activity.measuring
    ? activity.measure('translation', paintResultNow, args)
    : paintResultNow(...args)
}
function paintResultNow(view, node, item) {
  const original = node.querySelector('.speech')
  let box = node.querySelector('.tu-translation')
  if (!box) {
    box = document.createElement('div')
    box.className = 'tu-translation'
    box.innerHTML = '<div><strong></strong><button></button></div><p></p>'
    original.after(box)
  }
  const action = box.querySelector('button')
  action.onclick = (event) => {
    event.stopPropagation()
    if (item.error) {
      if (!view.on || view.controller) return
      item.error = false
      item.text = ''
      view.queue.push(item)
      void processQueue(view)
    } else {
      item.hide = !item.hide
      paintResult(view, node, item)
    }
  }
  original.hidden = !!item.hide
  box.querySelector('strong').textContent = item.error ? '翻译失败' : '简体中文'
  action.textContent = item.error ? '重试' : item.hide ? '显示原文' : '隐藏原文'
  box.querySelector('p').textContent = item.text || '翻译中…'
}

function updateResult(view, item) {
  if (!view.on || current !== view) return
  const log = view.log
  const bottom = log.scrollHeight - log.clientHeight - log.scrollTop < 4
  const node = view.nodes.get(item.id)
  if (node) paintResult(view, node, item)
  if (bottom) log.scrollTop = log.scrollHeight
}

async function processQueue(view) {
  if (view.controller) return
  view.controller = new AbortController()
  const signal = view.controller.signal
  try {
    while (view.queue.length && !signal.aborted) {
      const item = view.queue.shift()
      view.results.set(item.id, item)
      if (view.results.size > 60) view.results.delete(view.results.keys().next().value)
      updateResult(view, item)
      let frame
      try {
        await answer(
          { action: 'translate', text: item.source, version: view.version },
          signal,
          (text) => {
            item.text += text
            if (!frame)
              frame = requestAnimationFrame(() => {
                frame = null
                if (!signal.aborted) updateResult(view, item)
              })
          },
        )
      } catch (error) {
        if (signal.aborted) return
        item.hide = false
        item.error = true
        item.text = failures[error.message] || failures.provider
        view.queue.length = 0
        view.notify('本轮翻译已暂停。' + item.text)
      } finally {
        cancelAnimationFrame(frame)
      }
      if (!signal.aborted) updateResult(view, item)
    }
  } finally {
    view.controller = null
  }
}

function collect(...args) {
  return activity.measuring
    ? activity.measure('translation', collectNow, args)
    : collectNow(...args)
}
function collectNow(view, initial = false, includeRecent = false) {
  // Index only after opt-in. Keep older filtered rows out of subsequent batches.
  const visible = new Map()
  for (const node of view.log.querySelectorAll('.ai8[data-row]'))
    visible.set(Number(node.dataset.row), node)
  view.nodes.clear()
  const seen = new Map()
  const candidates = []
  const queued = new Set()
  let pos = 0
  for (const [index, row] of view.rows.entries()) {
    const included = view.filtered ? view.filtered[pos] === index : visible.has(index)
    if (included) pos++
    if (!eligible(row)) continue
    // Index the existing string rather than retaining JSON copies of every
    // translated or filtered message in a long transcript.
    const key = row[0] + '/' + row[2]
    if (seen.get(row[3])?.has(key)) continue
    if (!seen.has(row[3])) seen.set(row[3], new Set())
    seen.get(row[3]).add(key)
    if (!included) continue
    const id = signature(row)
    const node = visible.get(index)
    const result = view.results.get(id)
    if (node) {
      view.nodes.set(id, node)
      if (result) paintResult(view, node, result)
    }
    if (view.queue.length && view.queue.some((item) => item.id === id)) queued.add(id)
    if (!result && (includeRecent || (!initial && !view.seen.get(row[3])?.has(key)))) {
      if (includeRecent && candidates.length === 5) candidates.shift()
      if (candidates.length < 20) candidates.push({ id, source: row[3], text: '' })
    }
  }
  view.seen = seen
  view.queue = view.queue.filter((item) => queued.has(item.id))
  view.queue.push(...candidates.slice(0, 20 - view.queue.length))
  if (view.queue.length) void processQueue(view)
}

async function confirmTranslation(view) {
  try {
    await sheet('kmp')
  } catch {
    return view.notify('无法加载翻译面板，请重试。')
  }
  if (view !== current || document.querySelector('dialog[open]')) return
  const { dialog, find, ready } = panel(
    '实时翻译',
    '<strong class="tu-project"></strong>' +
      '<p>自动将本项目详情中新增的助手英文正文发送给此模型。译文与原文对照显示，离开详情页或关闭翻译即清空。</p>' +
      '<small>跳过你的消息、工具记录、代码块及疑似凭证。筛选可能遗漏敏感内容，请仅在适合分享的项目中开启。模型服务可能收费。</small>' +
      '<label class="tu-check"><input type="checkbox">同时翻译当前列表最近 5 条符合条件的消息</label>' +
      '<div class="km-actions"><button class="km-main" data-tutor-enable disabled>开启翻译</button></div>',
  )
  view.prompt = dialog
  find('.tu-project').textContent = view.project.title
  const info = await ready(() => confirmTranslation(view))
  if (!info || !dialog.open || view !== current) return
  const enable = find('[data-tutor-enable]')
  enable.disabled = false
  enable.onclick = () => {
    if (view !== current) return
    dialog.close()
    view.version = info.version
    view.on = true
    markButton(view)
    collect(view, true, find('input').checked)
    view.notify('实时翻译已开启，仅作用于本项目详情。')
  }
}

export function paintTranslation(...args) {
  return activity.measuring
    ? activity.measure('translation', paintTranslationNow, args)
    : paintTranslationNow(...args)
}
function paintTranslationNow(project, log, rows, notify, filtered, moved = false) {
  // Moving the virtual window never sends old content for translation and
  // never cancels an in-flight reply that moved off screen.
  if (moved) {
    if (current?.log !== log || !current.on) return
    current.nodes.clear()
    for (const node of log.querySelectorAll('.ai8[data-row]')) {
      const row = rows[Number(node.dataset.row)]
      if (!eligible(row)) continue
      const id = signature(row)
      current.nodes.set(id, node)
      const result = current.results.get(id)
      if (result) paintResult(current, node, result)
    }
    return
  }
  if (current?.project !== project || (project.synced && !project.detailVersion)) stopTranslation()
  current ??= {
    project,
    on: false,
    queue: [],
    seen: new Map(),
    results: new Map(),
    nodes: new Map(),
    notify,
  }
  const view = current
  view.log = log
  view.rows = rows
  view.filtered = filtered
  const tools = log.closest('.threadCore').querySelector('.convoHead .buttons8')
  let button = tools.querySelector('[data-tutor-translate]')
  if (!button) {
    button = document.createElement('button')
    button.className = 'streamTool'
    button.dataset.tutorTranslate = ''
    button.textContent = '译'
    tools.prepend(button)
  }
  view.button = button
  button.disabled = !!(project.synced && !project.detailVersion)
  button.onclick = (event) => {
    event.stopPropagation()
    if (view.on) disable(view)
    else void confirmTranslation(view)
  }
  markButton(view)
  if (view.on) collect(view)
}
