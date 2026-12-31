import test from 'node:test'
import assert from 'node:assert/strict'
import {
  localDay,
  timeStamp,
  validDay,
  notebook,
  readMoyi,
  mergeDiary,
  moyiCopy,
  summarize,
} from '../web/moyi-data.js'

const date = '2024-02-29T23:59:59.123456'
const diary = {
  id: 'source-1',
  userId: 'owner',
  type: 'text',
  title: '雨天的博物馆',
  content: '  第一件展品\n',
  createdAt: date,
  mood: 'calm',
  weather: 'rainy',
  tags: ['音乐', '雨天'],
}
const data = (diaries, extra = {}) => JSON.stringify({ version: 2, data: { diaries, ...extra } })
const entry = readMoyi(data([diary])).diaries[0]

test('Moyi reads v2 text backups, projects only selected fields and keeps title and whitespace', () => {
  const input = data(
    [
      {
        ...diary,
        videoPath: 'private-video',
        drawingData: 'private-drawing',
        paperColor: 'violet',
      },
      { ...diary, id: '2', type: 'video' },
      { ...diary, id: '3', type: 'audio' },
      { ...diary, id: '4', type: 'drawing' },
      diary,
    ],
    { users: [{ id: 'owner', email: 'private-mail' }, { id: 'reader' }] },
  )
  const result = readMoyi('\uFEFF' + input)
  assert.equal(result.skipped, 4)
  assert.deepEqual(result.userIds, ['owner', 'reader'])
  assert.deepEqual(result.diaries, [entry])
  assert.equal(entry.text, diary.content)
  const local = mergeDiary([], result.diaries)
  assert.doesNotMatch(JSON.stringify(local), /owner|private|violet|reader/)
  assert.equal(local[0].at, date)
  assert.equal(local[0].weather, 'rainy')
  assert.deepEqual(local[0].tags, ['音乐', '雨天'])
})

test('Quill Delta arrays, mixed operations and ops objects keep only text inserts', () => {
  const ops = [
    { insert: '一次', attributes: { link: 'private-link' } },
    { retain: 1 },
    { delete: 2 },
    { insert: { image: 'private-path' } },
    { insert: '出发\n' },
    null,
  ]
  for (const content of [JSON.stringify(ops), JSON.stringify({ ops })]) {
    const result = readMoyi(data([{ ...diary, content }]))
    assert.equal(result.diaries[0].text, '一次出发')
    assert.doesNotMatch(JSON.stringify(result), /private/)
  }
  for (const content of ['[周末] 读书', '["雨", "晴"]', '{"note":"今天"}']) {
    assert.equal(readMoyi(data([{ ...diary, content }])).diaries[0].text, content)
  }
})

test('Backups reject wrong versions, invalid dates and missing data, never normalize invalid local state into an empty notebook', () => {
  for (const invalid of [
    '',
    '{}',
    '{"version":3,"data":{"diaries":[]}}',
    '{"version":2,"data":{}}',
  ])
    assert.throws(() => readMoyi(invalid))
  const result = readMoyi(
    data([
      null,
      { ...diary, id: '', userId: null },
      { ...diary, createdAt: '2023-02-29' },
      { ...diary, content: 'x'.repeat(20001) },
      { ...diary, mood: '__proto__', weather: 'toString' },
    ]),
  )
  assert.equal(result.skipped, 4)
  assert.equal(result.diaries[0].mood, null)
  assert.equal(result.diaries[0].weather, null)
  assert.deepEqual(notebook(null), [])
  for (const broken of [
    {},
    { version: 1, entries: [entry, entry] },
    { version: 1, entries: [{ ...entry, tags: [1] }] },
    { version: 2, entries: [] },
  ])
    assert.throws(() => notebook(broken))
})

test('Task projection preserves the recorded calendar day across offsets and excludes unrelated fields', () => {
  const task = {
    id: 't',
    userId: 'owner',
    title: ' 买书 ',
    priority: 'high',
    completed: false,
    date: '2024-02-29T23:45:05-10:00',
    createdAt: date,
    secret: 'skip',
  }
  assert.deepEqual(
    readMoyi(data([], { tasks: [task, task, null, { ...task, id: 't2', date: 'bad' }] })).tasks,
    [
      {
        id: 't',
        userId: 'owner',
        title: '买书',
        priority: 'high',
        completed: false,
        date: '2024-02-29',
        createdAt: date,
      },
    ],
  )
})

test('Moyi exports use a new restore ID, selected account, Quill text and no original account data', () => {
  const stored = mergeDiary([], [entry])
  assert.deepEqual(mergeDiary(stored, [{ ...entry, text: 'replacement' }]), stored)
  const copy = moyiCopy(stored, 'receiver')
  const [saved] = readMoyi(copy).diaries
  assert.notEqual(saved.id, entry.id)
  assert.deepEqual(saved, { ...entry, userId: 'receiver', id: saved.id })
  assert.doesNotMatch(copy, /owner|source-1/)
  assert.notEqual(readMoyi(moyiCopy(stored, 'receiver')).diaries[0].id, saved.id)
  assert.throws(() => moyiCopy(stored, ''))
  assert.throws(() =>
    mergeDiary(
      [],
      Array.from({ length: 1001 }, (_, i) => ({ ...entry, id: String(i) })),
    ),
  )
})

test('Moyi checks the encoded v2 export size after nested JSON escaping', () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({
    ...entry,
    id: String(i),
    text: '"'.repeat(20000),
  }))
  assert.ok(new TextEncoder().encode(JSON.stringify(entries)).length < 2 * 1024 * 1024)
  assert.throws(() => moyiCopy(entries, 'receiver'), /2 MiB.*分批/)
  assert.doesNotThrow(() => moyiCopy(entries.slice(0, 3), 'receiver'))
})

test('Review calendar counts days, leaps and consecutive dates without counting multiple entries twice', () => {
  assert.equal(validDay('2024-02-29'), true)
  assert.equal(validDay('2023-02-29'), false)
  assert.equal(localDay(new Date(2024, 1, 29)), '2024-02-29')
  assert.equal(timeStamp(new Date(2024, 1, 29)), '2024-02-29T00:00:00.000')
  const list = [
    entry,
    { ...entry, at: '2024-02-28' },
    { ...entry, at: '2024-03-01' },
    { ...entry, at: '2024-02-29T15:00:00', mood: 'happy' },
  ]
  const feb = summarize(list, '2024-02', '2024-03-01')
  assert.equal(feb.streak, 3)
  assert.equal(feb.days.size, 2)
  assert.equal(feb.days.get('2024-02-29').mood, 'calm')
  assert.deepEqual(feb.distribution, [
    ['calm', 2],
    ['happy', 1],
  ])
  assert.deepEqual(summarize(list, '2024').months.slice(0, 4), [0, 3, 1, 0])
})
