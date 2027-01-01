import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as id } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { mergeDocuments } from '../server/links.js'
import { createWorkbench } from '../server/http.js'
import { createLinkService } from '../adapters/kmp/host.js'

const date = '2026-12-31'
const entry = (text, key = 'a') => ({
  id: key,
  at: date,
  updated: date,
  title: '日记',
  text,
  mood: null,
  weather: null,
  tags: [],
})
const book = (...entries) => ({ entries, tasks: [] })
const deck = (...cards) => ({ cards })
const card = { id: id(), question: 'q', answer: 'a', source: 's', due: '', last: '', interval: 0 }
const task = { id: id(), date, title: '清单', priority: 'medium', done: false }

test('Moyi diary-only sync preserves both task collections and their last shared baseline', async (t) => {
  const { send, put, get, restart } = await fixture(t)
  const scope = id()
  const peer = { version: 1, scope, rev: id(), ack: '', entries: [entry('原文')], tasks: [task] }
  await put(peer)
  await send('enable', { scope })
  assert.deepEqual((await send('probe', { entriesOnly: true })).moyi.counts, [1])
  const full = await send('plan', { local: book() })
  assert.deepEqual(full.next.tasks, [task])
  await send('commit', { token: full.token })
  const backup = await get('moyi.previous')
  const remote = { ...task, title: '来源修改' }
  const another = { ...task, id: id(), title: '新建的待办' }
  peer.tasks = [remote, another]
  peer.rev = id()
  peer.entries = [entry('来源日记')]
  await put(peer)
  await assert.rejects(send('plan', { entriesOnly: true, local: full.next }))
  const diary = await send('plan', { entriesOnly: true, local: { entries: full.next.entries } })
  assert.deepEqual(diary.next, { entries: peer.entries })
  assert.deepEqual(await get('moyi.previous'), backup)
  assert.deepEqual((await get('moyi.diary-previous')).local, { entries: full.next.entries })
  // Restart after only the journal was persisted. Recovery must not adopt
  // unobserved remote tasks, including an item unknown to the desktop.
  await restart()
  const resumed = await send('plan', { entriesOnly: true, local: diary.next })
  await send('commit', { token: resumed.token })
  assert.deepEqual((await get('moyi.state')).base.tasks, [task])
  const local = { entries: [entry('本地日记')] }
  const outbound = await send('plan', { entriesOnly: true, local })
  assert.equal((await send('commit', { token: outbound.token })).pending, true)
  const desk = await get('moyi.desk')
  assert.deepEqual(desk.tasks, peer.tasks)
  assert.deepEqual(desk.entries, local.entries)
  peer.entries = desk.entries
  peer.ack = desk.op
  peer.rev = id()
  await put(peer)
  await restart()
  const both = await send('plan', { local: { ...local, tasks: [{ ...task, title: '本地修改' }] } })
  assert.equal(both.count, 1)
  assert.equal(both.details[0].key, 'tasks')
  const includingTasks = await send('plan', { local: { ...local, tasks: [task] } })
  assert.deepEqual(includingTasks.next.tasks, peer.tasks)
  await assert.rejects(send('plan', { entriesOnly: true, local }), /上次待办/)
})

test('first diary-only connection does not prime a destructive task sync', async (t) => {
  const { send, put, get, restart } = await fixture(t)
  const scope = id()
  const peer = { version: 1, scope, rev: id(), ack: '', entries: [entry('日记')], tasks: [task] }
  await put(peer)
  await send('enable', { scope })
  const plan = await send('plan', {
    local: { entries: [] },
    entriesOnly: true,
    missing: ['entries'],
  })
  assert.deepEqual(plan.next, { entries: peer.entries })
  await send('commit', { token: plan.token })
  assert.deepEqual((await get('moyi.state')).base.tasks, [])
  await restart()
  const merged = await send('plan', {
    local: { entries: peer.entries, tasks: [] },
    missing: ['tasks'],
  })
  assert.deepEqual(merged.next.tasks, [task])
})

