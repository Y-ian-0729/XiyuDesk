import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import {
  allowedCard,
  ids,
  initial,
  installed,
  localPacks,
  ownerOf,
  parsePacks,
  registry,
} from '../web/packs.js'

const key = 'xiyu.packs.v1'
const encode = (...installed) => JSON.stringify({ version: 2, installed })
const legacy = (...installed) => JSON.stringify({ version: 1, installed })

function memory(value = null, legacy = false) {
  return {
    value,
    legacy,
    writes: [],
    read() {
      return { value: this.value, legacy: this.legacy }
    },
    write(next, previous) {
      this.writes.push({ next, previous })
      if (previous !== this.value) return false
      this.value = next
      return true
    },
    watch(callback) {
      this.changed = callback
    },
  }
}

function local(entries = []) {
  const items = new Map(entries)
  return {
    getItem: (name) => items.get(name) ?? null,
    setItem: (name, value) => items.set(name, value),
  }
}

test('pack manifest has an explicit allowlist, canonical order and no cross-screen switch', () => {
  const bundled = [
    'sessions',
    'archive',
    'calendar',
    'tasks',
    'notes',
    'countdown',
    'focus',
    'moyi',
    'kmp',
    'explain',
    'translation',
    'apps',
    'dock',
    'organizer',
    'music',
    'weather',
    'resources',
    'wallpaper',
    'designer',
    'scenes',
    'studio',
    'software',
    'market',
    'extensions',
  ]
  assert.deepEqual(ids, bundled)
  assert.deepEqual(initial, ['sessions'])
  assert.deepEqual(parsePacks(encode()), [])
  assert.deepEqual(parsePacks(encode(...[...bundled].reverse())), bundled)
  assert.deepEqual(parsePacks(' { "installed": ["music","focus"], "version": 1 } '), [
    'focus',
    'music',
  ])
  for (const invalid of [
    '',
    '[',
    'null',
    '[]',
    '{}',
    '{"version":1}',
    '{"installed":[]}',
    '{"version":3,"installed":[]}',
    '{"version":"1","installed":[]}',
    '{"version":1,"installed":{}}',
    '{"version":1,"installed":[],"__proto__":{}}',
    '{"version":1,"installed":[],"source":"https://example.org/a.js"}',
    encode('music', 'music'),
    encode(...ids, 'designer'),
    encode('crossScreen'),
    encode('move'),
    encode('../music.js'),
    encode('constructor'),
    encode('__proto__'),
    encode('Music'),
    encode('studio\u0000'),
    encode(null),
    encode(false),
    encode(0),
    encode(['focus']),
    encode({ id: 'focus' }),
  ])
    assert.throws(() => parsePacks(invalid), invalid)
})

test('v1 expansion preserves exactly the old bundles, while v2 keeps individual choices independent', () => {
  const mappings = {
    sessions: ['sessions', 'archive'],
    agenda: ['calendar', 'tasks', 'notes', 'countdown'],
    focus: ['focus'],
    moyi: ['moyi'],
    kmp: ['kmp', 'explain', 'translation'],
    desktop: ['apps', 'dock', 'organizer'],
    music: ['music'],
    weather: ['weather'],
    resources: ['resources'],
    wallpaper: ['wallpaper'],
    designer: ['designer', 'scenes'],
    studio: ['studio', 'software'],
    market: ['market', 'extensions'],
  }
  for (const [id, children] of Object.entries(mappings)) {
    assert.deepEqual(parsePacks(legacy(id)), children, id)
    assert.throws(() => parsePacks(legacy(id, id)))
  }
  assert.deepEqual(parsePacks(legacy()), [])
  assert.deepEqual(parsePacks(legacy(...Object.keys(mappings).reverse())), ids)
  for (const id of ids) {
    assert.deepEqual(parsePacks(encode(id)), [id])
    if (!Object.hasOwn(mappings, id)) assert.throws(() => parsePacks(legacy(id)), id)
  }
  for (const retired of ['agenda', 'desktop']) assert.throws(() => parsePacks(encode(retired)))
  assert.throws(() => parsePacks(legacy('crossScreen')))
  assert.throws(() => parsePacks(legacy('agenda', 'calendar')))
})

