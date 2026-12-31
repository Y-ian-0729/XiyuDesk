// Local projections only. Profiles, file paths, embeds and account secrets never enter the notebook.
export const moods = {
  happy: ['开心', '#7ce2c9'],
  calm: ['平静', '#92caff'],
  excited: ['兴奋', '#f8bd70'],
  tired: ['疲惫', '#baacff'],
  sad: ['难过', '#7c9deb'],
  angry: ['生气', '#ff9392'],
}
export const weather = {
  sunny: '晴天',
  cloudy: '多云',
  rainy: '雨天',
  windy: '有风',
  snowy: '雪天',
}
export const maxBackup = 16 * 1024 * 1024
export const maxEntries = 1000
export const maxText = 20000

const field = (s, max) => typeof s === 'string' && s.length <= max
const validId = (s) => field(s, 160) && /^[^\s\x00-\x1f\x7f]+$/u.test(s)
const validKey = (table, s) => typeof s === 'string' && Object.hasOwn(table, s)
const pad = (n) => String(n).padStart(2, '0')
export function localDay(now = new Date()) {
  return (
    String(now.getFullYear()).padStart(4, '0') +
    '-' +
    pad(now.getMonth() + 1) +
    '-' +
    pad(now.getDate())
  )
}
export function validDay(day) {
  if (!field(day, 10) || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const date = new Date(day + 'T00:00:00Z')
  return !isNaN(date) && date.toISOString().startsWith(day)
}
// Preserve the date as written, even if the importing machine is in a different time zone.
const stamp = (s) =>
  field(s, 40) &&
  /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(s) &&
  validDay(s.slice(0, 10)) &&
  Number.isFinite(Date.parse(s))
export const timeStamp = (now = new Date()) =>
  localDay(now) +
  'T' +
  [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join(':') +
  '.' +
  String(now.getMilliseconds()).padStart(3, '0')

function plain(content) {
  if (typeof content !== 'string') return ''
  if (/^\s*[\[{]/.test(content)) {
    try {
      const value = JSON.parse(content)
      const ops = Array.isArray(value) ? value : value?.ops
      if (
        Array.isArray(ops) &&
        (!Array.isArray(value) ||
          ops.some(
            (op) =>
              op && typeof op === 'object' && ('insert' in op || 'delete' in op || 'retain' in op),
          ))
      )
        return ops
          .map((op) => (typeof op?.insert === 'string' ? op.insert : ''))
          .join('')
          .replace(/\n$/, '')
    } catch {
      // Legacy entries may begin with a literal bracket.
    }
  }
  return content
}

function validEntry(e) {
  return (
    validId(e?.id) &&
    stamp(e.at) &&
    stamp(e.updated) &&
    field(e.title, 160) &&
    field(e.text, maxText) &&
    !!(e.title.trim() || e.text.trim()) &&
    (e.mood === null || validKey(moods, e.mood)) &&
    (e.weather === null || validKey(weather, e.weather)) &&
    Array.isArray(e.tags) &&
    e.tags.length <= 20 &&
    e.tags.every((s) => field(s, 48) && s.trim())
  )
}

export function notebook(value) {
  if (value === null) return []
  const list = value?.entries
  if (
    value?.version !== 1 ||
    !Array.isArray(list) ||
    list.length > maxEntries ||
    !list.every(validEntry) ||
    new Set(list.map((e) => e.id)).size !== list.length
  )
    throw new Error('墨忆记录不完整，请先检查本机数据。原文件已保留。')
  return list
}

export function readMoyi(text) {
  let pack
  try {
    if (
      typeof text !== 'string' ||
      text.length > maxBackup ||
      new TextEncoder().encode(text).length > maxBackup
    )
      throw new Error()
    pack = JSON.parse(text.replace(/^\ufeff/, ''))
  } catch {
    throw new Error('请选择 16 MiB 内的墨忆 JSON 完整备份。')
  }
  const data = pack?.data
  if (
    pack?.version !== 2 ||
    !data ||
    (!Array.isArray(data.diaries) && !Array.isArray(data.tasks)) ||
    ['diaries', 'tasks', 'users'].some((k) => k in data && !Array.isArray(data[k]))
  )
    throw new Error('需要墨忆 v2 JSON 完整备份，请在墨忆日记的设置中导出。')

  const users = new Set(),
    diaries = [],
    tasks = []
  for (const u of data.users || []) if (validId(u?.id)) users.add(u.id)
  const ids = new Set()
  for (const d of data.diaries || []) {
    if (!validId(d?.userId) || !validId(d.id)) continue
    users.add(d.userId)
    if (d.type !== 'text' || ids.has(d.id) || (d.content != null && typeof d.content !== 'string'))
      continue
    const entry = {
      id: d.id,
      userId: d.userId,
      at: d.createdAt,
      updated: stamp(d.updatedAt) ? d.updatedAt : d.createdAt,
      title: typeof d.title === 'string' ? d.title : '',
      text: plain(d.content),
      mood: validKey(moods, d.mood) ? d.mood : null,
      weather: validKey(weather, d.weather) ? d.weather : null,
      tags: Array.isArray(d.tags)
        ? [...new Set(d.tags.filter((t) => field(t, 48) && t.trim()).map((t) => t.trim()))].slice(
            0,
            20,
          )
        : [],
    }
    if (!validEntry(entry)) continue
    ids.add(d.id)
    diaries.push(entry)
  }
  const taskIds = new Set()
  for (const t of data.tasks || []) {
    if (!validId(t?.userId) || !validId(t.id)) continue
    users.add(t.userId)
    if (
      !field(t.title, 1000) ||
      !t.title.trim() ||
      !stamp(t.date) ||
      taskIds.has(t.id) ||
      typeof t.completed !== 'boolean'
    )
      continue
    taskIds.add(t.id)
    tasks.push({
      id: t.id,
      userId: t.userId,
      title: t.title.trim(),
      date: t.date.slice(0, 10),
      createdAt: stamp(t.createdAt) ? t.createdAt : t.date,
      completed: t.completed,
      priority: ['low', 'medium', 'high'].includes(t.priority) ? t.priority : 'medium',
    })
  }
  return {
    diaries,
    tasks,
    userIds: [...users],
    skipped: (data.diaries?.length || 0) - diaries.length,
  }
}

export function mergeDiary(entries, incoming) {
  const ids = new Set(entries.map((e) => e.id))
  const next = [...entries]
  for (const { id, at, updated, title, text, mood, weather: sky, tags } of incoming) {
    if (ids.has(id)) continue
    ids.add(id)
    next.push({ id, at, updated, title, text, mood, weather: sky, tags })
  }
  if (next.length > maxEntries) throw new Error('日记已超过 1000 篇，请减少勾选数量。')
  return notebook({ version: 1, entries: next })
}

export function moyiCopy(entries, userId) {
  if (!validId(userId) || !entries.length || !entries.every(validEntry))
    throw new Error('请选择墨忆账号和要导出的记录。')
  // Each export is a fresh copy. Moyi's restore process replaces records with an identical ID.
  const diaries = entries.map((e) => ({
    id: crypto.randomUUID(),
    userId,
    type: 'text',
    title: e.title,
    content: JSON.stringify([{ insert: e.text + '\n' }]),
    mood: e.mood,
    weather: e.weather,
    tags: e.tags,
    createdAt: e.at,
    updatedAt: e.updated,
  }))
  const text = JSON.stringify({
    version: 2,
    app_version: '0.3.0',
    exported_at: timeStamp(),
    media: [],
    data: { diaries, tasks: [], users: [] },
  })
  if (new TextEncoder().encode(text).length > 2 * 1024 * 1024)
    throw new Error('副本超过 2 MiB，请减少勾选的日记并分批导出。')
  return text
}

export function summarize(entries, period, today = localDay()) {
  const days = new Map(),
    counts = new Map(),
    all = new Set(),
    months = Array(12).fill(0)
  let count = 0
  for (const e of entries) {
    const day = e.at.slice(0, 10)
    all.add(day)
    if (!day.startsWith(period + '-')) continue
    count++
    months[Number(day.slice(5, 7)) - 1]++
    const old = days.get(day)
    if (!old || old.at < e.at) days.set(day, e)
    if (e.mood) counts.set(e.mood, (counts.get(e.mood) || 0) + 1)
  }
  let streak = 0,
    time = Date.parse(today + 'T00:00:00Z')
  while (all.has(new Date(time).toISOString().slice(0, 10))) {
    streak++
    time -= 86400000
  }
  return { count, days, streak, months, distribution: [...counts].sort((a, b) => b[1] - a[1]) }
}