test('three way merge handles insert, update, delete, delete/edit, protected and duplicate data', () => {
  const a = entry('旧'),
    b = entry('修改'),
    c = entry('另一端'),
    d = entry('独立', 'b')
  const merge = (local, remote, choice) => mergeDocuments('moyi', book(a), local, remote, choice)
  assert.deepEqual(merge(book(a, d), book(b)).next, book(b, d))
  assert.deepEqual(merge(book(), book(a)).target, book())
  assert.deepEqual(merge(book(a, d), book()).next, book(d))
  assert.equal(merge(book(b), book(c)).conflicts.length, 1)
  assert.deepEqual(merge(book(b), book(c), 'local').target, book(b))
  assert.deepEqual(merge(book(b), book(), 'both').target, book(b))
  assert.deepEqual(merge(book(b), book(), 'remote').next, book())
  const both = merge(book(b), book(c), 'both').next
  assert.equal(new Set(both.entries.map((e) => e.id)).size, 2)
  assert.deepEqual(
    both.entries.map((e) => e.text),
    ['修改', '另一端'],
  )
  const blocked = { ...book(a), protectedEntries: ['a'] }
  assert.equal(merge(book(b), blocked).conflicts[0].readOnly, true)
  assert.deepEqual(merge(book(b), blocked, 'both').target.entries[1], a)
  assert.deepEqual(merge(book(b), { ...book(), protectedEntries: ['a'] }).target, book())
  assert.throws(() => merge(book(b, b), book(a)))
  assert.throws(() => merge(book({ ...b, secret: 1 }), book(a)))
  assert.throws(() => merge({ ...book(), tasks: [{ ...task, date: '2026-02-30' }] }, book(a)))
  assert.throws(() =>
    mergeDocuments('kmp', null, deck({ ...card, answer: 'x'.repeat(32001) }), deck()),
  )
})
test('v14 libraries adopt peer IDs, preserve repeatable identity and do not corrupt SRS', () => {
  const { id: unused, ...legacy } = card
  const cards = mergeDocuments('kmp', null, deck(legacy), deck(card)).next
  assert.deepEqual(cards, deck(card))
  const reviewed = { ...card, interval: 3, due: '2027-01-03', last: date }
  assert.deepEqual(mergeDocuments('kmp', cards, deck(reviewed), cards).target, deck(reviewed))
  const here = { ...book(), tasks: [{ date, title: '清单', done: false }] }
  const remote = { ...book(), tasks: [task] }
  assert.deepEqual(mergeDocuments('moyi', null, here, remote).next, remote)
  const one = mergeDocuments(
    'moyi',
    remote,
    { ...book(), tasks: [{ ...task, done: true }] },
    remote,
  )
  assert.equal(one.target.tasks[0].id, task.id)
  assert.equal(one.target.tasks[0].done, true)
})

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'xiyu-test-'))
  const token = '6'.repeat(64)
  const start = () =>
    createWorkbench({
      desktopToken: '5'.repeat(64),
      personal: true,
      links: { root, token },
    }).listen(0, '127.0.0.1')
  let server = start()
  await once(server, 'listening')
  t.after(async () => {
    await server.shutdown()
    await rm(root, { recursive: true, force: true })
  })
  const origin = () => 'http://127.0.0.1:' + server.address().port
  const raw = (body, more = {}) =>
    fetch(origin() + '/api/links', {
      method: 'POST',
      headers: {
        'x-xiyu-links': token,
        origin: origin(),
        'content-type': 'application/json',
        ...more,
      },
      body: JSON.stringify(body),
    })
  const send = async (action, params = {}, kind = 'moyi') => {
    const response = await raw({ action, kind, ...params })
    const result = await response.json()
    if (response.status !== 200) throw Error(result.error)
    return result
  }
  const restart = async () => {
    await server.shutdown()
    server = start()
    await once(server, 'listening')
  }
  const put = (value) => writeFile(join(root, 'moyi.peer.json'), JSON.stringify(value))
  const get = (name) => readFile(join(root, name + '.json'), 'utf8').then(JSON.parse)
  return { raw, send, root, put, get, restart, origin }
}
test('loopback credential, opt-in, conflict token, durable restarts, scope change, missed files, corruption', async (t) => {
  const { raw, send, put, get, restart, origin } = await fixture(t)
  for (const change of [
    { origin: 'null' },
    { 'x-xiyu-links': 'bad' },
    { 'content-type': 'text/plain' },
  ])
    assert.equal((await raw({ action: 'probe' }, change)).status, 403)
  assert.equal((await fetch(origin() + '/moyi.peer.json')).status, 404)
  await assert.rejects(send('forget', {}, '../root'))
  const scope = id()
  const peer = { version: 1, scope, rev: id(), ack: '', ...book(entry('私有内容')) }
  await put(peer)
  const status = await send('probe')
  assert.ok(!JSON.stringify(status).includes('私有内容'))
  assert.ok(!status.moyi.enabled)
  await assert.rejects(send('plan', { local: book() }))
  await send('enable', { scope })
  const plan = await send('plan', { local: book(), missing: ['entries'] })
  assert.deepEqual(plan.next.entries, peer.entries)
  const confirmed = await send('commit', { token: plan.token })
  assert.equal(confirmed.pending, false)
  await restart()
  await assert.rejects(send('plan', { local: book(), missing: ['entries'] }), /缺失/)
  const local = book(entry('新的一天'))
  const stale = await send('plan', { local })
  peer.rev = id()
  peer.entries = [entry('第二端')]
  await put(peer)
  assert.ok((await send('commit', { token: stale.token })).retry)
  const conflict = await send('plan', { local })
  assert.equal(conflict.count, 1)
  await assert.rejects(send('plan', { local: book(), choice: 'both', token: conflict.token }))
  const resolved = await send('plan', { local, choice: 'both', token: conflict.token })
  assert.equal(resolved.next.entries.length, 2)
  await send('commit', { token: resolved.token })
  const outgoing = await get('moyi.desk')
  assert.equal(outgoing.base, peer.rev)
  assert.equal(outgoing.entries.length, 2)
  assert.equal((await get('moyi.previous')).local.entries[0].text, '新的一天')
  await put({ ...peer, scope: id() })
  assert.ok((await send('probe')).moyi.mismatch)
  await assert.rejects(send('plan', { local }))
  await put({ ...peer, blocked: 'locked', entries: [] })
  assert.ok((await send('probe')).moyi.error)
  await assert.rejects(send('plan', { local }))
  await put({ bad: true })
  await assert.rejects(send('plan', { local }))
  await send('pause')
  await assert.rejects(get('moyi.desk'))
  await send('forget')
  await assert.rejects(get('moyi.previous'))
  await assert.rejects(get('moyi.state'))
})
test('crash between saves and commit cannot propagate an obsolete deletion or a retracted lock', async (t) => {
  const { send, put, restart, get } = await fixture(t)
  const peer = { version: 1, scope: id(), rev: id(), ack: '', ...book(entry('first')) }
  const sync = async (local) => {
    const plan = await send('plan', { local })
    if (!plan.clean) assert.equal((await send('commit', { token: plan.token })).pending, false)
    return plan.next ?? local
  }
  await put(peer)
  await send('enable', { scope: peer.scope })
  const saved = await sync(book())
  await put({ ...peer, rev: id(), entries: [] })
  const removed = await send('plan', { local: saved })
  assert.deepEqual(removed.next, book())
  await restart()
  await put({ ...peer, rev: id() })
  const restored = await sync(removed.next)
  assert.deepEqual(restored, saved)
  await put({ ...peer, rev: id(), entries: [], protectedEntries: ['a'] })
  const redacted = await sync(saved)
  assert.deepEqual(redacted, book())
  await put({ ...peer, rev: id(), entries: [] })
  await sync(redacted)
  await assert.rejects(get('moyi.desk'))
  // An unsent local revision is quarantined even after the hidden object is deleted.
  await put({ ...peer, rev: id() })
  await sync(book())
  const pending = book(entry('local changes'))
  await put({ ...peer, rev: id(), entries: [], protectedEntries: ['a'] })
  const retained = await sync(pending)
  assert.deepEqual(retained, pending)
  await restart()
  await put({ ...peer, rev: id(), entries: [] })
  await sync(retained)
  await assert.rejects(get('moyi.desk'))
})

