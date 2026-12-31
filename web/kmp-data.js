// KMP Markdown is a document interchange format. Never resolve embeds, files,
// links, HTML, YAML tags or machine traces from the originating application.
export const limits = { cards: 240, question: 512, answer: 32000, source: 4000 }
export const maxFileBytes = 160 * 1024

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const time = Date.parse(day + 'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day)
}

export function dayKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-')
}

export function makeCard({ question, answer, source = '', due = '' }) {
  for (const [key, value] of Object.entries({ question, answer, source }))
    if (typeof value !== 'string' || value.length > limits[key] || value.includes('\0')) return null
  question = question.trim().replace(/[\r\n]+/g, ' ')
  answer = answer.trim()
  if (!question || !answer) return null
  return {
    question,
    answer,
    source: source.trim(),
    due: validDay(due) ? due : '',
    last: '',
    interval: 0,
  }
}

export function readDeck(data) {
  if (data === null) return []
  if (
    data?.version !== 1 ||
    !Array.isArray(data.cards) ||
    data.cards.length > limits.cards ||
    data.cards.some(
      (c) =>
        !c ||
        !makeCard(c) ||
        (c.last !== '' && !validDay(c.last)) ||
        (c.due !== '' && !validDay(c.due)) ||
        !Number.isInteger(c.interval) ||
        c.interval < 0 ||
        c.interval > 90 ||
        typeof c.source !== 'string',
    )
  )
    return null
  return data.cards
}

function metadata(text, key) {
  const line = text.split('\n').find((s) => s.startsWith(key + ':'))
  const raw = line?.slice(key.length + 1).trim() || ''
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try {
      return JSON.parse(raw)
    } catch {
      return raw.slice(1, -1)
    }
  }
  return raw.replace(/^'(.*)'$/, '$1')
}

export function parseCard(text) {
  if (typeof text !== 'string' || text.length > maxFileBytes || /[\0\ufffd]/.test(text)) return null
  text = text.replace(/\r\n?/g, '\n').trim()
  let meta = ''
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---\n', 4)
    if (end < 0) return null
    meta = text.slice(4, end)
    text = text.slice(end + 5).trim()
  }
  const trace = text.search(/\n---\n+<details>\n+<summary>机器信息/)
  if (trace > 0) text = text.slice(0, trace)
  const heading = /^#[ \t]+([^\n]+)\n/.exec(text)
  const question = heading ? heading[1] : metadata(meta, 'title')
  let answer = text.slice(heading?.[0].length || 0).trim()
  let source = metadata(meta, 'source')
  const marker = '\n\n---\n\n来源 · '
  const offset = answer.lastIndexOf(marker)
  if (offset >= 0) {
    source = answer.slice(offset + marker.length)
    answer = answer.slice(0, offset)
  }
  return makeCard({ question, answer, source, due: metadata(meta, 'due') })
}

export function toMarkdown(card) {
  const { question, answer, source } = card
  const lines = ['# ' + question, answer]
  if (source) lines.push('---', '来源 · ' + source)
  return lines.join('\n\n') + '\n'
}

export function duplicate(a, b) {
  return a.question === b.question && a.answer === b.answer && a.source === b.source
}

export function queue(cards, today = dayKey()) {
  return cards
    .filter((c) => c.due <= today)
    .sort((a, b) => (a.due || today).localeCompare(b.due || today))
}

// Intervals are whole local calendar days, regardless of timezone or DST.
export function rate(card, grade, today = dayKey()) {
  if (![1, 3, 7].includes(grade) || !validDay(today)) return null
  const interval =
    grade === 1 ? 1 : Math.min(90, Math.max(grade, (grade === 3 ? 2 : 3) * card.interval))
  const next = new Date(today + 'T00:00:00Z')
  next.setUTCDate(next.getUTCDate() + interval)
  return { ...card, last: today, due: next.toISOString().slice(0, 10), interval }
}

const prompts = {
  讲解: '请用简单的中文解释这段内容。先用一句话概括，再分步说明关键点。',
  举例: '请用一个贴近实际的小例子解释这段内容，并指出一个容易混淆的地方。',
  出题: '请根据这段内容出一道自测题，等我回答后再给出分析。',
}

export function makePrompt(mode, text) {
  return Object.hasOwn(prompts, mode) && text.trim()
    ? prompts[mode] +
        '\n\n' +
        text
          .trim()
          .split('\n')
          .map((s) => '> ' + s)
          .join('\n')
    : ''
}

// An explicit, local text lookup only. The result never enters a prompt.
export function relatedCards(cards, text) {
  const normalize = (s) => s.toLowerCase().replace(/[\s\p{P}]+/gu, '')
  const phrase = normalize(text.trim().slice(0, 512))
  if (phrase.length < 2) return []
  const hits = []
  for (const card of cards) {
    const subject = normalize(card.question)
    const score =
      subject === phrase
        ? 3
        : subject.includes(phrase) || (subject.length >= 2 && phrase.includes(subject))
          ? 2
          : normalize(card.answer).includes(phrase)
            ? 1
            : 0
    if (score) hits.push({ card, score })
  }
  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((hit) => hit.card)
}
