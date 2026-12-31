import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { appendFile, lstat, mkdtemp, mkdir, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { createWorkbench } from '../server/http.js'
import { fixture } from './fixtures.js'

const desktopToken = 'd'.repeat(64)
const token = 'e'.repeat(64)
const blank = { selected: null, version: null }

async function setup(t, options) {
  const server = createWorkbench(options).listen(0, '127.0.0.1')
  t.after(() => server.shutdown())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const call = (data = blank, headers = {}, path = '/api/sessions/sync') =>
    fetch(url + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: url,
        'X-Xiyu-Sessions': token,
        ...headers,
      },
      body: JSON.stringify(data),
    })
  const read = async (data) => {
    const res = await call(data)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    return res.json()
  }
  return { call, read, url }
}
async function logs(t, batch) {
  const base = await realpath(tmpdir())
  const home = await mkdtemp(join(base, 'xiyu-mirror-'))
  const identity = await lstat(home, { bigint: true })
  t.after(async () => {
    const current = await lstat(home, { bigint: true })
    assert.equal(dirname(home), base)
    assert.match(basename(home), /^xiyu-mirror-[a-z0-9]{6}$/i)
    assert.equal(await realpath(home), home)
    assert.ok(current.isDirectory() && current.dev === identity.dev && current.ino === identity.ino)
    await rm(home, { recursive: true, maxRetries: 3 })
  })
  const root = join(home, 'sessions')
  async function put(id, title, header = {}) {
    const folder = join(root, '--secret-location--', id)
    await mkdir(folder, { recursive: true })
    const file = join(folder, 'session.v4.jsonl')
    const rows = fixture(title).split('\n').map(JSON.parse)
    Object.assign(rows[0], { id, cwd: 'not-shared' }, header)
    rows.find((r) => r.type === 'tool/call').data.arguments = JSON.stringify({
      api_key: 'private-value',
      day: 'Monday',
    })
    rows.splice(3, 0, {
      type: 'request/context',
      data: { model: 'deepseek-flash', key: 'private-value' },
    })
    await writeFile(file, rows.map((row) => JSON.stringify(row) + '\n').join(''))
    return file
  }
  return { ...(await setup(t, { desktopToken, sync: { root, token, batch } })), put }
}

test('only the Windows session channel can opt in, with exact origin and a fixed request shape', async (t) => {
  const { call, url } = await logs(t)
  const page = await (await fetch(url)).text()
  assert.ok(page.includes(desktopToken) && !page.includes(token))
  assert.equal((await fetch(url + '/api/sessions/sync')).status, 405)
  for (const alt of ['', desktopToken])
    assert.equal((await call(blank, { 'X-Xiyu-Sessions': alt })).status, 403)
  assert.equal((await call(blank, { Origin: 'https://example.org' })).status, 403)
  assert.equal((await call(blank, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await call(blank, {}, '/api/sessions/sync?path=any')).status, 404)
  for (const data of [
    null,
    {},
    { ...blank, path: 'input' },
    { ...blank, selected: '../other' },
    { ...blank, version: 'x'.repeat(300) },
  ])
    assert.equal((await call(data)).status, 400)
  const result = await call()
  assert.equal(result.status, 503)
  assert.deepEqual(await result.json(), { code: 'MISSING' })
  for (const opt of [{}, { desktopToken }, { sync: { token, root: 'disabled' } }]) {
    const preview = await setup(t, opt)
    assert.equal((await preview.call()).status, 404)
  }
})

test('catalog and selected detail use temporary IDs, filter private fields and replace changed snapshots', async (t) => {
  const { call, read, put } = await logs(t)
  const file = await put('real-source', '晨会')
  const other = await put('other-source', '其他项目')
  for (const f of [file, other]) await utimes(f, 1700000000, 1700000000)
  await put('child-source', '子任务', { delegationDepth: 1 })
  const index = await read()
  assert.equal(index.items.length, 2)
  assert.equal(index.detail, null)
  assert.doesNotMatch(
    JSON.stringify(index),
    /先准备资料|read_notes|real-source|not-shared|secret-location|invisible|private-value/,
  )
  const first = index.items.find((p) => p.name === '晨会')
  assert.equal(first.model, 'deepseek-flash')
  assert.deepEqual(first.usage, { input: 1600, output: 125 })
  const selected = first.id
  const detail = await read({ selected, version: null })
  assert.equal(detail.detail.id, selected)
  assert.equal(detail.detail.version, first.version)
  assert.match(detail.detail.summary, /先准备资料/)
  assert.match(JSON.stringify(detail.detail), /已隐藏/)
  assert.doesNotMatch(
    JSON.stringify(detail),
    /real-source|not-shared|secret-location|invisible|private-value/,
  )
  const same = await read({ selected, version: first.version })
  assert.equal(same.detail, null)
  assert.deepEqual(same.items, index.items)
  await appendFile(file, JSON.stringify({ type: 'session/title', data: { title: '已改名' } }) + '\n')
  const next = await read({ selected, version: first.version })
  assert.equal(next.detail.id, selected)
  assert.notEqual(next.detail.version, first.version)
  const changed = next.items.find((p) => p.id === selected)
  assert.equal(changed.name, '已改名')
  assert.deepEqual(changed.usage, first.usage)
  assert.equal((await call(blank, {}, '/api/sessions/end')).status, 200)
  const fresh = await read({ selected, version: null })
  assert.equal(fresh.detail, null)
  assert.ok(!fresh.items.some((p) => p.id === selected))
})

test('batched scans retain earlier sessions and prioritize opening a selected one', async (t) => {
  const { put, read } = await logs(t, 1)
  await put('entry-a', '第一份')
  await put('entry-b', '第二份')
  await put('entry-c', '第三份')
  const initial = await read()
  assert.equal(initial.remaining, 2)
  const { id, version } = initial.items[0]
  const focused = await read({ selected: id, version: null })
  assert.equal(focused.detail.id, id)
  assert.equal(focused.remaining, 2)
  const partial = await read({ selected: id, version })
  assert.equal(partial.items.length, 2)
  const full = await read({ selected: id, version })
  assert.equal(full.items.length, 3)
  assert.equal(full.remaining, 0)
})
