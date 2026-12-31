import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openWidgetStore } from '../web/widget-store.js'
const wait = () => new Promise((done) => setImmediate(done))

test('widget persistence serializes saves, keeps newest content and separates fields', async () => {
  const saved = []
  let release
  const blocked = new Promise((done) => {
    release = done
  })
  const store = await openWidgetStore(
    {
      read: () => null,
      async write(text) {
        saved.push(JSON.parse(text))
        await blocked
        return true
      },
    },
    assert.fail,
  )
  const status = []
  store.observe((value) => status.push(value))
  const note = { pages: ['一'] }
  store.set('notes', note)
  note.pages[0] = '二'
  assert.equal(store.get('notes').pages[0], '一')
  store.set('notes', note)
  store.set('weather', { lat: 10, lon: 11 })
  store.set('weather', null)
  store.set('tasks', { items: [] })
  assert.equal(saved.length, 1)
  release()
  await wait()
  assert.deepEqual(saved[1], { version: 1, notes: { pages: ['二'] }, tasks: { items: [] } })
  assert.equal(saved.length, 2)
  assert.equal(status.at(-1), '已保存')
})
test('reject large and unknown widget values, retain unreadable or newer documents', async () => {
  for (const raw of [
    '{',
    '[]',
    '{"version":2}',
    '{"version":1,"notes":true}',
    '{"version":1,"private":{}}',
    undefined,
  ]) {
    let writes = 0
    const store = await openWidgetStore(
      {
        read: () => raw,
        write() {
          writes++
        },
      },
      () => {},
    )
    assert.equal(store.set('notes', {}), false)
    assert.equal(writes, 0)
  }
  const store = await openWidgetStore({ read: () => null, write: assert.fail }, () => {})
  assert.equal(store.set('__proto__', {}), false)
  assert.equal(store.set('notes', { pages: ['字'.repeat(22000)] }), false)
  assert.equal(store.get('notes'), null)
})
test('recover from a failed write while retaining unsaved local edits', async () => {
  let attempts = 0,
    latest
  const warnings = []
  const store = await openWidgetStore(
    {
      read: () => null,
      write(value) {
        if (!attempts++) throw new Error()
        latest = JSON.parse(value)
        return true
      },
    },
    (error) => warnings.push(error),
  )
  store.set('notes', { pages: ['重要'] })
  await wait()
  assert.equal(warnings.length, 1)
  store.set('tasks', { items: [] })
  await wait()
  assert.deepEqual(latest.notes.pages, ['重要'])
})
