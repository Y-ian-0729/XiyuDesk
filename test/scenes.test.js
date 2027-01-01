import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matches, parseTime, validSwitches, asTime } from '../web/conditions.js'
import { sceneWorkspace } from '../web/scenes.js'
import { displayWorkspace, readLayout } from '../web/display-layout.js'
import {
  workspace,
  validateProfile,
  encodeLook,
  decodeLook,
  presets,
  shareCode,
  readCode,
} from '../web/workspace.js'
const rule = { slot: 1, when: 'time', start: 1260, end: 420 }
const ctx = (h, m = 0) => ({ now: new Date(2027, 0, 2, h, m), width: 1400, height: 1000 })
test('scene windows include the start, exclude the end and allow crossing midnight', () => {
  for (let m = 0; m < 1440; m++) {
    assert.equal(parseTime(asTime(m)), m)
    const at = ctx(Math.floor(m / 60), m % 60)
    assert.equal(matches('time', at, 1260, 420), m >= 1260 || m < 420)
    assert.equal(matches('time', at, 540, 1080), m >= 540 && m < 1080)
    assert.notEqual(matches('night', at), matches('day', at))
  }
  assert.equal(matches('weekend', ctx(12)), true)
  assert.equal(matches('workday', ctx(12)), false)
  for (const key of ['focus', 'running', 'waiting']) {
    assert.ok(matches(key, { ...ctx(12), [key]: true }))
    assert.ok(!matches(key, ctx(12)))
  }
  assert.ok(matches('quiet', ctx(12)) && matches('idle', ctx(12)))
  assert.ok(matches('narrow', ctx(12)) && matches('wide', { ...ctx(12), width: 1900 }))
  for (const v of ['24:00', '12:61', '19:00:00', '03:02x']) assert.equal(parseTime(v), null)
})
test('per-screen preferences are strictly bounded and contain no shared data', () => {
  for (const p of presets) {
    const { forms, frames, ...style } = p
    assert.deepEqual(decodeLook(encodeLook(p)), style)
  }
  const data = {
    version: 1,
    profiles: [null, null, null],
    active: 1,
    looks: [encodeLook(presets[0]), null, null],
    switches: [rule],
  }
  const read = (patch) => readLayout(JSON.stringify({ ...data, ...patch }))
  assert.deepEqual(read({}), data)
  for (const patch of [
    { version: 2 },
    { active: 3 },
    { other: 0 },
    { looks: [null, null] },
    { looks: [new Array(15).fill(90), null, null] },
    { switches: Array(7).fill(rule) },
  ])
    assert.throws(() => read(patch))
  for (const patch of [
    { slot: -1 },
    { start: 1440 },
    { end: 1260 },
    { start: 0.2 },
    { when: 'eval' },
    { private: true },
  ])
    assert.equal(validSwitches([{ ...rule, ...patch }]), false)
})
test('component conditions are declarative and survive theme sharing without screen rules', () => {
  const form = {
    visibleWhen: 'time',
    fromMinute: 1290,
    toMinute: 45,
    rotate: 17,
    shadow: 52,
    stroke: 3,
    strokeColor: '#36FFFF',
  }
  const make = (value) => ({
    ...presets[0],
    frames: { home: { usage: [100, 200, 1000, 2000] } },
    forms: { home: { usage: value } },
  })
  const share = shareCode({ ...make(form), switches: [rule] })
  assert.deepEqual(readCode(share), make(form))
  assert.ok(!share.includes('switches'))
  for (const invalid of [
    { visibleWhen: 'constructor' },
    { visibleWhen: 'time' },
    { fromMinute: 500 },
    { ...form, toMinute: 1290 },
    { ...form, strokeColor: 'red' },
    { ...form, rotate: 181 },
    { ...form, parents: [1] },
  ])
    assert.equal(validateProfile(make(invalid)), null)
})
test('automatic changes are temporary and edits target the visible preset', async () => {
  let stored,
    context = ctx(23),
    busy = false
  const prefs = await workspace(
    {
      read: () => null,
      write: (v) => {
        stored = v
        return true
      },
    },
    assert.fail,
  )
  const app = sceneWorkspace(prefs, {
    context: () => context,
    busy: () => busy,
    apply() {},
    notify() {},
  })
  app.update({ switches: [rule] })
  app.evaluate()
  assert.equal(app.state.active, 1)
  assert.equal(prefs.state.active, 0)
  app.edit({ palette: 'gold' })
  assert.equal(prefs.state.profiles[1].palette, 'gold')
  assert.equal(prefs.state.profiles[0].palette, 'tide')
  busy = true
  context = ctx(12)
  app.evaluate()
  assert.equal(app.state.active, 1)
  busy = false
  app.evaluate()
  assert.equal(app.state.active, 0)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(JSON.parse(stored).switches, [rule])
  assert.equal(JSON.parse(stored).active, 0)
})
test('a secondary screen with a damaged file cannot become an automation leader or overwrite defaults', async () => {
  const base = await workspace({ read: () => null, write: assert.fail }, assert.fail)
  const seen = []
  const app = displayWorkspace(base, {
    request: async (method) =>
      method === 'display.current'
        ? {
            id: 'b'.repeat(64),
            width: 1920,
            height: 1080,
            name: '显示器 2',
            multi: true,
            leader: false,
          }
        : '{"version":9}',
    busy: () => false,
    notify: (text) => seen.push(text),
    changed: assert.fail,
  })
  await app.checkDisplay()
  assert.equal(app.describe().leader, false)
  assert.equal(app.update({ active: 1 }), false)
  assert.equal(app.edit({ frames: {} }), false)
  assert.equal(base.state.active, 0)
  assert.equal(seen.length, 3)
})

test('entering and leaving multi-screen mode drops other windows’ cached display documents', async () => {
  const base = await workspace({ read: () => null, write: assert.fail }, assert.fail)
  const a = { id: 'a'.repeat(64), width: 1920, height: 1080, name: 'A' },
    b = { ...a, id: 'b'.repeat(64), name: 'B' }
  let target = b
  const docs = new Map()
  const reads = []
  const display = displayWorkspace(base, {
    request: async (method, params) => {
      if (method === 'display.current') return target
      assert.equal(params.id, target.id)
      if (method === 'display.load') {
        reads.push(target.name)
        return docs.get(params.id) ?? null
      }
      if (method === 'display.save') {
        docs.set(params.id, params.value)
        return true
      }
      assert.fail(method)
    },
    busy: () => false,
    notify: assert.fail,
    changed() {},
  })
  await display.checkDisplay()
  display.update({ active: 1 })
  await new Promise((resolve) => setImmediate(resolve))
  target = a
  await display.checkDisplay()
  target = { ...a, multi: true, leader: true }
  await display.checkDisplay()
  assert.equal(display.describe().multi, true)
  assert.equal(display.state.active, 0)
  docs.set(
    b.id,
    JSON.stringify({ version: 1, profiles: [null, null, null], active: 2, switches: [rule] }),
  )
  target = a
  await display.checkDisplay()
  target = b
  await display.checkDisplay()
  assert.deepEqual(reads, ['B', 'A', 'B'])
  assert.equal(display.state.active, 2)
  assert.deepEqual(display.state.switches, [rule])
  assert.equal(base.state.active, 0)
})