test('v1 is expanded in memory and upgraded with its exact original text only on explicit changes', async () => {
  const previous = ' \n' + legacy('desktop', 'sessions', 'agenda') + '\r\n'
  const store = memory(previous)
  const ui = await registry(store, assert.fail)
  assert.deepEqual(ui.selected, [
    'sessions',
    'archive',
    'calendar',
    'tasks',
    'notes',
    'countdown',
    'apps',
    'dock',
    'organizer',
  ])
  assert.equal(ui.pending, false)
  await ui.save([...ui.selected].reverse())
  assert.equal(store.writes.length, 0)
  assert.equal(store.value, previous)
  await ui.save(['dock', 'notes', 'sessions'])
  const next = encode('sessions', 'notes', 'dock')
  assert.deepEqual(store.writes, [{ next, previous }])
  assert.equal(ui.pending, true)
  const restarted = await registry(store, assert.fail)
  assert.deepEqual(restarted.selected, ['sessions', 'notes', 'dock'])
  assert.equal(installed('archive'), false)
  assert.equal(allowedCard('tasks'), false)
  assert.equal(allowedCard('notes'), true)
  assert.equal(allowedCard('dock'), true)
  assert.equal(installed('apps'), false)
  assert.equal(installed('organizer'), false)
})

test('a v1 client cannot overwrite another window’s v2 choices', async () => {
  const store = memory(legacy('market'))
  const ui = await registry(store, assert.fail)
  const original = ui.selected
  assert.deepEqual(original, ['market', 'extensions'])
  store.value = encode('extensions')
  await assert.rejects(ui.save(['market'], original))
  assert.equal(store.value, encode('extensions'))
  await ui.refresh()
  assert.deepEqual(ui.selected, ['extensions'])
  await assert.rejects(ui.save([], original))
  assert.equal(store.value, encode('extensions'))
})

test('JS refuses ambiguous duplicate fields and oversized manifests like the Windows host', () => {
  assert.deepEqual(parsePacks(encode().padEnd(4096)), [])
  for (const text of [
    '{"version":2,"version":1,"installed":[]}',
    '{"version":1,"version":2,"installed":[]}',
    '{"version":2,"installed":["agenda"],"installed":[]}',
    '{"version":1,"installed":["crossScreen"],"installed":[]}',
    '{"version":1,"installed":[],"inst\\u0061lled":["music"]}',
    encode('focus').padEnd(4097),
  ])
    assert.throws(() => parsePacks(text), text.slice(0, 90))
})

test('fresh and upgraded profiles are initialized once before workspace edits', async () => {
  const fresh = memory()
  const current = await registry(fresh, assert.fail)
  assert.deepEqual(current.selected, initial)
  assert.deepEqual(fresh.writes, [{ next: encode('sessions'), previous: null }])
  fresh.legacy = true
  assert.deepEqual((await registry(fresh, assert.fail)).selected, initial)
  assert.equal(fresh.writes.length, 1)

  const old = memory(null, true)
  assert.deepEqual((await registry(old, assert.fail)).selected, ids)
  assert.equal(old.value, encode(...ids))
  const preview = memory(null, true)
  assert.deepEqual((await registry(preview, assert.fail, false)).selected, ids)
  assert.equal(preview.writes.length, 0)
})

function browserEvents(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else delete globalThis.window
  })
}

test('uninstall survives restart, leaves user documents intact and does not unload an active editor', async (t) => {
  browserEvents(t)
  const data = local([
    ['xiyu.widgets.v1', 'prior notes'],
    ['xiyu.workspace.v2', 'saved geometry'],
  ])
  const before = await registry(localPacks(data), assert.fail)
  assert.equal(allowedCard('notes'), true)
  await before.save([])
  assert.equal(before.pending, true)
  assert.deepEqual(before.selected, [])
  assert.equal(installed('notes'), true)
  assert.equal(data.getItem('xiyu.widgets.v1'), 'prior notes')
  assert.equal(data.getItem('xiyu.workspace.v2'), 'saved geometry')
  const after = await registry(localPacks(data), assert.fail)
  assert.deepEqual(after.selected, [])
  assert.equal(after.pending, false)
  assert.ok(ids.every((name) => !installed(name)))
  assert.equal(allowedCard('notes'), false)
  assert.equal(allowedCard('usage'), true)
  await after.save(['music', 'notes'])
  const next = await registry(localPacks(data), assert.fail)
  assert.deepEqual(next.selected, ['notes', 'music'])
  assert.equal(allowedCard('notes'), true)
  assert.equal(allowedCard('music'), true)
  assert.equal(allowedCard('dock'), false)
})

