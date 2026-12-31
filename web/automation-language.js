import { validDay } from './moyi-data.js'

// The local interpreter returns a reviewable plan. Only installed utility slots
// can be referenced by name. Aliases are compared literally, never as regexes.
const aliases = {
  calendar: ['日历', '日程表', '月历'],
  tasks: ['待办事项', '待办清单', '任务清单', '待办', '待办列表'],
  notes: ['桌面便签', '便签', '便笺', '便利贴', '备忘录'],
  resources: [
    '系统资源监控',
    '系统资源',
    '系统监控',
    '资源监控',
    '性能监控',
    'CPU监控',
    '电脑监控',
  ],
  weather: ['天气预报', '天气'],
  countdown: ['倒数日', '倒计时', '纪念日'],
  moyiWrite: ['墨忆日记', '墨忆速记', '墨忆', '写日记', '日记'],
  moyiMood: ['心情月历', '心情日历'],
  moyiReview: ['时光回顾', '日记回顾'],
  kmpCards: ['KMP知识卡盒', 'KMP知识卡', '知识卡盒', '知识卡片', '知识卡', '卡片库'],
  kmpReview: ['KMP今日自测', 'KMP自测', '今日自测', '复习计划'],
  kmpAsk: ['KMP划词讲解', '划词讲解', '独立讲解', '哪里不会点哪里'],
  netease: ['网易云音乐播放器', '网易云播放器', '网易云音乐', '网易云'],
  qq: ['QQ音乐播放器', 'QQ音乐', 'QQMusic'],
  baidu: ['百度网盘下载管理', '百度网盘下载', '百度网盘', '百度云盘', '百度云下载'],
}
const normalize = (s) => s.normalize('NFKC').replace(/\s+/gu, '').toLowerCase()
const fail = (message) => {
  throw new Error(message)
}
const slot = (id) => typeof id === 'string' && /^(?:app[0-4]|ext[0-5])$/.test(id)

export function isUtility(id, items) {
  return (
    typeof id === 'string' &&
    (Object.hasOwn(aliases, id) ||
      (slot(id) && Array.isArray(items) && items.some((i) => i?.id === id)))
  )
}
function dictionary(items) {
  const names = new Map()
  const add = (name, id) => {
    if (typeof name !== 'string' || !name.trim()) return
    const word = normalize(name)
    names.set(word, names.has(word) && names.get(word) !== id ? null : id)
  }
  for (const [id, words] of Object.entries(aliases)) for (const word of words) add(word, id)
  for (const item of items) if (isUtility(item?.id, items)) add(item.name, item.id)
  return [...names].sort(([a], [b]) => b.length - a.length)
}

const sizes = {
  compact: '紧凑型|紧凑|小号|小型|迷你|缩小|小一点|调小|小的',
  standard: '标准尺寸|标准|中号|中型|默认大小|常规',
  wide: '宽幅|宽版|横向|宽屏|横版|加宽',
  large: '大号|大型|大尺寸|放大|大一点|调大|大的',
}
const positions = {
  tl: '左上角|左上方|左上',
  tr: '右上角|右上方|右上',
  bl: '左下角|左下方|左下',
  br: '右下角|右下方|右下',
  t: '顶部居中|上方居中|顶部|上方|上边',
  b: '底部居中|下方居中|底部|下方|下边',
  l: '左侧居中|左边|左侧',
  r: '右侧居中|右边|右侧',
  c: '正中间|正中央|正中|中间|中央|居中',
}
const priorities = {
  high: '高优先级|优先级高|紧急|重要',
  medium: '中优先级|优先级中|普通优先级',
  low: '低优先级|优先级低',
}
const shapes = {
  auto: '恢复默认形状|默认形状|自动形状|形状自适应|自适应形状|默认外形|原生形状|恢复为原生|恢复原生|原生',
  square: '直角矩形|直角|方角',
  round: '圆角矩形|圆角',
  pill: '胶囊形|胶囊型|胶囊状|胶囊',
  circle: '圆形|正圆|圆型',
}
const fits = {
  auto: '自适应布局|内容自适应|自适应内容|自动适应|自适应',
  contain: '等比例显示|等比显示|等比适配|整体缩放',
  flow: '内容重排|重排内容|流式布局',
}
function table(words) {
  return Object.entries(words)
    .flatMap(([value, names]) => names.split('|').map((word) => [word, value]))
    .sort(([a], [b]) => b.length - a.length)
}
const sizeTable = table(sizes),
  positionTable = table(positions),
  priorityTable = table(priorities),
  shapeTable = table(shapes),
  fitTable = table(fits)
