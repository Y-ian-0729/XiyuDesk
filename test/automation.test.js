import assert from 'node:assert/strict'
import test from 'node:test'
import { createAutomation, parseAutomation, validateRule } from '../web/automation.js'

const items = [
  { id: 'app0', name: '绘图工具' },
  { id: 'ext3', name: '世界时钟' },
]
const plan = (text) => parseAutomation(text, { items, today: '2028-02-28' })
const saved = (trigger, action, value, id = 'r') => ({
  id,
  enabled: true,
  trigger,
  action,
  ...(value !== undefined ? { value } : {}),
})
test('natural language combines desktop layout, application widgets and an installed extension without executing them', () => {
  assert.deepEqual(
    plan(
      '请帮我在右上角放一个大号天气，左下角放便签；添加网易云音乐、QQ 音乐和百度网盘；把绘图工具调成宽幅，放在右侧；添加紧凑的世界时钟',
    ),
    {
      widgets: [
        { id: 'weather', size: 'large', position: 'tr' },
        { id: 'notes', position: 'bl' },
        { id: 'netease' },
        { id: 'qq' },
        { id: 'baidu' },
        { id: 'app0', size: 'wide', position: 'r' },
        { id: 'ext3', size: 'compact' },
      ],
      rules: [],
    },
  )
  assert.deepEqual(
    plan('将网易云音乐变成小组件；把系统资源监控放到左上角，调整为标准尺寸').widgets,
    [{ id: 'netease' }, { id: 'resources', size: 'standard', position: 'tl' }],
  )
  assert.deepEqual(
    plan('日历、待办事项、墨忆速记、心情月历、时光回顾、知识卡盒、今日自测、划词讲解').widgets.map(
      (w) => w.id,
    ),
    ['calendar', 'tasks', 'moyiWrite', 'moyiMood', 'moyiReview', 'kmpCards', 'kmpReview', 'kmpAsk'],
  )
})
test('quotes isolate commands, preserve case and punctuation, and dates use calendar days', () => {
  const text = '确认 QQ Music 的 UI，A 和 B；每天 08:00 暂停音乐。'
  assert.deepEqual(
    plan('便签写上“' + text + '”；加一条明天的高优先级待办「交周报」；创建倒数日“摄影展” 30 天后'),
    {
      widgets: [
        { id: 'notes', text },
        { id: 'tasks', text: '交周报', date: '2028-02-29', priority: 'high' },
        { id: 'countdown', text: '摄影展', date: '2028-03-29' },
      ],
      rules: [],
    },
  )
  assert.deepEqual(plan('创建倒数日“元旦” 1月1日').widgets, [
    { id: 'countdown', text: '元旦', date: '2029-01-01' },
  ])
  assert.deepEqual(plan('待办“交稿”').widgets, [
    { id: 'tasks', text: '交稿', date: '2028-02-28', priority: 'medium' },
  ])
  assert.equal(plan('便签写上Hello World').widgets[0].text, 'Hello World')
  assert.equal(plan('倒数日“返校” 2028-09-01').widgets[0].date, '2028-09-01')
  assert.equal(plan('倒数日“彩排” 十四天后').widgets[0].date, '2028-03-13')
})
test('local language covers every rule trigger, including external signals and Chinese times', () => {
  const cases = [
    ['当专注开始时，播放本地音乐', 'focus.start', 'play'],
    ['专注结束后暂停音乐', 'focus.end', 'pause'],
    ['每天早上八点切换到专注方案', 'daily', 'preset', '1', '08:00'],
    ['每天晚上七点半打开世界时钟', 'daily', 'open', 'ext3', '19:30'],
    ['每天 08:15 打开日历', 'daily', 'open', 'calendar', '08:15'],
    ['每天 00:00 切换到日常模式', 'daily', 'preset', '0', '00:00'],
    ['当 DSH 任务完成时添加待办“复核 {标题}”', 'project.done', 'task', '复核 {标题}'],
    ['DSH 项目待审批时，提醒我“请核对 {标题}”', 'project.approval', 'notify', '请核对 {标题}'],
    ['日历选择日期时打开待办', 'calendar.select', 'open', 'tasks'],
    ['下载完成后提醒我“已下载 {标题}”', 'download.new', 'notify', '已下载 {标题}'],
    ['保存日记后添加便签“{日期} 写完日记”', 'diary.saved', 'note', '{日期} 写完日记'],
    ['知识卡保存后打开今日自测', 'card.saved', 'open', 'kmpReview'],
    ['歌曲结束后提醒我喝水', 'music.end', 'notify', '喝水'],
    ['当我完成一条待办时就切换到项目方案', 'task.done', 'preset', '2'],
    ['新增待办后打开绘图工具', 'task.add', 'open', 'app0'],
  ]
  for (const [input, trigger, action, value, at] of cases)
    assert.deepEqual(
      plan(input),
      {
        widgets: [],
        rules: [{ trigger, action, ...(at ? { at } : {}), ...(value ? { value } : {}) }],
      },
      input,
    )
  const combined = plan(
    '添加百度网盘；文件下载完成时，添加待办“核对 {标题}”；每天晚上八点，打开百度网盘',
  )
  assert.equal(combined.widgets.length, 1)
  assert.equal(combined.rules.length, 2)
})
test('ambiguous or unsupported instructions fail as one plan without guessing, code evaluation or session access', () => {
  for (const text of [
    null,
    '',
    ' ',
    '添加一个',
    '删除天气',
    '左下角右上角放天气',
    '小号和大号日历',
    '添加天气、天气',
    '在桌面上打开 DSH 并继续任务',
    '当DSH需要审批时自动批准',
    '任务完成后停止 DSH',
    '创建一个闹钟',
    '添加天气；运行 calc.exe',
    '每天08:00 发送消息',
    '每天99:00打开日历',
    '每天8点90分打开日历',
    '每天上午20点提醒我吃饭',
    '开始专注后播放QQ音乐',
    '开始专注后打开未安装应用',
    '新增待办时添加待办“递归”',
    '倒数日“活动”',
    '设置倒数日 2027-02-29',
    '倒数日“活动” 2028年2月30日',
    '待办“”',
    '便签“缺少结束引号',
    '待办“今天”明天后天',
    '便签“' + 'A'.repeat(501) + '”',
    '便签“\ue000”',
    '天气\u0000',
    '日历'.repeat(501),
    '今天天气如何',
  ])
    assert.throws(() => plan(text), Error, String(text))
  assert.throws(() => parseAutomation('日历', { items: [{ id: 'app2', name: '日历' }] }), /同名/)
  assert.throws(() => parseAutomation('天气', { today: '2028-99-99' }))
})
test('strict rules strip no unsupported fields, reject forged IDs and never invoke getters', () => {
  const rule = { trigger: 'daily', at: '08:30', action: 'open', value: 'app0' }
  assert.deepEqual(validateRule(rule, items), rule)
  assert.notEqual(validateRule(rule, items), rule)
  assert.equal(validateRule(rule), null)
  let touched = false
  const changed = { ...rule }
  Object.defineProperty(changed, 'action', {
    get() {
      touched = true
      return 'open'
    },
  })
  for (const candidate of [
    null,
    [],
    Object.create(rule),
    changed,
    { ...rule, at: '25:00' },
    { ...rule, at: '1:35' },
    { ...rule, trigger: 'task.done' },
    { ...rule, action: 'play' },
    { ...rule, [Symbol('extra')]: true },
    { ...rule, action: 'task', value: 'a'.repeat(101) },
    { ...rule, action: 'task', value: 'hello\nthere' },
    { ...rule, value: 'app5' },
    { ...rule, value: 'ext6' },
    { ...rule, value: 'composer' },
    { ...rule, value: '__proto__' },
    { ...rule, action: 'execute' },
    { ...rule, command: 'launch' },
    { ...rule, action: 'preset', value: 1 },
    { trigger: 'task.add', action: 'task', value: 'again' },
    { trigger: 'focus.start', action: 'notify', value: '' },
    { trigger: 'project.done', action: 'approve' },
    { trigger: 'dsh.message', action: 'play' },
  ])
    assert.equal(validateRule(candidate, items), null)
  assert.equal(touched, false)
})