test('actual KMP host round trip, duplicate polls, ack and rev race across restarts', async (t) => {
  const { root, send, restart } = await fixture(t)
  const addon = createLinkService({ root })
  const peer = { version: 1, scope: id(), rev: id(), ack: '', cards: [card] }
  const poll = async () => JSON.parse(await addon.sync(JSON.stringify(peer))).desk
  const call = (action, params) => send(action, params, 'kmp')
  assert.equal(await poll(), null)
  await call('enable', { scope: peer.scope })
  const local = deck({ ...card, id: id(), question: '新题' })
  const { token, next } = await call('plan', { local })
  assert.equal(await poll(), null)
  assert.ok((await call('commit', { token })).pending)
  const pending = await poll()
  assert.deepEqual(pending.cards, next.cards)
  await restart()
  assert.ok((await call('plan', { local: next })).retry)
  peer.cards = pending.cards
  peer.rev = id()
  peer.ack = pending.op
  assert.equal(await poll(), null)
  const ack = await call('plan', { local: next })
  assert.equal(ack.next, null)
  assert.equal((await call('commit', { token: ack.token })).pending, false)
  assert.equal(await poll(), null)
  const removal = await call('plan', { local: deck(card) })
  await call('commit', { token: removal.token })
  assert.deepEqual((await poll()).cards, [card])
})