function option(text, out, key, choices) {
  for (const [token, value] of choices) {
    if (!text.includes(token)) continue
    if (out[key]) fail('同一组件的同一项设置只能指定一次。')
    out[key] = value
    text = text.replace(token, '')
  }
  return text
}
function number(word) {
  if (/^\d+$/.test(word)) return Number(word)
  const digits = '零一二三四五六七八九'
  const n = word.replaceAll('两', '二').replaceAll('〇', '零')
  if (n.length === 1 && digits.includes(n)) return digits.indexOf(n)
  if (!/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(n)) return NaN
  const [left, right] = n.split('十')
  return (left ? digits.indexOf(left) : 1) * 10 + (right ? digits.indexOf(right) : 0)
}
const datePattern =
  /(?:今天|明天|后天|一周后|[0-9零一二三四五六七八九十两]{1,4}天(?:之)?后|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|\d{4}[-/]\d{1,2}[-/]\d{1,2})/g
const pad = (n) => String(n).padStart(2, '0')
function resolveDay(expr, today) {
  const short =
    expr.match(/^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]$/) ||
    expr.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
  let day
  if (short) {
    const [, year, month, date] = short
    const suffix = '-' + pad(month) + '-' + pad(date)
    day = (year || today.slice(0, 4)) + suffix
    if (!year && day < today) day = String(Number(today.slice(0, 4)) + 1) + suffix
  } else {
    const offset = { 今天: 0, 明天: 1, 后天: 2, 一周后: 7 }[expr] ?? number(expr.split('天')[0])
    if (!Number.isInteger(offset)) fail('请使用明确的日期或天数。')
    day = new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10)
  }
  if (!validDay(day) || day < '1900-01-01' || day > '2099-12-31')
    fail('请检查日期，支持 1900 至 2099 年内的有效日期。')
  return day
}

const timePattern =
  /^(?:每天|每日)(?:的)?(凌晨|清晨|早晨|早上|上午|中午|下午|傍晚|晚上)?(?:(\d{1,2}):(\d{2})|([0-9零〇一二三四五六七八九十两]{1,3})(?:点|时)(?:整|(半)|([0-9零〇一二三四五六七八九十两]{1,3})分?)?)/
function time(match) {
  const [, period, h, m, word, half, minutes] = match
  let hour = number(h || word)
  const minute = half ? 30 : number(m || minutes || '0')
  const invalid = () => fail('请指定每天的时间，例如「每天 08:30 打开日历」。')
  if (!Number.isInteger(hour) || hour > 23 || !Number.isInteger(minute) || minute > 59) invalid()
  if (period) {
    if (hour > 12) invalid()
    if (period === '中午') {
      if (hour === 1 || hour === 2) hour += 12
      if (hour < 11) invalid()
    } else if (['下午', '傍晚', '晚上'].includes(period)) {
      if (!hour || hour === 12) invalid()
      hour += 12
    } else if (hour === 12) {
      if (period !== '凌晨') invalid()
      hour = 0
    }
  }
  return pad(hour) + ':' + pad(minute)
}

