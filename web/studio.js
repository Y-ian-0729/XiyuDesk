import * as activity from './modules.js'
activity.registerCalls?.('studio')
import { createAutomation, parseAutomation, validateRule } from './automation.js'
import { templates, triggers, actions, appSlots } from './studio-state.js'
import { subscribeWorkEvents } from './work-events.js'
import { importFeature } from './modules.js'
import { installed, allowedCard } from './packs.js'
import { localDay } from './dates.js'
import { slots } from './workspace.js'

const sizes = { compact: '紧凑', standard: '标准', wide: '宽幅', large: '大号' }
const shapes = {
  auto: '默认外形',
  square: '直角',
  round: '圆角',
  pill: '胶囊形',
  circle: '圆形 1:1',
}
const fits = { auto: '自适应布局', contain: '等比显示', flow: '内容重排' }
function aspectLabel(ratio) {
  if (!ratio) return ''
  if (ratio === 'lock') return '锁定当前宽高比'
  if (ratio === 'free') return '解锁宽高比'
  // Show common proportions such as 16:9 in their familiar notation.
  for (let h = 1; h <= 100; h++) {
    const w = Math.round((ratio * h) / 10000)
    if (Math.round((w / h) * 10000) === ratio) return '宽高比 ' + w + ':' + h
  }
  return '宽高比 ' + ratio / 10000 + ':1'
}
const position = {
  tl: '左上',
  t: '顶部',
  tr: '右上',
  l: '左侧',
  c: '居中',
  r: '右侧',
  bl: '左下',
  b: '底部',
  br: '右下',
}
const examples = [
  [
    'layout',
    '调整布局与外形',
    '左下角放圆角便签，天气放到右上角并放大到 120%',
    ['designer', 'notes', 'weather'],
  ],
  ['music', '软件小组件', '添加网易云音乐、QQ音乐和百度网盘', ['software']],
  ['list', '安排明天', '加一条明天的高优先级待办“交周报”', ['tasks']],
  ['clock', '专注时听歌', '专注开始时播放本地音乐。专注结束后暂停音乐', ['focus', 'music']],
  ['model', '项目跟进', '当 DSH 任务完成时添加待办“复核 {标题}”', ['sessions', 'tasks']],
  ['calendar', '定时切换', '每天早上八点切换到专注方案'],
  ['pen', '写完日记', '保存日记后添加便签“{日期} 写完日记”', ['moyi', 'notes']],
  ['folder', '下载提醒', '下载完成后提醒我“已下载 {标题}”', ['software']],
]
// Keep saved rules structurally valid across uninstall/reinstall. Only expose
// currently available dependencies to the editor and the running engine.
const triggerPacks = {
  task: 'tasks',
  calendar: 'calendar',
  focus: 'focus',
  music: 'music',
  diary: 'moyi',
  card: 'kmp',
  download: 'software',
  project: 'sessions',
}
const actionPacks = { task: 'tasks', note: 'notes', play: 'music', pause: 'music' }
const present = (pack) => !pack || installed(pack)
const allowedTrigger = (trigger) => present(triggerPacks[trigger.split('.')[0]])
const allowedAction = (action) => present(actionPacks[action])
const allowedRule = (r) =>
  installed('studio') &&
  allowedTrigger(r.trigger) &&
  allowedAction(r.action) &&
  (r.action !== 'open' || allowedCard(r.value))
function checkPlan(widgets, rules) {
  if (!installed('studio') || widgets.some((w) => !allowedCard(w.id)) || !rules.every(allowedRule))
    throw new Error('需要的组件尚未安装，请先到组件市场安装。')
  if (!installed('designer') && widgets.some((w) => w.shape || w.fit || w.scale || w.aspect))
    throw new Error('调整外观或缩放比例需要安装专业设计器。')
}

const prompts = { task: '复核 {标题}', notify: '{标题}', note: '{日期} · {标题}' }
function makeRule(rule, enabled = true) {
  return { id: crypto.randomUUID(), enabled, ...rule }
}
function same(a, b) {
  return a.trigger === b.trigger && a.action === b.action && a.value === b.value && a.at === b.at
}
const substitute = (text, event) =>
  text.replace(/\{(标题|日期)\}/g, (_, key) => (key === '标题' ? event.title : event.date))