test('runtime checks current bindings, prevents re-entry and duplicates, and isolates action failures', async () => {
  let installed = items
  let active = [
    saved('task.done', 'notify', '先核对'),
    saved('task.done', 'notify', '先核对', 'duplicate'),
    saved('task.done', 'open', 'app0', 'live'),
    saved('task.done', 'invoke', 'danger', 'bad'),
    { ...saved('task.done', 'play'), enabled: false },
  ]
  const calls = [],
    errors = []
  const engine = createAutomation({
    items: () => installed,
    rules: () => active,
    async run(rule, event) {
      calls.push([rule.action, event])
      assert.equal(await engine.emit('task.done', { key: 'sync recursion' }), 0)
      await Promise.resolve()
      assert.equal(
        await engine.emit('task.done', { key: 'async recursion', source: 'automation' }),
        0,
      )
      if (rule.action === 'notify') throw new Error('simulated')
    },
    onError: (error) => errors.push(error.message),
  })
  const detail = {
    key: 'evt-1',
    date: '2027-04-01',
    title: '第一行\n第二行',
    session: { token: 'private' },
  }
  assert.equal(await engine.emit('task.done', detail), 1)
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['notify', 'open'],
  )
  assert.deepEqual(errors, ['simulated'])
  assert.deepEqual(calls[1][1], {
    trigger: 'task.done',
    key: 'evt-1',
    title: '第一行 第二行',
    date: detail.date,
  })
  assert.equal(await engine.emit('task.done', detail), 0)
  installed = []
  assert.equal(await engine.emit('task.done', { key: 'evt-2' }), 0)
  assert.deepEqual(errors, ['simulated', 'simulated'])
  active = []
  assert.equal(await engine.emit('task.done', { key: 'evt-3' }), 0)
  assert.equal(calls.length, 3)
})
test('new project snapshots are baselines, subsequent transitions deliver every project once across reorder and reconnect', async () => {
  const events = []
  const engine = createAutomation({
    rules: () => [
      saved('project.done', 'task', '复核 {标题}'),
      saved('project.approval', 'notify', '审批', 'ask'),
    ],
    run: async (rule, event) => {
      await Promise.resolve()
      events.push([rule.trigger, event.title])
    },
  })
  const row = (id, done = false, approval = false) => ({ id, title: '项目' + id, done, approval })
  assert.equal(await engine.projects([row(1), row(2, true), row(3), row(4)]), 0)
  const complete = [row(3, true), row(2, true), row(4, false, true), row(1, true), row(5, true)]
  assert.equal(await engine.projects(complete), 3)
  assert.deepEqual(events, [
    ['project.done', '项目3'],
    ['project.approval', '项目4'],
    ['project.done', '项目1'],
  ])
  assert.equal(await engine.projects(complete.toReversed()), 0)
  await engine.projects(null)
  assert.equal(await engine.projects(complete), 0)
  assert.equal(await engine.projects([row(4), row(5), row(5)]), 0)
  assert.equal(await engine.projects([row(4, false, true), row(5, true)]), 1)
  assert.equal(events.length, 4)
})
test('daily schedules act once per local minute without replaying startup, resume or a clock rollback', async () => {
  const events = []
  const engine = createAutomation({
    rules: () => [{ ...saved('daily', 'open', 'calendar'), at: '08:30' }],
    run: (rule, event) => events.push([event.date, event.title]),
  })
  const at = (day, hour, minute) => new Date(2027, 1, day, hour, minute, 10)
  for (const now of [
    at(1, 8, 30),
    at(1, 8, 30),
    at(2, 8, 29),
    at(2, 8, 30),
    at(2, 8, 30),
    at(2, 8, 29),
    at(2, 8, 30),
    at(3, 8, 30),
    at(4, 8, 29),
    at(4, 8, 30),
  ])
    await engine.tick(now)
  assert.deepEqual(events, [
    ['2027-02-02', '08:30'],
    ['2027-02-04', '08:30'],
  ])
})