const events = [
  [
    'project.approval',
    /^(?:dsh(?:的)?(?:项目|任务|会话)?|项目|会话)(?:进入|变为|有|出现)?(?:待审批|等待审批|需要审批|请求审批|需要授权)/,
  ],
  [
    'project.done',
    /^(?:dsh(?:的)?(?:项目|任务|会话)?|项目|会话)(?:执行|运行|任务|本轮)?(?:已)?(?:完成|结束|执行完毕)/,
  ],
  ['focus.start', /^(?:开始(?:一轮)?专注(?:计时|模式)?|进入专注模式|专注(?:计时|模式)?开始)/],
  [
    'focus.end',
    /^(?:结束专注(?:计时|模式)?|专注(?:计时|模式)?(?:结束|完成|到时)|完成(?:一轮)?专注)/,
  ],
  [
    'task.done',
    /^(?:(?:完成|勾选)(?:了)?(?:一[项条个])?待办(?:事项)?|待办(?:事项)?(?:已|被)?(?:完成|勾选))/,
  ],
  [
    'task.add',
    /^(?:(?:添加|新建|新增)(?:一[项条个])?待办(?:事项)?|待办(?:事项)?(?:创建|添加|新增))/,
  ],
  [
    'calendar.select',
    /^(?:(?:在)?日历(?:里|中|上)?(?:选择|选中|点击|切换)(?:了)?(?:某个|一个)?(?:日期|一天)|(?:选中|选择)日期)/,
  ],
  [
    'download.new',
    /^(?:(?:百度网盘|网盘|文件)?下载(?:完成|结束|成功)|下载目录(?:新增|出现)(?:新)?文件)/,
  ],
  [
    'music.end',
    /^(?:(?:本地)?(?:歌曲|音乐|曲目)(?:播放)?(?:结束|完成|播完)|一首歌(?:播放结束|播完))/,
  ],
  ['diary.saved', /^(?:保存(?:一篇)?(?:墨忆)?日记|(?:墨忆)?日记(?:保存|写完))/],
  ['card.saved', /^(?:保存(?:一张)?(?:kmp)?知识卡(?:片)?|(?:kmp)?知识卡(?:片)?保存)/],
]

function condition(text) {
  const m = text.match(timePattern)
  if (m) return [{ trigger: 'daily', at: time(m) }, text.slice(m[0].length)]
  const stripped = text.replace(/^(?:当|每当|每次|如果|一旦)?(?:我)?/, '')
  for (const [trigger, regexp] of events) {
    const hit = stripped.match(regexp)
    if (!hit) continue
    const tail = stripped.slice(hit[0].length)
    if (
      trigger === 'task.add' &&
      text === stripped &&
      !/^(?:之后|以后|时|后|的时|就|则|自动)/.test(tail)
    )
      return null
    return [{ trigger }, tail.replace(/^(?:了)?(?:的时候|以后|之后|时|后)?/, '')]
  }
  return null
}

const quoted = /[\ue000-\ue03f]/u
function restore(raw, quotes) {
  if (!quoted.test(raw)) return raw.trim()
  if (raw.length !== 1) fail('请把完整的文字放进同一对引号中。')
  return quotes[raw.charCodeAt(0) - 0xe000].trim()
}

function action(input, names, quotes) {
  const text = input.replace(/^(?:就|则|请)?(?:自动)?(?:帮我|给我|为我)?(?:自动)?/, '')
  if (/^(?:(?:开始|继续|恢复)?播放(?:本地)?音乐|继续播放|恢复播放)$/.test(text))
    return { action: 'play' }
  if (/^(?:暂停(?:播放)?(?:本地)?音乐|暂停播放)$/.test(text)) return { action: 'pause' }
  const mode = text.match(
    /^(?:切换|切|转)(?:桌面方案|方案)?(?:到|至|为)?(日常|专注|项目)(?:方案|模式|桌面|布局)?$/,
  )
  if (mode) return { action: 'preset', value: String(['日常', '专注', '项目'].indexOf(mode[1])) }
  const open = text.match(/^(?:打开|调出|展开|显示(?!提醒)|速览|查看)(?:组件速览)?(.+)$/)
  if (open) {
    const word = open[1].replace(/(?:小?组件|面板|卡片组件)$/, '')
    const entry = names.find(([name]) => name === word)
    if (!entry?.[1]) fail('请指定一个已安装的实用组件。')
    return { action: 'open', value: entry[1] }
  }
  const effects = [
    ['notify', /^(?:显示提醒|提醒(?:一下)?(?:我)?|通知(?:我)?|提示(?:我)?)/],
    ['task', /^(?:新建|添加|创建|新增|生成|加入|加|转为)(?:一?[项个条])?(?:到)?待办(?:事项)?/],
    ['note', /^(?:新建|添加|创建|新增|写入|写到|记入|写|追加)(?:一?[条张个])?(?:到)?便签/],
  ]
  for (const [kind, pattern] of effects) {
    const match = text.match(pattern)
    if (!match) continue
    const raw = text.slice(match[0].length).replace(/^(?:内容为|内容是|写上)?[:]?/, '')
    return { action: kind, value: raw ? restore(raw, quotes) : '{标题}' }
  }
  fail(
    '没有识别出联动动作。请指定提醒、添加待办、写入便签、切换方案、打开组件或本地音乐播放与暂停。',
  )
}