export function createRules({
  icon,
  esc,
  notify,
  desktop,
  prefs,
  switchPreset,
  getCanvas,
  store,
  dialog,
  $,
  body,
  show,
  run,
  message,
  native,
  currentPage,
  ensureBindings,
  placed,
}) {
  const samples = examples.filter(([, , , needs = []]) => needs.every(installed))
  const history = []
  let disposed = false,
    unsubscribe
  let draft = '',
    timer,
    queued = Promise.resolve()
  const items = () => (getCanvas()?.utilities() || []).filter((item) => allowedCard(item.id))
  const usable = (rule) =>
    allowedRule(rule) && (rule.action !== 'open' || items().some((item) => item.id === rule.value))
  const active = () =>
    disposed ? [] : store.state.rules.filter((rule) => rule.enabled && usable(rule))
  const name = (id) => items().find((w) => w.id === id)?.name || templates[id]?.name || '组件已移除'
  const ruleLabel = (r) => triggers[r.trigger] + (r.at ? ' ' + r.at : '')
  const effect = (r) =>
    actions[r.action] +
    (r.value
      ? ' · ' +
        (r.action === 'open' ? name(r.value) : r.action === 'preset' ? slots[+r.value] : r.value)
      : '')
  const detail = (r) =>
    '<span>' + esc(ruleLabel(r)) + '</span>' + icon('arrow', 15) + '<b>' + esc(effect(r)) + '</b>'
  function log(r, error = '') {
    history.unshift({
      at: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      text: ruleLabel(r) + ' → ' + actions[r.action],
      error,
    })
    if (history.length > 80) history.pop()
    if (currentPage() === 'history' && dialog.open) records()
  }
  function guarded() {
    return (
      document.hidden ||
      document.body.matches('.watching,.arranging') ||
      document.querySelector('#desktop.reading,#pop > *,dialog[open]:not(#utility-peek)') ||
      document.activeElement?.matches('textarea,[contenteditable=true],input:not([type=button])')
    )
  }
  async function perform(r, e) {
    if (
      disposed ||
      store.state.paused ||
      !usable(r) ||
      !store.state.rules.some((row) => row.id === r.id && row.enabled && same(row, r))
    )
      return
    const canvas = getCanvas()
    const text = r.value ? substitute(r.value, e) : ''
    if (r.action === 'notify') {
      const msg = text || ruleLabel(r)
      if (dialog.open) message(msg)
      else if (canvas.peek.showing) canvas.peek.hint(msg)
      else notify(msg)
    } else if (r.action === 'task' || r.action === 'note') {
      if (!text.trim() || text.length > (r.action === 'task' ? 100 : 500))
        throw new Error('替换后的标题为空或过长')
      await canvas.configure(
        { id: r.action === 'task' ? 'tasks' : 'notes', text, date: localDay() },
        'automation',
      )
    } else if (r.action === 'preset' || r.action === 'open') {
      if (guarded() || canvas.editing) throw new Error('当前有编辑或弹窗，已跳过界面切换')
      if (r.action === 'preset') {
        if (canvas.peek.showing) throw new Error('速览使用中，已保留当前布局')
        switchPreset(+r.value)
      } else if (!items().some((item) => item.id === r.value) || !canvas.peek.jump(r.value))
        throw new Error('组件不可用，请检查组件库')
    } else if (installed('music') && (r.action === 'play' || r.action === 'pause')) {
      const { localPlayback } = await importFeature('music.js')
      if (disposed) return
      await localPlayback(r.action)
    } else return
    if (!disposed) log(r)
  }
  const engine = createAutomation({
    items,
    rules: () => (store.state.paused || prefs.describe?.().leader === false ? [] : active()),
    run(rule, event) {
      const job = queued.then(() => perform(rule, event))
      queued = job.catch(() => {})
      return job
    },
    onError(error, r) {
      if (disposed) return
      log(r, error.message)
      if (!dialog.open) notify('联动未执行 · ' + error.message)
    },
  })
  function schedule() {
    if (disposed) return
    const running = active()
    const enabled = running.some((r) => r.trigger === 'daily') && !store.state.paused
    if (enabled && !timer) {
      void engine.tick()
      timer = setInterval(() => void engine.tick(), 15000)
    } else if (!enabled && timer) {
      clearInterval(timer)
      void engine.tick(null)
      timer = null
    }
    const count = running.length
    const stop = $('[data-pause]')
    stop.innerHTML =
      icon(store.state.paused ? 'play' : 'pulse', 16) +
      (store.state.paused ? '恢复联动' : '暂停全部 · ' + count)
    stop.disabled = store.locked || (!count && !store.state.paused)
    stop.title = '仅影响工作台自动化规则'
    const launch = document.getElementById('studio-open')
    if (launch) launch.dataset.active = String(count > 0 && !store.state.paused)
  }
  $('[data-pause]').onclick = () =>
    run(async () => {
      await store.change((s) => (s.paused = !s.paused))
      show(currentPage())
      message(
        store.state.paused
          ? '已暂停全部规则。现有任务保持运行。'
          : '联动已恢复。暂停期间的事件不会补执行。',
      )
    })
  async function saveRules(list) {
    checkPlan([], list)
    await store.change((s) => {
      for (const r of list) {
        if (s.rules.some((k) => same(k, r)))
          throw new Error('已有相同的规则，请在「我的联动」查看。')
        if (s.rules.length >= 64) throw new Error('最多保留 64 条规则')
        s.rules.push(makeRule(r))
      }
    })
  }
  async function pin(widgets, rules = []) {
    checkPlan(widgets, rules)
    const canvas = getCanvas()
    await ensureBindings([
      ...widgets.map((w) => w.id),
      ...rules.filter((r) => r.action === 'open').map((r) => r.value),
    ])
    if (widgets.length) {
      if (canvas.editing || document.querySelector('#desktop.reading,#pop > *'))
        throw new Error('请先返回工作台再放置组件。')
      const extra = widgets.filter((w) => w.text)
      if (extra.length > 1) throw new Error('请逐项添加带文字的内容，避免重复写入。')
      if (extra.length) await canvas.configure(extra[0], 'automation')
    }
    if (rules.length) await saveRules(rules)
    if (widgets.length) canvas.compose(widgets)
    draft = ''
    if (!widgets.length) {
      show('rules')
      message(
        store.state.paused
          ? '规则已保存，当前全部暂停。'
          : '已保存联动，从下一次符合条件的事件开始运行。',
      )
    } else placed(canvas)
  }
  // Only an explicit conversion phrase asks the installed-app catalog for a
  // match. The proposal never launches a program, even after confirmation.
  async function interpret(input) {
    try {
      return parseAutomation(input, { items: items() })
    } catch (error) {
      const phrase = input
        .trim()
        .match(
          /^(?:请)?(?:帮我)?(?:把|将)\s*[“「"]?([^。\n，；;]{1,24}?)[”」"]?\s*(?:做成|变成|转为|转换成)(?:一个|个)?(?:桌面)?(?:快捷方式|快捷入口|启动器|小?组件)[。]?$/u,
        )
      if (!phrase) throw error
      const key = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
      const lookup = key(phrase[1])
      if (!lookup) throw error
      if (!installed('software')) throw new Error('软件组件尚未安装，请先到组件市场安装。')
      if (!native || !desktop?.apps) throw new Error('请在 Windows 版匹配已安装的应用。')
      const matches = (await desktop.apps()).filter((a) => key(a.name) === lookup)
      if (matches.length !== 1)
        throw new Error(
          matches.length
            ? '有同名软件，请在「软件组件」中选择。'
            : '未找到完全匹配的应用，可在「软件组件」中搜索并绑定。',
        )
      const app = matches[0]
      const found = Object.entries(store.state.bindings).find(([, b]) => b.app === app.id)
      if (found) return { widgets: [{ id: found[0] }], rules: [] }
      const id = appSlots.find((id) => !store.state.bindings[id])
      if (!id) throw new Error('自建软件组件已满，请先移除一个。')
      return {
        widgets: [{ id }],
        rules: [],
        binding: { name: app.name.trim().slice(0, 24), kind: 'launcher', app: app.id },
      }
    }
  }
  function composer(...args) {
    return activity.measuring ? activity.measure('studio', composerNow, args) : composerNow(...args)
  }
  function composerNow() {
    body.innerHTML =
      '<h2>今天想怎样安排桌面？</h2><p>用中文描述' +
      (installed('designer') ? '位置、外形、缩放比例' : '位置、尺寸') +
      '或联动条件。预览后由你确认。</p><div class="st-ask"><textarea aria-label="描述桌面需求" maxlength="1000" placeholder="' +
      (installed('designer') && installed('tasks') && installed('calendar')
        ? '例如，待办改成宽屏 16:9，日历切换为自适应布局'
        : '例如，每天早上八点切换到专注方案') +
      '"></textarea><div><small>' +
      icon('lock', 14) +
      ' 本地解析　·　Ctrl + Enter</small><button class="hot" data-parse>' +
      icon('spark', 17) +
      ' 预览方案</button></div></div>' +
      '<div data-plan hidden></div><div class="st-examples"><h3>从这些用法开始</h3><div>' +
      samples
        .map(
          ([glyph, title, text], i) =>
            '<button data-example="' +
            i +
            '"><b>' +
            icon(glyph, 17) +
            title +
            '</b><small>' +
            esc(text) +
            '</small></button>',
        )
        .join('') +
      '</div></div>'
    const field = $('textarea'),
      result = $('[data-plan]'),
      suggest = $('.st-examples')
    const invalidate = () => {
      result.hidden = true
      result.replaceChildren()
      suggest.hidden = false
      draft = field.value
      message('')
    }
    field.value = draft
    field.oninput = invalidate
    field.onkeydown = (e) => {
      if (!e.isComposing && e.ctrlKey && e.key === 'Enter') {
        e.preventDefault()
        $('[data-parse]').click()
      }
    }
    suggest.onclick = (e) => {
      const key = e.target.closest('[data-example]')?.dataset.example
      if (key !== undefined) {
        field.value = samples[key][2]
        invalidate()
        field.focus()
        $('[data-parse]').click()
      }
    }
    $('[data-parse]').onclick = () =>
      run(async () => {
        invalidate()
        const snapshot = field.value
        const { widgets, rules, binding } = await interpret(snapshot)
        if (!field.isConnected || field.value !== snapshot) return
        checkPlan(widgets, rules)
        if (widgets.filter((w) => w.text).length > 1)
          throw new Error('带内容的待办、便签或倒数日请分次添加。')
        if (
          rules.some((r, i) => [...store.state.rules, ...rules.slice(0, i)].some((k) => same(k, r)))
        )
          throw new Error('已有相同规则，请检查「我的联动」。')
        if (rules.length + store.state.rules.length > 64)
          throw new Error('最多保留 64 条联动规则。')
        result.hidden = false
        suggest.hidden = true
        result.innerHTML =
          '<h3>确认这次调整</h3>' +
          widgets
            .map((w) => {
              const detail = [
                sizes[w.size],
                position[w.position],
                shapes[w.shape],
                aspectLabel(w.aspect),
                w.scale && '等比缩放至 ' + w.scale + '%',
                fits[w.fit],
                w.date,
                { high: '高优先级', medium: '中优先级', low: '低优先级' }[w.priority],
                w.text && (w.id === 'notes' ? '追加 · ' : '新增 · ') + w.text,
              ]
                .filter(Boolean)
                .join('　')
              return (
                '<div class="st-plan">' +
                icon('layout', 17) +
                '<b>' +
                esc(binding?.name || name(w.id)) +
                '</b><span>' +
                esc(detail || '放到当前页面') +
                '</span></div>'
              )
            })
            .join('') +
          rules.map((r) => '<div class="st-plan">' + detail(r) + '</div>').join('') +
          '<p>' +
          esc(
            binding
              ? '为已安装的应用创建启动入口。点击组件中的「打开应用」才会启动软件，可在软件组件中改为媒体、下载或自研接口。'
              : caution(widgets, rules),
          ) +
          '</p><div class="st-line"><button data-reset>返回修改</button><button class="hot" data-apply>确认应用 ' +
          icon('arrow', 16) +
          '</button></div>'
        $('[data-reset]').onclick = () => {
          invalidate()
          field.focus()
        }
        $('[data-apply]').onclick = () =>
          run(async () => {
            if (field.value !== snapshot) throw new Error('内容已变化，请重新预览。')
            checkPlan(widgets, rules)
            if (binding) await store.change((s) => (s.bindings[widgets[0].id] = binding))
            await pin(widgets, rules)
          })
        message('确认前不会改动桌面或添加规则。')
        result.scrollIntoView({ block: 'nearest' })
      })
  }
  function caution(widgets, rules) {
    const list = []
    if (widgets.some((w) => w.scale || w.aspect || w.shape))
      list.push('按可用空间调整本页布局，实际尺寸与比例受组件最小尺寸和桌面边界限制。')
    else if (widgets.length) list.push('按可用空间调整本页布局。')
    if (widgets.some((w) => templates[w.id]))
      list.push('软件组件会保留在组件库中。播放器需提供系统媒体会话，下载目录需手动授权。')
    if (rules.some((r) => r.trigger.startsWith('project.')))
      list.push('只跟随你已开启的 DSH 同步，不自动连接或提交操作。')
    if (rules.some((r) => r.trigger === 'download.new'))
      list.push('仅观察可见组件的授权目录，以文件名及大小判断。')
    if (
      installed('moyi') &&
      (widgets.some((w) => w.id === 'tasks' && w.text) || rules.some((r) => r.action === 'task'))
    )
      list.push('已关联墨忆时，待办也会同步。')
    if (rules.some((r) => r.action === 'play')) list.push('仅播放汐屿本地列表，可能发出声音。')
    return list.join('') || '仅在工作台运行期间响应新事件。'
  }
  function records() {
    body.innerHTML =
      '<div class="st-heading"><div><h2>运行记录</h2><p>仅保留本次启动的最近 80 项，不记录项目名和个人正文。</p></div><button data-clear>清空记录</button></div>' +
      (history.length
        ? history
            .map(
              (h) =>
                '<div class="st-record"><small>' +
                esc(h.at) +
                '</small><b>' +
                esc(h.text) +
                '</b><span ' +
                (h.error ? 'class="st-error"' : '') +
                '>' +
                esc(h.error || '已执行') +
                '</span></div>',
            )
            .join('')
        : '<div class="st-blank">暂无记录。规则触发后，执行结果会出现在这里。</div>')
    $('[data-clear]').onclick = () => {
      history.length = 0
      records()
    }
  }
  function rules(...args) {
    return activity.measuring ? activity.measure('studio', rulesNow, args) : rulesNow(...args)
  }
  function rulesNow() {
    body.innerHTML =
      '<div class="st-heading"><div><h2>我的联动</h2><p>选择一个触发条件，再指定工作台要做的事。</p></div><button data-new class="hot">' +
      icon('plus', 16) +
      ' 新建规则</button></div>' +
      (store.state.rules.length
        ? store.state.rules
            .map(
              (r) =>
                '<article class="st-rule" data-id="' +
                r.id +
                '"><div class="st-flow">' +
                detail(r) +
                '</div><footer>' +
                '<button role="switch" aria-label="启用规则" aria-checked="' +
                r.enabled +
                '" data-toggle><i></i>' +
                (r.enabled ? '已启用' : '已禁用') +
                '</button><span class="st-fill"></span><button data-edit>编辑</button><button data-remove>删除</button></footer></article>',
            )
            .join('')
        : '<div class="st-blank">' +
          icon('exchange', 32) +
          '<h3>还没有联动规则</h3><p>例如，每天早上 8 点提醒你开始工作。</p><button data-first>从示例创建</button></div>') +
      '<p class="st-help">定时规则只在工作台运行时触发。DSH 状态来自已开启的同步，启动和重连时跳过历史事件。打开组件和切换方案会避开输入中的窗口。</p>'
    $('[data-new]').onclick = () => builder()
    if ($('[data-first]'))
      $('[data-first]').onclick = () =>
        builder(
          installed('calendar')
            ? { trigger: 'daily', at: '08:00', action: 'open', value: 'calendar' }
            : { trigger: 'daily', at: '08:00', action: 'notify', value: '开始工作' },
        )
    for (const row of body.querySelectorAll('[data-id]')) {
      const id = row.dataset.id,
        rule = store.state.rules.find((r) => r.id === id)
      if (!usable(rule)) {
        const toggle = row.querySelector('[data-toggle]')
        toggle.disabled = true
        toggle.setAttribute('aria-checked', 'false')
        toggle.textContent = '所需组件未安装'
        row.querySelector('[data-edit]').disabled = true
      } else {
        row.querySelector('[data-edit]').onclick = () => builder(rule)
        row.querySelector('[data-toggle]').onclick = () =>
          run(async () => {
            await store.change((s) => (s.rules.find((r) => r.id === id).enabled = !rule.enabled))
            rules()
            message(rule.enabled ? '已停用这条规则。' : '已启用这条规则。')
          })
      }
      const remove = row.querySelector('[data-remove]')
      remove.onclick = () => {
        if (!remove.dataset.armed) {
          remove.dataset.armed = '1'
          remove.textContent = '确认删除'
          return
        }
        run(async () => {
          await store.change((s) => (s.rules = s.rules.filter((r) => r.id !== id)))
          rules()
          message('已删除规则。')
        })
      }
    }
  }
  function builder(
    rule = installed('focus')
      ? { trigger: 'focus.end', action: 'notify', value: '专注完成，起来活动一下' }
      : { trigger: 'daily', at: '08:00', action: 'notify', value: '开始工作' },
  ) {
    const option = ([k, v]) => '<option value="' + esc(k) + '">' + esc(v) + '</option>'
    body.innerHTML =
      '<button data-back>' +
      icon('back', 15) +
      ' 我的联动</button><div class="st-heading"><h2>' +
      (rule.id ? '编辑规则' : '新建规则') +
      '</h2></div>' +
      '<form class="st-form"><div class="st-flow-form"><label>当<select name="trigger">' +
      Object.entries(triggers)
        .filter(([key]) => allowedTrigger(key))
        .map(option)
        .join('') +
      '</select></label>' +
      icon('arrow', 22) +
      '<label>就<select name="action">' +
      Object.entries(actions)
        .filter(([key]) => allowedAction(key) && (key !== 'open' || items().length))
        .map(option)
        .join('') +
      '</select></label></div><label data-time>触发时间<input type="time" name="at" value="08:00" required></label><div data-params></div><p data-policy></p><div data-simulation hidden></div><div class="st-line"><button type="button" data-dry>模拟预览</button><button class="hot" type="submit">保存规则</button></div></form>'
    $('[data-back]').onclick = rules
    const form = $('form'),
      trigger = $('[name=trigger]'),
      action = $('[name=action]'),
      at = $('[name=at]'),
      sim = $('[data-simulation]')
    trigger.value = rule.trigger
    action.value = rule.action
    at.value = rule.at || '08:00'
    const values = { [rule.action]: rule.value }
    function update() {
      const k = action.value
      const field = $('[data-params]')
      const list =
        k === 'preset'
          ? Object.entries(slots)
          : k === 'open'
            ? items().map((p) => [p.id, p.name])
            : null
      field.innerHTML = list
        ? '<label>选择目标<select name="value" required>' +
          list.map(option).join('') +
          '</select></label>'
        : prompts[k]
          ? '<label>内容<input name="value" maxlength="' +
            { task: 100, note: 500, notify: 160 }[k] +
            '" required autocomplete="off"></label><small>可插入 {标题} 和 {日期}，例如「复核 {标题}」。</small>'
          : ''
      if (field.firstElementChild) {
        const target = $('[name=value]')
        if (values[k] != null) target.value = values[k]
        else if (!list) target.value = prompts[k]
        target.oninput = () => (values[k] = target.value)
      }
      policy()
    }
    function policy() {
      at.disabled = $('[data-time]').hidden = trigger.value !== 'daily'
      $('[data-policy]').textContent = caution(
        [],
        [{ trigger: trigger.value, action: action.value }],
      )
      sim.hidden = true
    }
    function collect() {
      const input = { trigger: trigger.value, action: action.value }
      if (!at.disabled) input.at = at.value
      const x = $('[name=value]')
      if (x) input.value = x.value.trim()
      const r = validateRule(input, items())
      if (!r) throw new Error('请核对内容及时间。新增待办不能再触发添加待办。')
      checkPlan([], [r])
      return r
    }
    trigger.onchange = policy
    action.onchange = update
    form.oninput = () => {
      sim.hidden = true
      message('')
    }
    update()
    $('[data-dry]').onclick = () =>
      run(() => {
        const r = collect()
        if (r.value) r.value = substitute(r.value, { title: '示例项目', date: localDay() })
        sim.innerHTML = '<div class="st-plan">' + detail(r) + '</div>'
        sim.hidden = false
        message('仅模拟规则，不写入数据、不播放音乐。')
      })
    form.onsubmit = (e) => {
      e.preventDefault()
      run(async () => {
        const r = collect()
        if (rule.id) {
          await store.change((s) => {
            if (s.rules.some((k) => k.id !== rule.id && same(k, r)))
              throw new Error('已存在相同联动')
            s.rules = s.rules.map((row) =>
              row.id === rule.id ? { id: rule.id, enabled: rule.enabled, ...r } : row,
            )
          })
        } else await saveRules([r])
        rules()
        message('规则已保存。' + (store.state.paused ? '所有规则当前已暂停。' : ''))
      })
    }
  }
  function start() {
    if (disposed || unsubscribe) return
    schedule()
    unsubscribe = subscribeWorkEvents((trigger, e) =>
      trigger === 'projects' ? engine.projects(e) : engine.emit(trigger, e),
    )
  }
  return {
    start,
    async dispose() {
      if (disposed) return
      disposed = true
      unsubscribe?.()
      clearInterval(timer)
      timer = null
      void engine.projects(null)
      const launch = document.getElementById('studio-open')
      if (launch) delete launch.dataset.active
      await queued
    },
    schedule,
    render(page) {
      if (page === 'compose') composer()
      else if (page === 'rules') rules()
      else if (page === 'history') records()
    },
  }
}