test('each optional card follows its owning pack, including application and extension slots', async () => {
  const groups = {
    calendar: ['calendar'],
    tasks: ['tasks'],
    notes: ['notes'],
    countdown: ['countdown'],
    focus: ['focus'],
    dock: ['dock'],
    music: ['music'],
    weather: ['weather'],
    resources: ['resources'],
    moyi: ['moyiWrite', 'moyiMood', 'moyiReview'],
    explain: ['kmpAsk'],
    kmp: ['kmpCards', 'kmpReview'],
    software: ['netease', 'qq', 'baidu', 'app0', 'app1', 'app2', 'app3', 'app4'],
    extensions: ['ext0', 'ext1', 'ext2', 'ext3', 'ext4', 'ext5'],
  }
  for (const chosen of Object.keys(groups)) {
    await registry(memory(encode(chosen)), assert.fail)
    for (const [owner, cards] of Object.entries(groups))
      for (const card of cards) {
        assert.equal(ownerOf(card), owner)
        assert.equal(allowedCard(card), chosen === owner, card)
      }
    assert.equal(allowedCard('usage'), true)
    assert.equal(allowedCard('composer'), true)
  }
})

test('malformed storage replies and corrupt documents lock editing and never trigger a rewrite', async () => {
  for (const bad of [
    null,
    {},
    { value: null, legacy: 1 },
    { value: [], legacy: false },
    { value: '{', legacy: true },
    { value: '{"version":3,"installed":[]}', legacy: true },
    { value: encode('crossScreen'), legacy: false },
    { value: encode('agenda'), legacy: false },
    { value: legacy('calendar'), legacy: true },
    { value: encode('music', 'music'), legacy: false },
    new Error('read blocked'),
  ]) {
    const storage = memory()
    storage.read = () => {
      if (bad instanceof Error) throw bad
      return bad
    }
    const messages = []
    const ui = await registry(storage, (message) => messages.push(message))
    assert.equal(ui.locked, true)
    assert.ok(messages.length)
    assert.ok(!installed('studio') && !allowedCard('app0'))
    await assert.rejects(ui.save(['studio']))
    assert.equal(storage.writes.length, 0)
  }
})

test('a concurrent first launch adopts the winning snapshot, while failed initialization remains read-only', async () => {
  for (const throwing of [true, false]) {
    const storage = memory()
    storage.write = () => {
      storage.value = encode('music')
      if (throwing) throw Error('stale')
      return false
    }
    const ui = await registry(storage, assert.fail)
    assert.deepEqual(ui.selected, ['music'])
    assert.equal(ui.locked, false)
    const denied = memory()
    denied.write = () => {
      if (throwing) throw Error('disk full')
      return false
    }
    const errors = []
    const locked = await registry(denied, (message) => errors.push(message))
    assert.equal(locked.locked, true)
    assert.ok(errors.length)
    assert.equal(denied.value, null)
    await assert.rejects(locked.save(['wallpaper']))
  }
})

test('writes preserve the exact previous snapshot, skip unchanged choices and ignore caller mutations', async () => {
  const raw = ' { "installed" : ["music","focus"], "version":1 }\n'
  const storage = memory(raw)
  const ui = await registry(storage, assert.fail)
  ui.selected.splice(0)
  assert.deepEqual(ui.selected, ['focus', 'music'])
  await ui.save(['music', 'focus'])
  await assert.rejects(ui.save(['crossScreen']))
  await assert.rejects(ui.save(['music', 'music']))
  assert.equal(storage.writes.length, 0)
  const list = ['designer', 'sessions']
  await ui.save(list)
  list.pop()
  assert.deepEqual(ui.selected, ['sessions', 'designer'])
  assert.deepEqual(storage.writes, [{ next: encode('sessions', 'designer'), previous: raw }])
  assert.equal(ui.pending, true)
  await ui.save(['focus', 'music'])
  assert.equal(ui.pending, false)
})

test('storage rejection leaves the previous selection intact and releases the save lock for retry', async () => {
  for (const throwing of [true, false]) {
    const store = memory(encode('focus'))
    const ui = await registry(store, assert.fail)
    const write = store.write
    store.write = () => {
      if (throwing) throw Error('denied')
      return false
    }
    await assert.rejects(ui.save(['studio']))
    assert.equal(ui.pending, false)
    assert.deepEqual(ui.selected, ['focus'])
    store.write = write
    await ui.save(['notes'])
    assert.equal(store.value, encode('notes'))
    assert.equal(ui.pending, true)
  }
})

