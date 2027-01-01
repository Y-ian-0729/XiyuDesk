import test from 'node:test'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  appendFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { constants, zstdCompressSync } from 'node:zlib'
import { defaultSessionRoot, findSessions, readSession } from '../server/session-reader.js'

const head = (id) =>
  JSON.stringify({
    type: 'session',
    version: 4,
    id,
    createdAt: 1700000000000,
    isSeeded: false,
    delegationDepth: 0,
  }) + '\n'
const first = '{"type":"turn/start","seq":1,"data":{"turn":1}}\n'
const last = '{"type":"turn/end","seq":2,"data":{"reason":{"kind":"completed"}}}\n'
const frame = (data) => zstdCompressSync(data, { params: { [constants.ZSTD_c_checksumFlag]: 1 } })

async function fixture(t) {
  const base = await realpath(tmpdir())
  const home = await mkdtemp(join(base, 'xiyu-reader-'))
  const original = await lstat(home, { bigint: true })
  t.after(async () => {
    const now = await lstat(home, { bigint: true })
    assert.equal(dirname(home), base)
    assert.match(basename(home), /^xiyu-reader-[a-z0-9]{6}$/i)
    assert.ok(now.isDirectory() && now.ino === original.ino && now.dev === original.dev)
    assert.equal(await realpath(home), home)
    await rm(home, { recursive: true, force: true, maxRetries: 3 })
  })
  const root = defaultSessionRoot({ DSH_HOME: home })
  const put = async (id, data, name = 'session.v4.jsonl', project = '--D-test--') => {
    const folder = join(root, project, id)
    await mkdir(folder, { recursive: true })
    const path = join(folder, name)
    await writeFile(path, data)
    return path
  }
  const scan = () => findSessions(root)
  const load = async () => readSession(root, (await scan()).files[0])
  return { home, root, put, scan, load }
}

test('DSH_HOME defaults, partial plaintext and appending without mutating the file', async (t) => {
  assert.equal(defaultSessionRoot({ DSH_HOME: '  ' }), join(homedir(), '.dsh', 'sessions'))
  assert.equal(defaultSessionRoot({ DSH_HOME: '~/test' }), join(homedir(), 'test', 'sessions'))
  const { root, put, scan, load } = await fixture(t)
  await assert.rejects(scan(), { code: 'ENOENT' })
  const raw = head('a') + first + last.slice(0, -1)
  const path = await put('a', raw)
  const before = (await scan()).files[0]
  const prefix = await load()
  assert.equal(prefix.partial, true)
  assert.deepEqual(prefix.events, [JSON.parse(first)])
  assert.equal(await readFile(path, 'utf8'), raw)
  await appendFile(path, '\n')
  assert.notEqual((await scan()).files[0].stamp, before.stamp)
  await assert.rejects(readSession(root, before))
  const parsed = await load()
  assert.equal(parsed.partial, false)
  assert.deepEqual(parsed.events, [JSON.parse(first), JSON.parse(last)])
})

test('checksummed Zstd frames are read independently, never exposing a torn batch', async (t) => {
  const { put, load } = await fixture(t)
  const prefix = Buffer.concat([frame(head('b')), frame(first)])
  const end = frame(last)
  const path = await put('b', prefix, 'session.v4.jsonl.zstd')
  for (const n of [1, 5, 8, Math.floor(end.length / 2), end.length - 1]) {
    await writeFile(path, Buffer.concat([prefix, end.subarray(0, n)]))
    const log = await load()
    assert.ok(log.partial)
    assert.deepEqual(log.events, [JSON.parse(first)])
  }
  await appendFile(path, end.subarray(-1))
  const log = await load()
  assert.ok(!log.partial)
  assert.deepEqual(log.events, [JSON.parse(first), JSON.parse(last)])
  end[end.length - 1] ^= 1
  await writeFile(path, Buffer.concat([prefix, end]))
  await assert.rejects(load())
})

test('only current generation discovered, ordered by modification; archived and hidden sessions omitted', async (t) => {
  const { put, scan, root, home } = await fixture(t)
  const p = await put('a~002Fb', head('a/b') + first)
  await utimes(p, 1600000000, 1600000000)
  await put('a~002Fb', 'legacy', 'session.v2.jsonl')
  const recent = await put('recent', head('recent'), 'session.v4.jsonl', '_no-cwd')
  await put('archived', head('archived'))
  await put('newer', head('newer'))
  await put('newer', 'future', 'session.v5.jsonl.zstd')
  await put('.hidden', head('.hidden'))
  await put('old', 'legacy', 'session.v3.jsonl.zstd')
  await put('partial', 'temp', 'session.v4.jsonl.tmp')
  await put('invalid', head('invalid'), 'session.v4.jsonl', 'unrelated')
  const registry = join(home, 'storages', 'workspace.json')
  await mkdir(dirname(registry))
  await writeFile(
    registry,
    JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: { archivedSessionIds: ['archived'], pinnedSessionIds: ['a/b'] },
      tables: { workspaces: { ignored: { title: 'private workspace' } } },
    }),
  )
  const result = await scan()
  assert.deepEqual(
    result.files.map((f) => f.path),
    [recent, p],
  )
  assert.ok(result.files[1].pinned)
  assert.equal((await readSession(root, result.files[1])).header.id, 'a/b')
  assert.doesNotMatch(JSON.stringify(result), /private workspace/)
  assert.ok(result.skipped >= 5)
  await writeFile(registry, '{')
  await assert.rejects(scan())
})

