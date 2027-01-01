import * as activity from './modules.js'
activity.registerCalls?.('studio')
import { localDay, validDay } from './dates.js'
import { readPlan } from './automation-language.js'
import { validate, validateRule, triggers } from './studio-rules.js'
export { validateRule }

export function parseAutomation(text, { items = [], today = localDay() } = {}) {
  return readPlan(text, items, today, validateRule)
}

const hhmm = (date) =>
  [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')

// The host supplies already-normalized events and a narrow action callback.
// No polling, timers, subscriptions or I/O here. Reset snapshots with projects(null).
export function createAutomation({ rules, items = () => [], run, onError = () => {} }) {
  const seen = new Set(),
    pending = new Set()
  let snapshot = null,
    serial = 0,
    minute,
    invoking = false,
    connection = 0

  async function dispatch(trigger, input = {}, at) {
    if (
      !triggers.has(trigger) ||
      invoking ||
      !input ||
      input.source === 'automation' ||
      (trigger === 'daily' && !at)
    )
      return 0
    const generation = connection
    const key =
      typeof input.key === 'string' || Number.isSafeInteger(input.key)
        ? String(input.key).slice(0, 512)
        : ''
    const token = JSON.stringify([trigger, key])
    if (key && seen.has(token)) return 0
    const active = rules()
    if (!Array.isArray(active) || !active.length) return 0
    const installed = items()
    const matching = active
      .map((r) => validate(r, installed, true))
      .filter((r) => r?.trigger === trigger && r.at === at)
    if (!matching.length) return 0
    if (key) {
      seen.add(token)
      if (seen.size > 512) seen.delete(seen.values().next().value)
    }
    // Copy only what the templates consume. In particular, never pass through
    // entire session objects, file paths, diary bodies or model credentials.
    const event = Object.freeze({
      trigger,
      key,
      title:
        typeof input.title === 'string'
          ? input.title
              .replace(/[\u0000-\u001f\u007f]/gu, ' ')
              .trim()
              .slice(0, 500)
          : '',
      date: validDay(input.date) ? input.date : localDay(),
    })
    const applied = new Set()
    let count = 0
    for (const rule of matching) {
      if (trigger.startsWith('project.') && connection !== generation) break
      const effect = JSON.stringify([rule.action, rule.value])
      const lock = JSON.stringify([trigger, key || [event.title, event.date], effect])
      if (applied.has(effect) || pending.has(lock)) continue
      applied.add(effect)
      pending.add(lock)
      try {
        let completion
        invoking = true
        try {
          completion = run(Object.freeze(rule), event)
        } finally {
          invoking = false
        }
        await completion
        count++
      } catch (error) {
        onError(error, rule, event)
      } finally {
        pending.delete(lock)
      }
    }
    return count
  }

  function emit(...args) {
    return activity.measuring ? activity.measure('studio', emitNow, args) : emitNow(...args)
  }
  function emitNow(trigger, input) {
    return dispatch(trigger, input)
  }
  async function tick(date = new Date()) {
    if (date === null) {
      minute = undefined
      return 0
    }
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return 0
    const next = Math.floor(date.getTime() / 60000)
    const previous = minute
    minute = next
    // Only live minute crossings. Startup, wake from sleep and clock jumps
    // never backfill missed schedules.
    if (previous === undefined || next !== previous + 1) return 0
    const today = localDay(date),
      at = hhmm(date)
    return dispatch('daily', { key: today + ' ' + at, title: at, date: today }, at)
  }

  async function projects(rows) {
    if (!Array.isArray(rows)) {
      snapshot = null
      connection++
      return 0
    }
    const prior = snapshot,
      next = new Map(),
      events = [],
      generation = connection
    // Ambiguous identities do not establish a transition.
    for (const row of rows) {
      const id = row?.id
      if (!((typeof id === 'string' && id.length && id.length <= 256) || Number.isSafeInteger(id)))
        continue
      if (next.has(id) || typeof row.done !== 'boolean' || typeof row.approval !== 'boolean') {
        next.set(id, null)
        continue
      }
      next.set(id, {
        done: row.done,
        approval: row.approval,
        title: typeof row.title === 'string' ? row.title.slice(0, 500) : '',
      })
    }
    snapshot = next
    if (!prior) return 0
    for (const [id, state] of next) {
      const last = prior.get(id)
      if (!last || !state) continue
      for (const flag of ['done', 'approval']) {
        if (state[flag] && !last[flag])
          events.push(['project.' + flag, { key: 'project-' + ++serial, title: state.title }])
      }
    }
    let count = 0
    for (const [trigger, input] of events) {
      if (generation !== connection) break
      count += await dispatch(trigger, input)
    }
    return count
  }
  return { emit, tick, projects }
}
