import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile, readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createLinkService } from '../host.js'
import { createConnector } from '../link.js'
import { decode, gradeCard, replaceCards, snapshot } from '../cards.js'
import { validateCards, maxBytes } from '../protocol.js'

const workspace = 'temporary-workspace'
const key = 'kmp-study:v1:cards:' + workspace
const native = {
  id: '原卡片-001',
  q: '什么是任务？',
  a: '练习内容',
  source: '示例',
  created: 284,
  extra: '本地扩展',
}
const deskCard = {
  id: '__proto__',
  question: '汐屿题目',
  answer: '同步',
  source: '',
  due: '',
  last: '',
  interval: 0,
}
class Storage extends Map {
  getItem(key) {
    return this.get(key) ?? null
  }
  setItem(key, value) {
    this.set(key, String(value))
  }
  removeItem(key) {
    this.delete(key)
  }
}
async function fixture(t, params = {}) {
  const root = await mkdtemp(join(tmpdir(), 'xiyu-kmp-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storage = new Storage([[key, JSON.stringify([native])]])
  const service = createLinkService({ root })
  const call = async (method, data) => {
    const result = JSON.parse(await service[method](JSON.stringify(data)))
    await params.after?.(method, data, result)
    return result
  }
  const peerPath = join(root, 'kmp.peer.json')
  const peer = async () => JSON.parse(await readFile(peerPath, 'utf8'))
  const desk = async (cards, fields = {}) => {
    const { scope, rev } = await peer()
    const payload = { version: 1, scope, base: rev, op: randomUUID(), cards, ...fields }
    await writeFile(join(root, 'kmp.desk.json'), JSON.stringify(payload))
    return payload
  }
  const create = () => createConnector({ storage, call })
  return { root, storage, service, peerPath, peer, desk, create, link: create(), call }
}

test('explicit connection, native fields and revision survive reload, then clean disconnect', async (t) => {
  const f = await fixture(t)
  await f.link.step()
  assert.deepEqual(await readdir(f.root), [])
  await f.link.connect(workspace)
  const first = await f.peer()
  const stamp = (await stat(f.peerPath, { bigint: true })).mtimeNs
  assert.equal(first.cards[0].question, native.q)
  assert.equal(first.cards[0].id, native.id)
  assert.equal(first.ack, '')
  assert(!JSON.stringify(first).includes(workspace))
  assert(!JSON.stringify(first).includes('本地扩展'))
  const restart = f.create()
  f.link.dispose()
  await restart.step()
  assert.deepEqual(await f.peer(), first)
  assert.equal((await stat(f.peerPath, { bigint: true })).mtimeNs, stamp)
  await restart.disconnect()
  assert.deepEqual(await readdir(f.root), [])
  await restart.connect(workspace)
  assert.equal((await f.peer()).scope, first.scope)
})

test('full round trip, scheduled reviews, deletion, backup, and restore', async (t) => {
  const f = await fixture(t)
  await f.link.connect(workspace)
  const first = await f.peer()
  const edited = gradeCard({ ...first.cards[0], answer: '更新' }, 3, new Date(2027, 0, 1))
  const operation = await f.desk([deskCard, edited])
  await f.link.step()
  const second = await f.peer()
  assert.notEqual(second.rev, first.rev)
  assert.equal(second.ack, operation.op)
  assert.equal(second.cards[1].due, '2027-01-04')
  assert.deepEqual(JSON.parse(f.storage.get(key))[1], { ...native, a: '更新' })
  const raw = JSON.parse(f.storage.get(key))
  raw[1].a = '再次从 KMP 修改'
  f.storage.setItem(key, JSON.stringify(raw.slice(1)))
  await f.link.step()
  const third = await f.peer()
  assert.equal(third.ack, operation.op)
  assert.equal(third.cards.length, 1)
  assert.equal(third.cards[0].interval, 3)
  assert.equal(third.cards[0].answer, '再次从 KMP 修改')
  await f.desk([])
  await f.link.step()
  assert.deepEqual(JSON.parse(f.storage.get(key)), [])
  assert(await f.link.restore())
  assert.deepEqual((await f.peer()).cards, third.cards)
  assert(!(await readdir(f.root)).some((path) => path.endsWith('.tmp')))
})

test('wrong scope, previous revision and acknowledged operations cannot overwrite local data', async (t) => {
  const f = await fixture(t)
  await f.link.connect(workspace)
  const first = await f.peer()
  for (const wrong of [{ scope: randomUUID() }, { base: randomUUID() }]) {
    await f.desk([], wrong)
    await f.link.step()
    assert.deepEqual(await f.peer(), first)
  }
  const noop = await f.desk(first.cards)
  await f.link.step()
  assert.equal((await f.peer()).ack, noop.op)
  assert.equal((await f.peer()).rev, first.rev)
  await f.desk([], { op: noop.op })
  await f.link.step()
  assert.deepEqual(JSON.parse(f.storage.get(key)), [native])
  const other = { ...first, rev: randomUUID(), scope: randomUUID() }
  await f.call('sync', other)
  await f.link.disconnect()
  assert.deepEqual(await f.peer(), other)
})

test('recheck raw browser state and explicit enablement after awaiting a remote command', async (t) => {
  const params = {}
  const f = await fixture(t, params)
  await f.link.connect(workspace)
  const changed = { ...native, a: '并发更新' }
  params.after = (method) => {
    if (method === 'check') f.storage.setItem(key, JSON.stringify([changed]))
  }
  await f.desk([])
  await f.link.step()
  assert.deepEqual(JSON.parse(f.storage.get(key)), [changed])
  await f.link.step()
  assert.equal((await f.peer()).ack, '')
  assert.equal((await f.peer()).cards[0].answer, '并发更新')
  let closing
  params.after = (method) => {
    if (method === 'check') closing = f.link.disconnect()
  }
  await f.desk([])
  await f.link.step()
  await closing
  assert.deepEqual(JSON.parse(f.storage.get(key)), [changed])
  assert(!(await readdir(f.root)).includes('kmp.peer.json'))
})

test('bad or missing browser data pauses without deleting or truncating native content', async (t) => {
  const f = await fixture(t)
  await f.link.connect(workspace)
  for (const value of [
    'invalid',
    JSON.stringify([native, native]),
    JSON.stringify([{ ...native, q: 'q'.repeat(513) }]),
  ]) {
    f.storage.set(key, value)
    await f.link.step()
    assert((await f.peer()).blocked)
    assert.equal(f.storage.get(key), value)
  }
  f.storage.delete(key)
  await f.link.step()
  assert((await f.peer()).blocked)
  f.storage.set(key, '[]')
  await f.link.step()
  assert(!(await f.peer()).blocked)
})

test('quota failure rolls review metadata back, does not acknowledge, and publishes a pause', async (t) => {
  const f = await fixture(t)
  await f.link.connect(workspace)
  const before = snapshot(f.storage, workspace)
  await f.desk([gradeCard(deskCard, 7)])
  f.storage.setItem = (k, v) => {
    if (k === key) throw Error('quota')
    f.storage.set(k, v)
  }
  await f.link.step()
  assert.deepEqual(snapshot(f.storage, workspace), before)
  assert((await f.peer()).blocked)
  assert.equal((await f.peer()).ack, '')
})

test('payload bounds, strict dates, reserved IDs, and stale UI edits', async (t) => {
  for (const bad of [
    { id: 'a b' },
    { id: 'x'.repeat(161) },
    { due: '2027-02-29' },
    { question: ' ' },
    { interval: 91 },
    { extra: true },
  ]) {
    assert.throws(() => validateCards([{ ...deskCard, ...bad }]))
  }
  assert.throws(() =>
    validateCards(Array.from({ length: 241 }, (_, n) => ({ ...deskCard, id: String(n) }))),
  )
  const f = await fixture(t)
  await assert.rejects(f.service.sync(' '.repeat(maxBytes + 1)))
  const before = snapshot(f.storage, workspace)
  assert.equal(decode(before).length, 1)
  f.storage.setItem(key, '[]')
  assert.throws(() => replaceCards(f.storage, before, [deskCard]))
  assert.equal(f.storage.get(key), '[]')
})