test('labels containing conjunctions, multiple effects, and specific software controls remain separate', () => {
  const mixed = parseAutomation(
    '右侧放阅读与摘录和日历；设置联动规则：开始专注时，自动播放本地音乐并切换到专注方案',
    { items: [{ id: 'app0', name: '阅读与摘录' }] },
  )
  assert.deepEqual(mixed, {
    widgets: [{ id: 'app0', position: 'r' }, { id: 'calendar' }],
    rules: [
      { trigger: 'focus.start', action: 'play' },
      { trigger: 'focus.start', action: 'preset', value: '1' },
    ],
  })
  assert.deepEqual(plan('把百度网盘做成一个下载小组件，网易云音乐做成播放器小组件').widgets, [
    { id: 'baidu' },
    { id: 'netease' },
  ])
  assert.deepEqual(plan('下载目录出现新文件时显示提醒“已下载 {标题}”').rules, [
    { trigger: 'download.new', action: 'notify', value: '已下载 {标题}' },
  ])
  assert.throws(() => plan('便签写上'))
})
test('reconnecting during an outstanding action drops the rest of the previous batch and re-establishes clock baseline', async () => {
  let resolve
  const events = []
  const engine = createAutomation({
    rules: () => [
      saved('project.done', 'notify', 'ok'),
      saved('project.done', 'task', 'continue', 'two'),
      { ...saved('daily', 'open', 'calendar', 'daily'), at: '08:30' },
    ],
    run: (r, e) => {
      events.push([r.action, e.title])
      return new Promise((done) => {
        resolve = done
      })
    },
  })
  const snapshot = (done) => ['one', 'two'].map((id) => ({ id, title: id, done, approval: false }))
  await engine.projects(snapshot(false))
  const batch = engine.projects(snapshot(true))
  await engine.projects(null)
  await engine.projects(snapshot(true))
  resolve()
  assert.equal(await batch, 1)
  assert.deepEqual(events, [['notify', 'one']])
  await engine.tick(new Date(2027, 1, 1, 8, 29))
  await engine.tick(null)
  assert.equal(await engine.tick(new Date(2027, 1, 1, 8, 30)), 0)
})
test('colloquial classifiers preserve widget sizing and differ from the noun 小组件', () => {
  assert.deepEqual(plan('帮我在右上角放个小日历，再加个天气小组件').widgets, [
    { id: 'calendar', size: 'compact', position: 'tr' },
    { id: 'weather' },
  ])
  assert.deepEqual(plan('当 DSH 项目完成后自动帮我加个待办“复核 {标题}”').rules, [
    { trigger: 'project.done', action: 'task', value: '复核 {标题}' },
  ])
})
