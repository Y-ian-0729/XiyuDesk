import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFocus } from '../web/focus.js'

const noon = new Date(2027, 0, 7, 12).getTime()
function fixture(t, initial, now = noon) {
  const saves = [],
    notices = []
  let wake, delay
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    wake = fn
    delay = ms
    return 1
  })
  t.mock.method(globalThis, 'clearTimeout', () => {
    wake = undefined
  })
  const clock = createFocus({
    initial,
    save: (value) => saves.push(value),
    notify: (value) => notices.push(value),
  })
  return {
    clock,
    saves,
    notices,
    advance(ms) {
      now += ms
    },
    wake() {
      wake?.()
    },
    delay() {
      return wake ? delay : null
    },
  }
}

test('focus countdown uses a deadline, pauses exactly, and saves only transitions', (t) => {
  const { clock, saves, notices, advance, wake, delay } = fixture(t)
  clock.configure(25, 5)
  assert.equal(delay(), null)
  assert.equal(clock.label(), '开始专注')
  clock.toggle()
  assert.equal(clock.label(), '暂停专注')
  assert.equal(delay(), 25 * 60_000)
  advance(71_612)
  clock.configure(40, 3)
  assert.equal(saves.length, 1)
  clock.toggle()
  assert.equal(clock.label(), '继续专注')
  assert.equal(delay(), null)
  assert.equal(saves[1].remaining, 25 * 60_000 - 71_612)
  advance(90_000)
  clock.toggle()
  assert.equal(saves[2].until, noon + 25 * 60_000 + 90_000)
  advance(25 * 60_000)
  wake()
  assert.equal(saves.length, 4)
  assert.equal(saves[3].count, 1)
  assert.equal(clock.label(), '开始休息')
  assert.equal(notices.length, 1)
  assert.equal(delay(), null)
  clock.toggle()
  assert.equal(delay(), 3 * 60_000)
  advance(3 * 60_000)
  wake()
  assert.equal(notices.length, 2)
  assert.equal(saves.at(-1).count, 1)
  assert.equal(clock.label(), '开始专注')
  clock.toggle()
  assert.equal(delay(), 40 * 60_000)
  clock.reset()
  assert.equal(saves.at(-1).count, 1)
  assert.equal(delay(), null)
  assert.equal(clock.label(), '开始专注')
})

const running = {
  phase: 'focus',
  duration: 60_000,
  until: noon + 12_345,
  remaining: 0,
  day: 20270107,
  count: 2,
}

test('restoring a running clock credits one completion after a delayed wake', (t) => {
  const { clock, notices, delay, advance, wake, saves } = fixture(t, running)
  clock.configure(25, 5)
  assert.equal(delay(), 12_345)
  advance(6 * 60 * 60_000)
  wake()
  clock.configure(25, 5)
  assert.equal(clock.label(), '开始休息')
  assert.equal(saves.length, 1)
  assert.equal(saves[0].count, 3)
  assert.equal(notices.length, 1)
})

test('a restored pause does not count time spent with the app closed', (t) => {
  const { clock, notices, delay, advance } = fixture(t, { ...running, until: 0, remaining: 9012 })
  clock.configure(25, 5)
  advance(1_000_000)
  assert.equal(clock.label(), '继续专注')
  clock.toggle()
  assert.equal(delay(), 9012)
  assert.deepEqual(notices, [])
})

test('an old expired session cannot credit a future day or emit a stale prompt', (t) => {
  const { clock, notices, saves } = fixture(t, running, new Date(2027, 0, 8, 2).getTime())
  clock.configure(25, 5)
  assert.equal(clock.label(), '开始专注')
  assert.equal(saves[0].count, 0)
  assert.equal(saves[0].day, 20270108)
  assert.deepEqual(notices, [])
})

test('the date of completion determines the count for an overnight focus session', (t) => {
  const now = new Date(2027, 0, 8, 0, 0, 10).getTime()
  const { clock, saves } = fixture(t, { ...running, until: now - 2000 }, now)
  clock.configure(25, 5)
  assert.equal(saves[0].count, 1)
  assert.equal(saves[0].day, 20270108)
})

test('invalid durations and inconsistent stored timers return to the idle state', (t) => {
  const { clock, saves, delay } = fixture(t, { ...running, remaining: 10_000 })
  clock.configure(121, -1)
  assert.equal(clock.label(), '开始专注')
  clock.toggle()
  assert.equal(delay(), 25 * 60_000)
  clock.reset()
  clock.configure(120, 30)
  clock.toggle()
  assert.equal(saves.at(-1).duration, 7_200_000)
})