// Parse exact frame changes before preset words such as 放大 or 宽屏. Quoted
// titles and user-defined widget names have already been taken out of the text.
const scaling =
  /(?:等比例?|按比例)?(放大|调大|缩小|调小|缩放)(到|至|为|成)?(?:(?:原来|当前)的?)?(\d{1,3}(?:\.\d{1,2})?)(%|倍)/g
const proportion =
  /(?:锁定|固定|保持)?(?:宽高比|长宽比|比例)?(?:调整为|改为|设为|为|是|:)?(宽屏|宽幅|横版|横向|竖版|竖向)?(\d{1,5})(?::|∶|比)(\d{1,5})/g
const aspectWords =
  /正方形|方形|自由比例|自由拉伸|(?:取消锁定|解除锁定|解锁|锁定|保持|固定)(?:小?组件)?的?(?:当前|原有|原始)?(?:宽高比|长宽比|比例)|(?:取消|解除)?(?:宽高比|长宽比|比例)(?:锁定|解锁)/g
function appearance(rest, out) {
  rest = option(rest, out, 'shape', shapeTable)
  rest = option(rest, out, 'fit', fitTable)
  rest = rest.replace(scaling, (_, verb, to, amount, unit) => {
    const up = verb.endsWith('大')
    const down = verb.endsWith('小')
    if (unit === '倍' && !to) fail('请明确要放大或缩小到多少倍，例如「天气放大到 1.2 倍」。')
    const percent = unit === '倍' ? Math.round(amount * 100) : Number(amount)
    // 放大 20% is an increment. 放大到 120% is a target.
    const value = to || verb === '缩放' ? percent : 100 + (up ? 1 : -1) * percent
    if (
      out.scale ||
      !Number.isInteger(value) ||
      value < 50 ||
      value > 200 ||
      (up && value <= 100) ||
      (down && value >= 100)
    )
      fail('请指定一次缩放目标，范围是 50% 至 200% 的整数，例如「天气放大到 120%」。')
    out.scale = value
    return ''
  })
  const aspect = (value) => {
    if (out.aspect || (out.shape === 'circle' && value !== 10000))
      fail('请只指定一个宽高比，圆形组件固定为 1:1。')
    out.aspect = value
    return ''
  }
  rest = rest.replace(proportion, (_, orientation, width, height) => {
    const ratio = width / height
    if (!(ratio >= 0.01 && ratio <= 100)) fail('宽高比应在 1:100 至 100:1 之间。')
    if (orientation && (orientation.startsWith('竖') ? ratio >= 1 : ratio <= 1))
      fail('请确认横竖方向与宽高比一致。')
    return aspect(Math.round(ratio * 10000))
  })
  rest = rest.replace(aspectWords, (word) =>
    aspect(word.endsWith('方形') ? 10000 : /自由|取消|解除|解锁/.test(word) ? 'free' : 'lock'),
  )
  if (out.shape || out.aspect) rest = rest.replace(/(?:外框形状|形状|外形|外框)/, '')
  if (out.fit) rest = rest.replace(/(?:内容适配|适配方式)/, '')
  return rest
}