test('linked or replaced files, a forged path and linked session directories cannot escape the root', async (t) => {
  const { home, root, put, scan } = await fixture(t)
  const path = await put('a', head('a'))
  const before = (await scan()).files[0]
  await assert.rejects(readSession(root, { ...before, path: join(home, 'other.jsonl') }))
  const old = join(home, 'old')
  await rename(path, old)
  await writeFile(path, head('a'))
  await assert.rejects(readSession(root, before))
  await unlink(path)
  await link(old, path)
  assert.equal((await scan()).files.length, 0)
  await unlink(path)
  const outside = join(home, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, 'session.v4.jsonl'), head('link'))
  const shortcut = join(root, '--D-test--', 'link')
  await symlink(outside, shortcut, process.platform === 'win32' ? 'junction' : 'dir')
  try {
    assert.equal((await scan()).files.length, 0)
  } finally {
    await unlink(shortcut)
  }
})

test('corrupt records fail without exposing private input and limits apply after decompression', async (t) => {
  const { put, load } = await fixture(t)
  const path = await put('a', head('a') + 'private-input\n')
  await assert.rejects(load(), (error) => !error.message.includes('private-input'))
  await writeFile(path, head('other'))
  await assert.rejects(load())
  await writeFile(path, head('a') + first.repeat(20001))
  await assert.rejects(load())
  await unlink(path)
  const bomb = frame(Buffer.alloc(32 * 1024 * 1024 + 1, 97))
  await put('a', Buffer.concat([frame(head('a')), bomb]), 'session.v4.jsonl.zstd')
  await assert.rejects(load())
})

test('workspace default state is empty with absent, null or empty global', async (t) => {
  const { home, put, scan } = await fixture(t)
  await put('b', head('b'))
  await mkdir(join(home, 'storages'))
  const registry = join(home, 'storages', 'workspace.json')
  for (const global of [undefined, null, {}, { workspaceIds: [] }]) {
    await writeFile(
      registry,
      JSON.stringify({ unit: { name: 'workspace', version: 2 }, global, tables: {} }),
    )
    assert.equal((await scan()).files.length, 1)
  }
})

test(
  'Windows accepts mixed-case session roots without bypassing archive membership',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const { home, root, put } = await fixture(t)
    await put('abc', head('abc') + first)
    await put('archive', head('archive'))
    await mkdir(join(home, 'storages'))
    await writeFile(
      join(home, 'storages', 'workspace.json'),
      JSON.stringify({
        unit: { name: 'workspace', version: 2 },
        global: { archivedSessionIds: ['archive'] },
        tables: {},
      }),
    )
    const files = (await findSessions(root.toUpperCase())).files
    assert.equal(files.length, 1)
    assert.equal((await readSession(root.toLowerCase(), files[0])).header.id, 'abc')
  },
)

test('UTF-8 and JSON lines can span multiple read buffers without publishing the trailing row', async (t) => {
  const { put, load } = await fixture(t)
  const prefix = head('a') + '{"type":"note","text":"'
  const text = 'v'.repeat(65535 - Buffer.byteLength(prefix)) + '鱼'.repeat(27000)
  await put('a', prefix + text + '"}\n' + first + '{"type":"unfinished"')
  const log = await load()
  assert.ok(log.partial)
  assert.deepEqual(log.events, [{ type: 'note', text }, JSON.parse(first)])
})

test('large Zstd frames cross read buffers and feed the visitor without retaining raw events', async (t) => {
  const { root, put, scan } = await fixture(t)
  const text = randomBytes(130000).toString('base64')
  const big = frame(JSON.stringify({ type: 'note', text }) + '\n')
  assert.ok(big.length > 65536)
  await put(
    'a',
    Buffer.concat([frame(head('a') + first), big, frame(last).subarray(0, -1)]),
    'session.v4.jsonl.zstd',
  )
  const visited = []
  const log = await readSession(root, (await scan()).files[0], (row) => visited.push(row))
  assert.deepEqual(visited, [JSON.parse(first), { type: 'note', text }])
  assert.ok(log.partial)
  assert.deepEqual(log.events, [])
})

test('the row limit is enforced even if no events are buffered', async (t) => {
  const { root, put, scan } = await fixture(t)
  const file = await put('a', head('a') + first.repeat(20000))
  let count = 0
  const collect = async () => readSession(root, (await scan()).files[0], () => count++)
  const log = await collect()
  assert.equal(count, 20000)
  assert.deepEqual(log.events, [])
  await appendFile(file, last)
  await assert.rejects(collect())
})

test('cooperative Windows reader preserves identities, corrupt checksums, torn writes and oversized frame fallback', async (t) => {
  const { root, put, scan } = await fixture(t)
  const plain = await put('ab', head('ab') + first + last.slice(0, -1))
  const large = frame(JSON.stringify({ type: 'user/message', body: '中'.repeat(50000) }) + '\n')
  const raw = Buffer.concat([frame(head('cd')), frame(first), large, frame(last)])
  const compressed = await put('cd', raw, 'session.v4.jsonl.zstd')
  const before = await findSessions(root, true)
  assert.deepEqual(before, await scan())
  assert.equal(before.files.length, 2)
  for (const file of before.files) {
    assert.deepEqual(await readSession(root, file, undefined, true), await readSession(root, file))
  }
  await appendFile(plain, '\n')
  await assert.rejects(
    readSession(
      root,
      before.files.find((x) => x.path === plain),
      undefined,
      true,
    ),
  )
  raw[raw.length - 1] ^= 1
  await writeFile(compressed, raw)
  const after = await findSessions(root, true)
  await assert.rejects(
    readSession(
      root,
      after.files.find((x) => x.path === compressed),
      undefined,
      true,
    ),
  )
})
