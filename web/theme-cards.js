import { palettes } from './workspace.js'
import { finishDefaults, finishEffects, rotatedBox } from './frame-geometry.js'
const chart =
  '<path d="M1 77C11 77 14 70 20 72S31 80 36 61S40 18 44 42S49 74 54 59S61 53 65 43S69 7 74 29S79 64 84 57S93 44 99 48"/><path opacity=".5" d="M1 84Q13 82 20 78T35 80T44 67T54 70T67 56T75 61T88 65T99 62"/>'
const panelPaths = {
  usage: chart,
  graph:
    '<path d="M15 10V46H78V85M45 46V22M54 46V80"/><circle cx="15" cy="10" r="6"/><circle cx="78" cy="85" r="6"/><circle cx="45" cy="22" r="6"/><circle cx="54" cy="80" r="6"/>',
  resources: chart,
  moyiReview: chart,
}
const base = {
  brand: [310, 260, 1600, 390],
  tools: [2250, 260, 1450, 390],
  clock: [5720, 260, 1150, 390],
  controls: [7050, 260, 2600, 390],
  side: [300, 1040, 1610, 7740],
  usage: [2200, 1040, 4050, 4300],
  dial: [6540, 1090, 2730, 4180],
  cards: [2200, 5630, 7420, 3150],
  dock: [3720, 9110, 2560, 610],
  music: [8140, 9200, 1500, 500],
}
const work = {
  header: [2140, 1070, 7500, 670],
  graph: [2140, 1920, 4030, 6820],
  summary: [6340, 1920, 3300, 4690],
  composer: [6340, 6820, 3300, 1920],
}
export const labels = {
  calendar: '日历',
  notes: '便签',
  tasks: '待办',
  resources: '系统资源',
  countdown: '倒数日',
  weather: '天气',
  moyiWrite: '墨忆速记',
  moyiMood: '心情月历',
  moyiReview: '时光回顾',
  kmpCards: '知识卡盒',
  kmpReview: '今日自测',
  kmpAsk: '划词讲解',
  usage: 'Token',
  dial: '进度',
  cards: '动态',
  graph: '流程图',
  index: '消息定位',
  thread: '消息',
  side: '项目栏',
  focus: '专注',
}
export function highlights(theme) {
  const names = new Set()
  for (const boxes of Object.values(theme.profile.frames))
    for (const [k, v] of Object.entries(boxes)) {
      if (!v) continue
      if (theme.extensions[k]) names.add(theme.extensions[k].name)
      else if (
        /^(moyi|kmp)/.test(k) ||
        ['calendar', 'notes', 'tasks', 'resources', 'countdown', 'weather'].includes(k)
      )
        names.add(labels[k])
    }
  return [...names]
}
function draw(key, profile) {
  if (key === 'dial' || key === 'countdown' || key === 'kmpReview')
    return '<b class="skin-ring"></b>'
  if (key === 'calendar' || key === 'moyiMood') return '<b class="skin-days"></b>'
  if (key === 'cards' || key === 'dock' || key === 'controls')
    return '<b class="skin-row"></b>'.repeat(key === 'cards' ? 4 : key === 'dock' ? 6 : 3)
  if (key === 'usage' && profile.chart === 'bars')
    return [33, 61, 42, 58, 31, 28, 76, 86, 61, 83, 67, 96, 81, 56, 62, 49, 35, 52, 36]
      .map((n) => `<i style="height:${n}%"></i>`)
      .join('')
  if (panelPaths[key])
    return `<svg viewBox="0 0 100 100" preserveAspectRatio="none" stroke-linecap="round" fill="none" stroke="currentColor" stroke-width="1.8">${panelPaths[key]}</svg>`
  if (
    key === 'side' ||
    key === 'thread' ||
    key === 'tasks' ||
    key === 'kmpCards' ||
    key.startsWith('ext')
  )
    return '<b class="skin-item"></b>'.repeat(key === 'side' ? 5 : 3)
  return '<b class="skin-lines"></b>'
}
const materialSamples = {
  clear: 'none',
  ink: '#0a1320',
  glass: 'linear-gradient(145deg,#79acc958,#1732528a)',
  solid: '#142c41',
  mist: 'linear-gradient(115deg,#4b91b26b,#64669855)',
}
function previewEffects(form) {
  const { border, boxShadow } = finishEffects(
    { ...finishDefaults, ...form },
    (n) => Number(n) * 0.09 + 'cqh',
  )
  const background = Object.hasOwn(materialSamples, form.material)
    ? materialSamples[form.material]
    : ''
  return (
    (background ? ';background:' + background : '') +
    (border ? ';border:' + border : form.material === 'clear' ? ';border:none' : '') +
    (boxShadow ? ';box-shadow:' + boxShadow : '')
  )
}
// The preview board is inset by 5% on each side. Preserve locked ratios on
// differently shaped thumbnails, including the relative horizontal anchor.
function miniBounds([x, y, w, h], form) {
  if (!form) return `left:${x / 100}%;top:${y / 100}%;width:${w / 100}%;height:${h / 100}%`
  const aspect = form.shape === 'circle' ? 1 : (form.ratio || 0) / 10000
  const anchor = w === 10000 ? 50 : (100 * x) / (10000 - w)
  let width = aspect ? `min(90cqw,${(90 * h * aspect) / 10000}cqh)` : `${(90 * w) / 10000}cqw`
  let height = aspect ? `min(${90 / aspect}cqw,${(90 * h) / 10000}cqh)` : `${(90 * h) / 10000}cqh`
  const angle = Number.isInteger(form.rotate) ? form.rotate : 0
  let left = anchor + '%',
    origin = anchor
  if (angle % 180 && form.shape !== 'circle') {
    // Preserve the pre-rotation centre. Use the detail view aspect for
    // reflow, then fit to each smaller card's exact width and height.
    left = `calc(${anchor}% + (0.5 - ${anchor / 100}) * ${width})`
    origin = 50
    if (Math.abs(angle) === 90) [width, height] = [height, width]
    else {
      const [, , u, v] = rotatedBox([0, 0, aspect || (1.68 * w) / h, 1], angle)
      const rad = (angle * Math.PI) / 180,
        c = Math.abs(Math.cos(rad)),
        s = Math.abs(Math.sin(rad))
      const ratio = u / v
      height = `min(${width} / ${ratio * c + s},${height} / ${ratio * s + c})`
      width = `calc(${height} * ${ratio})`
    }
  }
  const round = {
    square: 0,
    round: 0.116,
    pill: 0.5,
    circle: 0.5,
    custom: (form.radius ?? 0) / 100,
  }[form.shape]
  const style =
    (form.opacity ? ';opacity:' + form.opacity / 100 : '') +
    (form.level ? ';z-index:' + form.level : '')
  const radius =
    typeof round === 'number' ? `;border-radius:calc(min(${width},${height}) * ${round})` : ''
  const turn = angle ? ' rotate(' + angle + 'deg)' : ''
  return `left:${left};top:${(y + h / 2) / 100}%;transform:translate(-${origin}%,-50%)${turn};width:${width};height:${height}${radius}${style}${previewEffects(form)}`
}
export function miniature(theme, page = 'home') {
  const { profile, wallpaper } = theme
  const [label, color, light] = palettes[profile.palette]
  const defaults = { ...base }
  if (profile.layout === 'reverse')
    Object.assign(defaults, { usage: [5310, 1040, 4230, 4300], dial: [2240, 1120, 2670, 4130] })
  if (profile.layout === 'projects')
    Object.assign(defaults, {
      usage: [2200, 4560, 4050, 4150],
      dial: [6540, 4570, 2590, 4180],
      cards: [2200, 1040, 7420, 3180],
    })
  if (!profile.player) delete defaults.music
  if (page !== 'home') {
    delete defaults.usage
    delete defaults.dial
    delete defaults.cards
    if (page === 'live')
      Object.assign(defaults, {
        usage: [2180, 1960, 3730, 3520],
        dial: [6220, 1960, 3370, 3520],
        cards: base.cards,
        header: work.header,
      })
    if (page === 'welcome')
      Object.assign(defaults, { welcome: [2200, 1950, 7380, 6820], header: work.header })
    if (page === 'flow') Object.assign(defaults, work)
    if (page === 'detail')
      Object.assign(defaults, {
        header: work.header,
        thread: [2180, 1940, 5390, 5220],
        index: [7730, 1940, 1820, 5220],
        composer: [2180, 7380, 7390, 1300],
      })
  }
  const boxes = { ...defaults, ...profile.frames[page] }
  const content = Object.entries(boxes)
    .filter(([, r]) => r)
    .map(
      ([id, rect]) =>
        `<span class="skin-${id}" style="${miniBounds(rect, profile.forms?.[page]?.[id])}">${draw(id, profile)}</span>`,
    )
    .join('')
  return `<div class="theme-print scene-${profile.scene}" aria-hidden="true" style="--ink:${color};--light:${light}">${wallpaper ? '<img alt="" loading="lazy" src="' + wallpaper + '">' : ''}<div class="skin-board">${content}</div></div>`
}