// Remove only known layout words. Unknown content must not silently turn a
// request such as “删除天气” into a request to add it.
const layoutWords =
  /(?:放到|放在|摆在|放置|移动到|移到|设为|调成|调整为|改为|改成|切换为|切换到|设置为|变成|设置|配置|调整|创建|新建|新增|添加|增加|加入|加上|加到|做成|做|显示|贴上|贴|放|加|摆|把|将|在|给|一?[个张项条块]|小?组件|面板|卡片|桌面上|桌面|工作台上|工作台|日期为|日期是|日期|目标|名字为|名为|名称为|写入|写上|写下|内容为|内容是|内容|记下|标题为|标题是|大小|尺寸|位置|为|到|的|并且|并|:)/g
function widget(raw, names, today, quotes) {
  const entry = names.find(([word]) => raw.includes(word))
  if (!entry) fail('没有找到匹配的组件。可以尝试「右上角放天气，左侧放日历」。')
  const [name, id] = entry
  if (!id) fail('有多个同名组件，请先为它们设置不同名称。')
  let rest = raw.replace(name, '')
  const out = { id }
  if (id === 'baidu') rest = rest.replace(/下载(?:进度|工具)?(?=小?组件)/, '')
  if (id === 'qq' || id === 'netease')
    rest = rest.replace(/(?:播放控制|遥控器?|播放器)(?=小?组件)/, '')
  rest = appearance(rest, out)
  const label = rest.match(quoted)
  if (!label && /(?:写上|写入|写下|内容|标题|命名|名为|名称)/.test(rest))
    fail('请用引号标出要添加的文字。')
  if (label) {
    const max = { tasks: 100, notes: 500, countdown: 32 }[id]
    if (!max) fail('只有便签、待办和倒数日支持直接填写文字。')
    out.text = restore(label[0], quotes)
    if (!out.text || out.text.length > max) fail('内容长度应在 1 到 ' + max + ' 个字之间。')
    rest = rest.replace(label[0], '')
  }
  if (id === 'countdown' || id === 'tasks') {
    const dates = rest.match(datePattern) || []
    if (dates.length > 1) fail('一次只设置一个日期。')
    if (dates.length) {
      out.date = resolveDay(dates[0], today)
      rest = rest.replace(dates[0], '')
    }
  }
  if (id === 'tasks') {
    rest = option(rest, out, 'priority', priorityTable)
    if (out.text) {
      out.date ??= today
      out.priority ??= 'medium'
    } else if (out.date || out.priority) fail('请把要添加的待办标题写在引号里。')
  }
  if (id === 'countdown' && !!out.text !== !!out.date)
    fail('请同时指定倒数日名称和日期，例如「倒数日“摄影展” 30 天后」。')
  // A classifier can precede the compact form (“放个小日历”). Preserve
  // the distinction from the generic noun “小组件”.
  rest = rest.replace(/小组件/g, '组件')
  rest = option(rest, out, 'size', sizeTable)
  rest = option(rest, out, 'position', positionTable)
  const extra = rest.replace(layoutWords, '')
  if (!out.size && (extra === '小' || extra === '大'))
    out.size = extra === '小' ? 'compact' : 'large'
  else if (extra) fail('无法确认全部设置，请检查位置、尺寸和组件名称，用引号标出文字内容。')
  if (out.scale && out.size) fail('请在预设尺寸和按百分比缩放中选一种。')
  return out
}

const intro =
  /^(?:请|麻烦)?(?:帮我|给我|替我|为我|我想要|我需要|我要|我想)?(?:再|另外|然后|同时)?(?:(?:新建|创建|添加|设置)(?:一条)?(?:联动)?规则:?)?/
const joiner = /(?:、|以及|还有|和|与|再(?=加|放|创建|添加)|并(?=加|放|创建|添加))/
const chainedActions =
  /(?:并且|并|同时|然后)(?=自动|打开|显示|切换|播放|暂停|提醒|通知|添加|创建|写入|追加)/
