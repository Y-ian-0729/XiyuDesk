import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { localBridge, startChannel } from '../bridge/channel.js'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import {
  appendFile,
  lstat,
  mkdtemp,
  mkdir,
  realpath,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises'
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
async function logs(t, batch, withBridge = false) {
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
  const directory = join(home, 'channel')
  const bridge = withBridge ? localBridge({ directory, root }) : undefined
  return {
    ...(await setup(t, { desktopToken, sync: { root, token, batch, bridge } })),
    put,
    directory,
    root,
    home,
  }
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
  assert.match(first.bookmark, /^[a-f0-9]{64}$/)
  assert.notEqual(first.bookmark, first.id)
  assert.equal((await call({ selected: first.bookmark, version: null })).status, 400)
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
  await appendFile(
    file,
    JSON.stringify({ type: 'session/title', data: { title: '已改名' } }) + '\n',
  )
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

const actPath = '/api/sessions/act'
const idle = () => ({ running: false, queued: 0, canContinue: false, runId: null, approvals: [] })

test('dual actions require native token, current selection and explicit consent. Archive, disconnect and read-only revoke access', async (t) => {
  const { put, read, call, directory, root, home } = await logs(t, 16, true)
  const performed = []
  let inspections = 0
  const channel = await startChannel(
    {
      inspect() {
        inspections++
        return idle()
      },
      waiting() {
        return ['entry-one', 'hidden-source']
      },
      perform(id, c) {
        performed.push([id, c])
        return { accepted: true }
      },
    },
    { root, directory },
  )
  t.after(() => channel.close())
  await put('entry-one', '第一项')
  await put('entry-two', '第二项')
  const data = await read()
  const [selected, another] = data.items.map((i) => i.id)
  assert.equal(data.control, undefined)
  await read({ selected, version: null })
  assert.equal(inspections, 0)
  const focus = { selected, version: null, control: true }
  const command = { kind: 'prompt', requestId: randomUUID(), text: '下一步' }
  const post = (params, headers = {}) => call(params, headers, actPath)
  assert.equal((await post({ selected, grant: randomUUID(), command })).status, 409)
  const overview = await read({ ...blank, control: true })
  assert.equal(overview.items.find((p) => p.name === '第一项').status, '待审批')
  assert.doesNotMatch(JSON.stringify(overview), /entry-one|hidden-source/)
  const { control } = await read(focus)
  const { grant } = control
  assert.equal((await read(focus)).control.grant, grant)
  assert.equal(control.online, true)
  assert.doesNotMatch(JSON.stringify(control), /entry-one|entry-two|root|instance|greeting/)
  const body = { selected, grant, command }
  assert.equal((await post(body, { 'X-Xiyu-Sessions': desktopToken })).status, 403)
  assert.equal((await post(body, { Origin: 'null' })).status, 403)
  assert.equal((await post({ ...body, selected: another })).status, 409)
  for (const invalid of [
    { ...body, sessionId: 'entry-one' },
    { ...body, command: { ...command, mode: 'steer' } },
    { ...body, command: { ...command, text: '   ' } },
    { ...body, command: { ...command, text: 'a'.repeat(4201) } },
    { ...body, command: { kind: 'approval', approvalId: randomUUID(), decision: 'always' } },
    { ...body, command: { kind: 'execute', name: 'pwsh' } },
  ])
    assert.equal((await post(invalid)).status, 400)
  for (const c of [
    { kind: 'stop', runId: randomUUID() },
    { kind: 'continue', requestId: randomUUID() },
    { kind: 'approval', approvalId: randomUUID(), decision: 'reject' },
  ])
    assert.equal((await post({ ...body, command: c })).status, 409)
  assert.equal(performed.length, 0)
  assert.deepEqual(await (await post(body)).json(), { accepted: true })
  assert.deepEqual(performed, [
    [data.items[0].name === '第一项' ? 'entry-one' : 'entry-two', command],
  ])
  await read({ ...focus, selected: another })
  assert.equal((await post(body)).status, 409)
  for (const action of ['readonly', 'end', 'archive']) {
    const next = await read(focus)
    const params = { ...body, grant: next.control.grant }
    if (action === 'readonly') await read(blank)
    if (action === 'archive') {
      await mkdir(join(home, 'storages'))
      await writeFile(
        join(home, 'storages', 'workspace.json'),
        JSON.stringify({
          unit: { name: 'workspace', version: 2 },
          global: { archivedSessionIds: ['entry-one', 'entry-two'] },
        }),
      )
    }
    if (action === 'end') await call(blank, {}, '/api/sessions/end')
    assert.equal((await post(params)).status, 409)
    if (action === 'end') focus.selected = body.selected = (await read()).items[0].id
  }
  assert.equal(performed.length, 1)
})

test('a DSH restart prevents an old workbench grant being used against a new host', async (t) => {
  const { put, read, directory, root, call } = await logs(t, 16, true)
  await put('local-session', '已有会话')
  const selected = (await read()).items[0].id
  const focus = { selected, version: null, control: true }
  assert.equal((await read(focus)).control.code, 'OFFLINE')
  const options = { directory, root }
  const old = await startChannel(
    {
      inspect: idle,
      perform() {
        throw Error('Do not deliver to stopped host')
      },
    },
    options,
  )
  t.after(() => old.close())
  const { grant } = (await read(focus)).control
  const live = await startChannel(
    {
      inspect: idle,
      perform() {
        throw new Error('PRIVATE_PROVIDER_DETAILS')
      },
    },
    options,
  )
  t.after(() => live.close())
  await old.close()
  const command = { kind: 'prompt', requestId: randomUUID(), text: 'hello' }
  const act = (grant) => call({ selected, grant, command }, {}, actPath)
  assert.deepEqual(await (await act(grant)).json(), { code: 'STALE' })
  const next = (await read(focus)).control
  assert.ok(next.grant && next.grant !== grant)
  assert.deepEqual(await (await act(next.grant)).json(), { code: 'UNKNOWN' })
  await live.close()
  assert.equal((await read(focus)).control.code, 'OFFLINE')
})

test('approval history is visible but has no actionable event IDs or private fields', async (t) => {
  const { put, read } = await logs(t)
  const file = await put('archived-actions', '审核记录')
  const rows = [
    { type: 'turn/start', data: { turn: 2 } },
    {
      type: 'approval/asked',
      data: { toolName: 'write', id: 'do-not-expose', reason: 'private-reason' },
    },
    { type: 'approval/decided', data: { outcome: 'allowed-once', id: 'do-not-expose' } },
  ]
  await appendFile(file, rows.map((row) => JSON.stringify(row) + '\n').join(''))
  const { items } = await read()
  const { detail } = await read({ selected: items[0].id, version: null })
  const text = JSON.stringify(detail.events)
  assert.match(text, /申请使用 write/)
  assert.match(text, /已允许本次操作/)
  assert.doesNotMatch(text, /do-not-expose|private-reason/)
})

test('native workbenches isolate catalog handles and screen disconnects, without serving a page', async (t) => {
  const { root, put } = await logs(t)
  await put('sample', '屏幕隔离')
  const { call, url } = await setup(t, {
    nativeOnly: true,
    desktopToken,
    sync: { root, token, bridge: {} },
  })
  const left = { 'X-Xiyu-Panel': 'a'.repeat(32) }
  const right = { 'X-Xiyu-Panel': 'b'.repeat(32) }
  assert.equal((await fetch(url)).status, 404)
  assert.equal((await call(blank, { 'X-Xiyu-Panel': 'unknown' })).status, 403)
  assert.equal((await call(blank, { ...left, 'X-Xiyu-Sessions': 'bad' })).status, 403)
  const read = async (panel) => (await (await call(blank, panel)).json()).items[0]
  const first = await read(left)
  const second = await read(right)
  assert.notEqual(first.id, second.id)
  assert.equal(first.bookmark, second.bookmark)
  assert.equal((await call(blank, left, '/api/sessions/end')).status, 200)
  assert.equal((await read(right)).id, second.id)
  assert.notEqual((await read(left)).id, first.id)
})