test('a second save cannot overwrite an unacknowledged first write', async () => {
  const store = memory(encode('focus'))
  const ui = await registry(store, assert.fail)
  let resume
  const waiting = new Promise((resolve) => {
    resume = resolve
  })
  const write = store.write.bind(store)
  store.write = async (...args) => {
    await waiting
    return write(...args)
  }
  const first = ui.save(['notes'])
  try {
    await assert.rejects(ui.save(['designer']))
    assert.deepEqual(ui.selected, ['focus'])
  } finally {
    resume()
  }
  await first
  assert.equal(store.value, encode('notes'))
  assert.equal(store.writes.length, 1)
})

test('external changes refresh the pending selection but reject stale editor commits', async () => {
  const store = memory(encode('music'))
  const messages = []
  const ui = await registry(store, (note) => messages.push(note))
  const original = ui.selected
  store.value = encode('focus')
  await store.changed()
  assert.equal(ui.pending, true)
  assert.ok(messages.length > 0)
  assert.deepEqual(ui.selected, ['focus'])
  assert.equal(installed('music'), true)
  assert.equal(installed('focus'), false)
  await assert.rejects(ui.save(['studio'], original))
  assert.equal(store.writes.length, 0)
  store.value = encode('market')
  await assert.rejects(ui.save(['studio']))
  assert.equal(store.value, encode('market'))
  await ui.refresh()
  assert.deepEqual(ui.selected, ['market'])
  store.value = '['
  await ui.refresh()
  assert.equal(ui.locked, true)
  assert.deepEqual(ui.selected, ['market'])
  await assert.rejects(ui.save([]))
  assert.equal(store.value, '[')
})

test('a delayed read begun before a successful save cannot roll back the selected packs', async () => {
  const store = memory(encode())
  const ui = await registry(store, assert.fail)
  const read = store.read.bind(store)
  let resume
  const waiting = new Promise((resolve) => {
    resume = resolve
  })
  store.read = async () => {
    const old = read()
    await waiting
    return old
  }
  const refresh = ui.refresh()
  await nextTurn()
  const save = ui.save(['music'])
  await nextTurn()
  resume()
  await Promise.all([refresh, save])
  assert.equal(store.value, encode('music'))
  assert.deepEqual(ui.selected, ['music'])
  assert.equal(ui.pending, true)
  await ui.save(['focus'])
  assert.equal(store.value, encode('focus'))
})

test('browser storage checks exact legacy keys and compares before replacing a snapshot', async () => {
  const data = local([
    ['xiyu.unknown.v1', '1'],
    ['unrelated', 'ignored'],
  ])
  const packs = localPacks(data)
  assert.deepEqual(packs.read(), { legacy: false, value: null })
  assert.equal(localPacks(data, true).read().legacy, true)
  for (const kind of [
    'workspace.v1',
    'workspace.v2',
    'studio.v1',
    'widgets.v1',
    'moyi.v1',
    'kmp.v1',
    'dock.v1',
    'cross-screen.v1',
    'market.v1',
  ]) {
    assert.equal(localPacks(local([['xiyu.' + kind, '{}']])).read().legacy, true, kind)
  }
  const winners = await Promise.all([
    packs.write(encode('music'), null),
    packs.write(encode('notes'), null),
  ])
  assert.equal(winners.filter(Boolean).length, 1)
  const value = packs.read().value
  assert.equal(await packs.write(encode('market'), null), false)
  assert.equal(packs.read().value, value)
  assert.equal(await packs.write(encode(), value), true)
  assert.equal(data.getItem('unrelated'), 'ignored')
})

test('a rejected stale refresh cannot lock out an already loaded newer snapshot', async () => {
  const store = memory(encode('focus'))
  const ui = await registry(store, assert.fail)
  const read = store.read.bind(store)
  let fail
  store.read = () =>
    new Promise((_, reject) => {
      fail = reject
    })
  const slow = ui.refresh()
  await nextTurn()
  store.read = read
  store.value = encode('notes')
  await ui.refresh()
  fail(Error('older attempt failed'))
  await slow
  assert.equal(ui.locked, false)
  assert.deepEqual(ui.selected, ['notes'])
  await ui.save(['music'])
  assert.equal(store.value, encode('music'))
})

test('browser notifications follow only manifest edits and storage clears', (t) => {
  browserEvents(t)
  let updates = 0
  localPacks(local()).watch(() => updates++)
  const send = (key) => window.dispatchEvent(Object.assign(new Event('storage'), { key }))
  send('xiyu.widgets.v1')
  send('xiyu.packs.v2')
  assert.equal(updates, 0)
  send(key)
  assert.equal(updates, 1)
  send(null)
  assert.equal(updates, 2)
})