function splitWidgets(part, names) {
  // A user-defined label may itself contain “和” or “与”.
  const first = names.find(([name]) => part.includes(name))
  if (first && !joiner.test(part.replace(first[0], ''))) return [part]
  const pieces = []
  let from = 0
  for (const separator of part.matchAll(new RegExp(joiner, 'g'))) {
    const inLabel = names.some(([name]) => {
      if (!joiner.test(name)) return false
      const at = part.lastIndexOf(name, separator.index)
      return at >= 0 && at <= separator.index && at + name.length > separator.index
    })
    if (inLabel) continue
    // 并放大 may modify this widget, while 并放大号日历 starts a new one.
    if (separator[0] === '并') {
      const tail = part.slice(separator.index + 1).split(joiner, 1)[0]
      if (/^放(?:大|到|在)/.test(tail) && !names.some(([name]) => tail.includes(name))) continue
    }
    pieces.push(part.slice(from, separator.index))
    from = separator.index + separator[0].length
  }
  pieces.push(part.slice(from))
  return pieces
}
const continuation =
  /^(?:再)?(?:写入|写上|写下|内容|日期|位置|调成|调整为|改为|改成|设为|设置为|切换为|移到|放在|放到|放大|缩小|缩放|等比|按比例|锁定|解锁|保持|固定|宽高比|比例|大号|小号|标准|紧凑|宽幅|高优先级|中优先级|低优先级|今天|明天|后天|\d{4}[年/-]|\d+天后)/
const modifiers = [...positionTable, ...shapeTable, ...fitTable]

export function readPlan(text, items, today, validate) {
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 1000 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ue000-\ue03f]/u.test(text)
  )
    fail('请填写 1 到 1000 个字的组件或联动需求。')
  if (!validDay(today)) fail('今天的日期无法识别。')
  const names = dictionary(items),
    quotes = [],
    widgets = [],
    rules = []
  function protect(value) {
    if (quotes.length >= 64 || /[\r\n\t]/.test(value)) fail('请把每段内容写在同一行。')
    quotes.push(value)
    return String.fromCharCode(0xe000 + quotes.length - 1)
  }
  // Protect content before splitting commands so that text cannot inject an
  // action, and case, spaces and punctuation in a title round-trip unchanged.
  const masked = text
    .replace(
      /“([^”]*)”|「([^」]*)」|『([^』]*)』|"([^"]*)"|'([^']*)'|‘([^’]*)’/gu,
      (_, a, b, c, d, e, f) => protect(a ?? b ?? c ?? d ?? e ?? f),
    )
    .normalize('NFKC')
  if (/[“”「」『』"'‘’]/u.test(masked)) fail('请检查文字内容两边的引号是否配对。')
  for (const sentence of masked.split(/[;\n。!]+/u)) {
    const parts = sentence
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const raw = s.replace(
          /^(.*?(?:便签(?:写上|写入|写下|内容为|内容是|:)|待办(?:事项)?:|提醒我|通知我|提示我))\s*(.+)$/u,
          (all, start, value) =>
            quoted.test(value) ? all : start + protect(value.replace(/^:/, '')),
        )
        return normalize(raw)
          .replace(intro, '')
          .replace(/(?:好吗|可以吗|吧)[?]?$/, '')
      })
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      const pair = condition(part)
      if (pair) {
        const [trigger, tail] = pair
        const effect = tail || parts[++i]
        if (!effect) fail('请补充这条规则要执行的动作。')
        for (const step of effect.split(chainedActions)) {
          const rule = validate({ ...trigger, ...action(step, names, quotes) }, items)
          if (!rule) fail('规则无效。请检查文字长度，并避免新增待办时再次新增待办。')
          rules.push(rule)
        }
      } else {
        const split = splitWidgets(part, names)
        while (
          parts[i + 1] &&
          (continuation.test(parts[i + 1]) ||
            modifiers.some(([word]) => parts[i + 1].startsWith(word))) &&
          !names.some(([name]) => parts[i + 1].includes(name))
        ) {
          split[split.length - 1] += parts[++i]
        }
        for (const piece of split) {
          const next = widget(piece, names, today, quotes)
          if (widgets.some((w) => w.id === next.id))
            fail('同一个组件只添加一次，请把它的设置写在一起。')
          widgets.push(next)
        }
      }
      if (widgets.length + rules.length > 12) fail('一次最多设置 12 个组件或规则。')
    }
  }
  if (!widgets.length && !rules.length) fail('请指定组件或联动规则。')
  return { widgets, rules }
}
