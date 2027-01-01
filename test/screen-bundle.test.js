import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeScreens, encodeScreens, publicScreen, restoreScreen } from '../web/screen-bundle.js'
import { displayWorkspace } from '../web/display-layout.js'
import { sceneWorkspace } from '../web/scenes.js'
import { workspace, presets, layoutFields } from '../web/workspace.js'

const rule = { when: 'focus', slot: 2, start: 400, end: 900 }
const box = [230, 520, 2400, 2600]
const profile = {
  ...presets[0],
  frames: { home: { usage: box, dial: box, app0: box, ext2: box, baidu: 0, netease: box, qq: 0 } },
  forms: {
    home: {
      usage: {
        group: 1,
        parents: [2],
        rotate: 6,
        visibleWhen: 'time',
        fromMinute: 400,
        toMinute: 500,
      },
      dial: { group: 1, parents: [2], strokeColor: '#aa4411' },
      app0: { group: 3, parents: [2], shadow: 15 },
      ext2: { group: 3, parents: [2], locked: true },
      netease: { group: 2, opacity: 92 },
    },
  },
}
function current(i) {
  return i ? presets[i] : profile
}
const memory = {
  state: {
    active: 2,
    clock: { day: 5 },
    features: ['link'],
    snippets: [{ title: 'private' }],
    switches: [rule],
  },
  sceneStatus: () => ({ defaultSlot: 1 }),
  current,
}
test('layout sets export only the hand-picked slot, declarative rules and built-in visual controls', () => {
  const publicData = publicScreen(memory)
  assert.equal(publicData.active, 1)
  assert.deepEqual(publicData.switches, [rule])
  assert.deepEqual(publicData.profiles[0].forms.home, {
    usage: { group: 1, rotate: 6, visibleWhen: 'time', fromMinute: 400, toMinute: 500 },
    dial: { group: 1, strokeColor: '#aa4411' },
  })
  const text = encodeScreens([publicData, publicData])
  assert.deepEqual(decodeScreens(text), [publicData, publicData])
  assert.doesNotMatch(text, /private|features|snippets|app0|ext2|baidu|netease|qq|clock/)
  assert.equal(profile.forms.home.app0.group, 3)
  assert.deepEqual(profile.forms.home.usage.parents, [2])
})
test('layout sets reject additional data, unknown triggers, invalid ranges and software bindings', () => {
  const valid = JSON.parse(encodeScreens([publicScreen(memory)]))
  for (const change of [
    (d) => (d.version = 2),
    (d) => (d.screens = []),
    (d) => (d.screens = new Array(33).fill(d.screens[0])),
    (d) => (d.screens[0].name = 'private'),
    (d) => (d.screens[0].features = ['link']),
    (d) => (d.screens[0].active = 4),
    (d) => (d.screens[0].switches[0].when = 'arbitrary'),
    (d) => (d.screens[0].profiles[0].wallpaper = 'file:///secret'),
    (d) => (d.screens[0].profiles[0].forms.home.usage.rotate = 500),
    (d) => (d.screens[0].profiles[0].frames.home.unsupported = box),
    (d) => (d.screens[0].profiles[0].frames.home.ext1 = box),
    (d) => (d.screens[0].profiles[0].frames.home.app1 = box),
    (d) => (d.screens[0].profiles[0].frames.home.qq = 0),
    (d) => (d.screens[0].profiles[0].forms.home.app1 = { shape: 'circle' }),
  ]) {
    const copy = structuredClone(valid)
    change(copy)
    assert.equal(decodeScreens(JSON.stringify(copy)), null)
  }
  assert.equal(decodeScreens('['), null)
  assert.equal(decodeScreens(' '.repeat(4 * 1024 * 1024 + 1)), null)
})
test('restoring keeps local and extension positions and isolates colliding group IDs', () => {
  const local = { profiles: [profile, presets[1], presets[2]] }
  const imported = publicScreen(memory)
  imported.profiles[0].forms.home.usage.group = 3
  imported.profiles[0].forms.home.dial.group = 3
  const saved = restoreScreen(imported, local)
  const { frames, forms } = saved.profiles[0]
  assert.ok(layoutFields({ frames, forms }))
  assert.deepEqual(frames.home.app0, box)
  assert.equal(frames.home.qq, 0)
  assert.equal(forms.home.app0.group, forms.home.ext2.group)
  assert.equal(forms.home.ext2.locked, true)
  assert.equal(forms.home.app0.shadow, 15)
  assert.equal(forms.home.usage.group, 3)
  assert.notEqual(forms.home.app0.group, 3)
  assert.deepEqual(forms.home.app0.parents, forms.home.ext2.parents)
  assert.equal(forms.home.app0.parents[0], forms.home.netease.group)
  assert.deepEqual(local.profiles[0].forms.home.app0.parents, [2])
})
test('restoring writes once per screen, preserves component selections and rejects failed writes', async () => {
  for (const native of [false, true]) {
    let writes = 0,
      refuse = true
    const write = async () => {
      writes++
      return !refuse
    }
    const base = await workspace({ read: () => null, write }, assert.fail)
    let prefs = base
    if (native) {
      const screen = { name: 'A', id: 'a'.repeat(64), width: 1000, height: 800 }
      prefs = displayWorkspace(base, {
        request: async (method) =>
          method === 'display.current' ? screen : method === 'display.load' ? null : write(),
        changed() {},
        busy: () => false,
        notify: assert.fail,
      })
      await prefs.checkDisplay()
    }
    prefs = sceneWorkspace(prefs, {
      context: () => ({ now: new Date() }),
      notify() {},
      busy: () => false,
      apply() {},
    })
    const incoming = publicScreen(memory)
    assert.equal(await prefs.restorePresets(incoming), false)
    assert.equal(writes, 1)
    assert.equal(prefs.state.active, 0)
    assert.deepEqual(prefs.current(0).frames, {})
    refuse = false
    assert.ok(await prefs.restorePresets(incoming))
    assert.equal(writes, 2)
    assert.deepEqual(prefs.current(0).forms, incoming.profiles[0].forms)
    assert.deepEqual(prefs.state.switches, [rule])
    assert.equal(prefs.state.active, 1)
  }
})
