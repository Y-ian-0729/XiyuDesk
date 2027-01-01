import test from 'node:test'
import assert from 'node:assert/strict'
import { measure, measuring, sampleScripts, registerCalls } from '../web/modules.js'
import { partRows } from '../web/resources.js'

test('script counters exclude children, failed calls and promise waits do not strand a lease', (t) => {
  let t1 = 0
  t.mock.method(performance, 'now', () => t1)
  assert.equal(measuring, false)
  registerCalls('notes', 'tasks')
  const a = sampleScripts(),
    b = sampleScripts()
  const answer = measure('notes', () => {
    t1 += 2
    assert.throws(() =>
      measure('tasks', () => {
        t1 += 5
        throw Error('sample')
      }),
    )
    t1 += 4
    return Promise.resolve(7)
  })
  t1 += 200
  assert.deepEqual(a.read(), { notes: { ms: 6, calls: 1 }, tasks: { ms: 5, calls: 1 } })
  a.close()
  a.close()
  assert(measuring)
  assert.equal(b.read().notes.ms, 6)
  b.close()
  assert(!measuring)
  const c = sampleScripts()
  assert.equal(c.read().notes.ms, 0)
  c.close()
  return answer
})
const installed = {
  notes: { version: '1.0.0', size: 100 },
  weather: { version: '1.0.0' },
  tasks: { version: '1.0.0' },
}
function snapshot(at, ms, bytes) {
  return {
    local: ['left', 'right'].map((key, i) => ({
      key,
      name: key,
      at,
      counts: { notes: { ms: ms + i, calls: ms }, weather: { ms: 0, calls: 0 } },
      versions: { notes: '1.0.0' },
    })),
    remote: {
      traffic: { weather: { sent: 5, received: bytes } },
      cache: { notes: 40, weather: 100 },
    },
  }
}
const rows = (after, before) =>
  partRows(installed, after.local, after.remote, before, (id) => id === 'notes')
test('two windows add only own synchronous times while service bytes and decoded cache count once', () => {
  const a = snapshot(1000, 0, 0),
    b = snapshot(3000, 2, 1024)
  const [notes, weather, task] = rows(b, a)
  assert.equal(notes.script, 2)
  assert.equal(notes.calls, 4)
  assert.equal(notes.views.length, 2)
  assert.equal(notes.cache, 40)
  assert.equal(notes.size, 100)
  assert.equal(notes.bytes, null)
  assert.equal(weather.bytes, 1029)
  assert.equal(weather.speed, 512)
  assert.equal(weather.script, 0)
  assert.equal(task.script, null)
  assert.equal(task.cache, null)
})
test('missing samples, stale processes and changed versions never create fake rates', () => {
  const a = snapshot(1000, 9, 9000),
    b = snapshot(3000, 5, 40)
  assert.equal(rows(a)[0].script, null)
  assert.equal(rows(b, a)[0].script, null)
  assert.equal(rows(b, a)[1].speed, null)
  assert.equal(rows(snapshot(30000, 19, 18000), a)[1].speed, null)
  b.local.forEach((x) => (x.versions.notes = '0.24.0'))
  assert.equal(rows(snapshot(4000, 12, 600), b)[0].script, null)
})
