// Predicates use local wall-clock time. Never evaluate imported code or expressions.
export const labels = {
  time: '自定义时段',
  workday: '周一至周五',
  weekend: '周末',
  focus: '专注计时中',
  running: '有项目执行中',
  waiting: '有项目待处理',
  wide: '宽屏 · 宽高比 ≥ 1.9',
  narrow: '窄屏或竖屏 · 宽高比 ≤ 1.4',
  night: '夜间 · 19 时至次日 7 时',
  day: '白天 · 7 时至 19 时',
  idle: '没有项目在执行',
  quiet: '未处于专注计时',
}
export const triggers = [
  'time',
  'workday',
  'weekend',
  'focus',
  'running',
  'waiting',
  'wide',
  'narrow',
  'night',
]
export const minute = (v) => Number.isInteger(v) && v >= 0 && v < 1440
export const asTime = (v) =>
  String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0')
export const parseTime = (s) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
export function validSwitches(list) {
  return (
    Array.isArray(list) &&
    list.length <= 6 &&
    list.every(
      (r) =>
        r &&
        Object.keys(r).length === 4 &&
        triggers.includes(r.when) &&
        Number.isInteger(r.slot) &&
        r.slot >= 0 &&
        r.slot < 3 &&
        minute(r.start) &&
        minute(r.end) &&
        r.start !== r.end,
    )
  )
}
export function validCondition(form) {
  const range = Object.hasOwn(form, 'fromMinute') || Object.hasOwn(form, 'toMinute')
  return form.visibleWhen === 'time'
    ? minute(form.fromMinute) && minute(form.toMinute) && form.fromMinute !== form.toMinute
    : !range
}
export function matches(key, ctx, from, to) {
  const { now, width, height, focus, running, waiting } = ctx
  const t = now.getHours() * 60 + now.getMinutes(),
    weekend = [0, 6].includes(now.getDay())
  switch (key) {
    case 'time':
      return from < to ? t >= from && t < to : from > to && (t >= from || t < to)
    case 'night':
      return t < 420 || t >= 1140
    case 'day':
      return t >= 420 && t < 1140
    case 'workday':
      return !weekend
    case 'weekend':
      return weekend
    case 'focus':
      return !!focus
    case 'quiet':
      return !focus
    case 'running':
      return !!running
    case 'idle':
      return !running
    case 'waiting':
      return !!waiting
    case 'wide':
      return width >= 1.9 * height
    case 'narrow':
      return width <= 1.4 * height
    default:
      return true
  }
}
export function visibilityEditor(edit) {
  const section = document.createElement('section')
  section.className = 'fr-condition'
  section.innerHTML =
    '<h3>显示条件<small>仅主项</small></h3><select aria-label="显示条件" data-visibility><option value="">始终显示</option>' +
    Object.entries(labels)
      .map(([v, t]) => '<option value="' + v + '">' + t + '</option>')
      .join('') +
    '</select><div class="condition-times" hidden><input aria-label="开始显示" type="time">至<input aria-label="停止显示" type="time"></div><p role="status"></p>'
  const select = section.querySelector('select'),
    range = section.querySelector('div'),
    [start, end] = section.querySelectorAll('input'),
    msg = section.querySelector('p')
  const label = () => {
    msg.textContent = select.value
      ? '仅在满足条件时显示，编辑期间始终可见。'
      : '切换显示条件不会删除组件数据。'
  }
  section.onchange = () => {
    const visibleWhen = select.value
    const patch = visibleWhen ? { visibleWhen } : {}
    if (visibleWhen === 'time') {
      const fromMinute = parseTime(start.value),
        toMinute = parseTime(end.value)
      if (fromMinute === null || toMinute === null || fromMinute === toMinute) {
        msg.textContent = '请输入两个不同的时间，未更改原条件。'
        return
      }
      Object.assign(patch, { fromMinute, toMinute })
    }
    edit('visibility', patch)
  }
  return {
    section,
    update(form) {
      select.value = form.visibleWhen || ''
      range.hidden = select.value !== 'time'
      start.value = asTime(form.fromMinute ?? 540)
      end.value = asTime(form.toMinute ?? 1080)
      label()
    },
  }
}
