import test from 'node:test'
import assert from 'node:assert/strict'
import { openPersonalStore, exportPersonal, personalLimit } from '../web/personal-store.js'
import { workspace, presets, shareCode, readCode, cleanSettings } from '../web/workspace.js'
import { makeTheme, decodePackage } from '../web/themes.js'
import { taskChoices } from '../web/task-import.js'
import { readMoyi } from '../web/moyi-data.js'

test('separate local libraries survive relaunch, cancellation and failed writes', async () => {
  const disk = {}
  const errors = []
  let denied = false
  const storage = {
    read: (k) => disk[k] ?? null,
    write(k, text) {
      if (denied) throw new Error('full')
      disk[k] = text
      return true
    },
  }
  const open = (k) => openPersonalStore(storage, k, (m) => errors.push(m))
  const diary = await open('moyi')
  const cards = await open('kmp')
  const item = { version: 1, entries: [{ text: '私人文字' }] }
  assert.equal(await diary.save(item), true)
  item.entries.length = 0
  assert.equal(diary.get().entries.length, 1)
  assert.deepEqual((await open('moyi')).get(), diary.get())
  assert.equal(cards.get(), null)
  assert.equal(await cards.save({ version: 1, cards: [] }), true)
  assert.equal(errors.length, 0)
  denied = true
  assert.equal(await diary.save(item), false)
  assert.equal(diary.get().entries.length, 1)
  assert.equal(errors.length, 1)
  denied = false
  disk.moyi = JSON.stringify({ version: 1, entries: [] })
  assert.equal(await diary.save({ version: 1, entries: ['stale'] }), false)
  assert.deepEqual((await open('moyi')).get(), item)
  assert.equal(await diary.save({ version: 1, entries: ['大'.repeat(personalLimit / 2)] }), false)
  for (const bad of ['{', '["x"]', '{"version":2}', 'null', ' '.repeat(personalLimit + 1)]) {
    disk.moyi = bad
    assert.equal(await (await open('moyi')).save(item), false)
    assert.equal(disk.moyi, bad)
  }
  assert.deepEqual((await open('kmp')).get(), { version: 1, cards: [] })
  await assert.rejects(open('../kmp'))
  const downloads = []
  const driver = {
    download(kind, value) {
      downloads.push({ kind, value })
      return kind === 'markdown'
    },
  }
  for (const [k, v] of [
    ['other', 'x'],
    ['markdown', 'x\0z'],
    ['moyi', ' '],
    ['markdown', '字'.repeat(710000)],
  ])
    assert.equal(await exportPersonal(driver, k, v, () => {}), false)
  assert.equal(downloads.length, 0)
  assert.equal(await exportPersonal(driver, 'markdown', '测试', assert.fail), true)
  assert.equal(await exportPersonal(driver, 'moyi', '{}', assert.fail), false)
  assert.equal(downloads.length, 2)
})

test('planner import filters by selected user, date and title, retaining only planner fields', () => {
  const entry = {
    id: '1',
    date: '2026-10-11T00:00:00',
    userId: 'a',
    title: '读书',
    priority: 'high',
    completed: true,
    notes: 'PRIVATE',
  }
  const tasks = [
    entry,
    ...[
      { title: '思考', completed: false },
      { userId: 'b', title: '私密' },
      { title: '读书' },
      { title: '完工' },
      { title: '换行\n不可用' },
      { date: '0004-01-01' },
      { title: '新'.repeat(101) },
    ].map((x, i) => ({ ...entry, ...x, id: String(i + 2) })),
  ]
  const raw = readMoyi(JSON.stringify({ version: 2, data: { tasks } }))
  assert.deepEqual(taskChoices(raw.tasks, 'a', [{ title: '完工', date: '2026-10-11' }]), [
    { title: '思考', date: '2026-10-11', done: false, priority: 'high' },
    { title: '读书', date: '2026-10-11', done: true, priority: 'high' },
  ])
})

test('all widget slots can coexist with full settings and survive compact storage', async () => {
  const keys =
    'side focus status dock music usage dial cards header graph summary composer thread index welcome footer search brand clock tools controls weather calendar tasks notes resources countdown ext0 ext1 ext2 ext3 ext4 ext5 moyiWrite moyiMood moyiReview kmpCards kmpReview kmpAsk'.split(
      ' ',
    )
  let value
  const driver = {
    read: () => value,
    write: (s) => {
      value = s
      return true
    },
  }
  const profiles = presets.map((p, i) => ({
    ...p,
    frames: Object.fromEntries(
      ['home', 'live', 'flow', 'detail', 'welcome'].map((page, k) => [
        page,
        Object.fromEntries(keys.map((id, j) => [id, [1070 + i, 3020 + j, 8100 + k, 5200 + i]])),
      ]),
    ),
  }))
  profiles[1].frames.live.tasks = 0
  delete profiles[2].frames.detail.clock
  const state = await workspace(driver, assert.fail)
  const bookmarks = Array.from({ length: 64 }, (_, i) => i.toString(16).padStart(64, '0'))
  const snippets = Array(8).fill({ title: '字'.repeat(20), text: '令'.repeat(220) })
  assert.equal(state.update({ profiles, bookmarks, snippets }), true)
  assert.ok(Buffer.byteLength(value) <= 16384)
  assert.match(value, /frames64/)
  const restored = await workspace(driver, assert.fail)
  assert.deepEqual(restored.state, state.state)
  assert.deepEqual(restored.state.profiles, profiles)
  const plain = shareCode(restored.current())
  assert.ok(readCode(plain).frames.home.moyiWrite)
  assert.ok(readCode(plain).frames.home.kmpCards)
  for (const home of ['?!', 'YQ==', null])
    assert.deepEqual(
      cleanSettings({ version: 1, profiles: [{ frames64: { home } }] }).profiles[0].frames,
      {},
    )
  const pack = makeTheme(readCode(plain), {})
  assert.deepEqual(decodePackage(JSON.stringify(pack)), pack)
})
