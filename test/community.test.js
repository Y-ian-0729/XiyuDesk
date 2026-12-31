import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { link, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { communityProxy, createCommunity } from '../server/community.js'
import { featured } from '../web/themes.js'

const token = '7'.repeat(64)
const proposal = (theme) => ({ action: 'submit', theme })
const list = { action: 'list' }
async function listen(t, app) {
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(() => {
    app.close()
    app.closeAllConnections()
  })
  return 'http://127.0.0.1:' + app.address().port
}
async function service(t) {
  const folder = await mkdtemp(join(tmpdir(), 'xiyu-community-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const endpoint = await listen(t, createCommunity(folder))
  const command = async (...args) => {
    const result = await promisify(execFile)(
      process.execPath,
      [fileURLToPath(new URL('../server/community.js', import.meta.url)), ...args],
      {
        env: { SystemRoot: process.env.SystemRoot || '', XIYU_COMMUNITY_DIR: folder },
        windowsHide: true,
      },
    )
    return result.stdout
  }
  return { endpoint, command, folder }
}
async function client(t, url) {
  const origin = await listen(t, createServer(communityProxy(url, token)))
  return (packet, headers = {}, options = {}) =>
    fetch(origin + '/api/community', {
      method: 'POST',
      headers: {
        origin,
        'x-xiyu-community': token,
        'content-type': 'application/json',
        ...headers,
      },
      body: typeof packet === 'string' ? packet : JSON.stringify(packet),
      ...options,
    })
}
async function result(request) {
  const response = await request
  assert.equal(response.status, 200)
  return response.json()
}

test('approval, removal and rejection are local only and visible across clients after refresh', async (t) => {
  const { endpoint, command, folder } = await service(t)
  const send = await client(t, endpoint),
    second = await client(t, endpoint + '/')
  assert.deepEqual(await result(second(list)), { themes: [] })
  const theme = featured.find((t) => t.name === '午夜专注')
  const receipt = await result(send(proposal(theme)))
  assert.ok(receipt.submitted)
  assert.match(receipt.id, /^[a-f0-9]{32}$/)
  assert.deepEqual(await result(second(list)), { themes: [] })
  assert.equal((await send({ action: 'approve', id: receipt.id })).status, 400)
  assert.equal((await second(proposal(theme))).status, 409)
  assert.deepEqual(JSON.parse(await command('pending')), [
    { id: receipt.id, name: theme.name, author: theme.author },
  ])
  assert.deepEqual(JSON.parse(await command('show', receipt.id)), { id: receipt.id, theme })
  await command('approve', receipt.id)
  assert.equal(JSON.parse(await command('published'))[0].id, receipt.id)
  assert.deepEqual(await result(second(list)), { themes: [theme] })
  const restarted = await client(t, await listen(t, createCommunity(folder)))
  assert.deepEqual(await result(restarted(list)), { themes: [theme] })
  await assert.rejects(command('reject', receipt.id))
  await assert.rejects(command('remove', '../catalog-v1.json'))
  await command('remove', receipt.id)
  assert.deepEqual(await result(second(list)), { themes: [] })
  const other = await result(send(proposal(featured[3])))
  await command('reject', other.id)
  assert.deepEqual(JSON.parse(await command('pending')), [])
  assert.deepEqual(await result(send(list)), { themes: [] })
})

test('bad URL configuration is rejected before any network activity', () => {
  for (const value of [
    'file:///project',
    'http://192.0.2.12',
    'http://example.org/',
    'https://user:password@example.org',
    'https://example.org/?a=1',
    'https://example.org/#anchor',
    '//localhost',
    'https://x\\y',
  ]) {
    assert.throws(() => communityProxy(value, token))
  }
  assert.throws(() => communityProxy('http://127.0.0.1:47930/', ''))
  assert.throws(() => createCommunity('./relative'))
  assert.equal(typeof communityProxy('https://example.org/themes', token), 'function')
})

test('local proxy enforces same origin, limited bodies, action schema and canonical themes', async (t) => {
  const { endpoint } = await service(t)
  const send = await client(t, endpoint)
  assert.equal((await send(list, { origin: 'null' })).status, 403)
  assert.equal((await send(list, { origin: 'http://127.0.0.1:1' })).status, 403)
  assert.equal((await send(list, { 'x-xiyu-community': 'missing' })).status, 403)
  assert.equal((await send(list, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await send(list, {}, { method: 'PUT' })).status, 405)
  assert.equal((await send('{')).status, 400)
  assert.equal((await send('a'.repeat(34000))).status, 413)
  assert.equal((await send({ ...list, url: endpoint })).status, 400)
  const theme = featured[0]
  for (const payload of [
    { ...theme, token: 'x' },
    { ...theme, wallpaper: 'data:image/jpeg;base64,FAKE' },
    { ...theme, profile: { ...theme.profile, notes: 'private' } },
    { ...featured.find((t) => t.name === '跨时区协作'), extensions: {} },
  ])
    assert.equal((await send(proposal(payload))).status, 400)
  assert.equal((await send(proposal(theme))).status, 429)
  assert.deepEqual(await result(send(list)), { themes: [] })
})

test('ingress accepts protocol requests only and stores no credentials', async (t) => {
  const { endpoint, folder } = await service(t)
  const submit = (theme, more = {}) =>
    fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-xiyu-protocol': '1', ...more },
      body: JSON.stringify(proposal(theme)),
    })
  assert.equal((await submit(featured[0], { origin: endpoint })).status, 403)
  assert.equal((await submit(featured[0], { 'x-xiyu-protocol': '2' })).status, 403)
  assert.equal(
    (await submit({ ...featured.find((t) => t.name === '午夜专注'), wallpaper: 'private' })).status,
    400,
  )
  const bad = structuredClone(featured.find((t) => t.name === '午夜专注'))
  bad.extensions.ext0.config.script = 'run'
  assert.equal((await submit(bad)).status, 400)
  // The community accepts up to eight simultaneous requests and twelve submissions/minute.
  for (let first = 0; first < featured.length; first += 6) {
    const replies = await Promise.all(
      featured
        .slice(first, first + 6)
        .map((theme) => submit(theme, { authorization: 'Bearer do-not-save' })),
    )
    assert.ok(replies.every((r) => r.status === 200))
  }
  const raw = await readFile(join(folder, 'catalog-v1.json'), 'utf8')
  assert.ok(!raw.includes('do-not-save'))
  assert.equal(JSON.parse(raw).pending.length, featured.length)
})

test('simultaneous duplicate submissions create a single entry', async (t) => {
  const { endpoint } = await service(t)
  const submit = await client(t, endpoint)
  const duplicate = await Promise.all(
    [1, 2].map(() => submit(proposal({ ...featured[0], name: '并发提交' }))),
  )
  assert.deepEqual(duplicate.map((r) => r.status).sort(), [200, 409])
})

test('proxy forwards only sanitized fields, rejects hostile catalogs and does not follow redirects', async (t) => {
  const seen = []
  let body,
    status = 200
  const endpoint = await listen(
    t,
    createServer(async (req, res) => {
      const parts = []
      for await (const part of req) parts.push(part)
      seen.push({
        headers: req.headers,
        url: req.url,
        packet: JSON.parse(Buffer.concat(parts).toString()),
      })
      if (req.url !== '/fixed') {
        res.writeHead(500)
        res.end()
        return
      }
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        location: '/redirect',
        'set-cookie': 'upstream=private',
      })
      res.end(JSON.stringify(body))
    }),
  )
  const send = await client(t, endpoint + '/fixed')
  body = { themes: [featured.find((t) => t.name === '跨时区协作')] }
  const response = await send(list, {
    authorization: 'Bearer local-value',
    cookie: 'user=secret',
    'x-other': 'local',
  })
  assert.deepEqual(await response.json(), body)
  assert.equal(response.headers.get('set-cookie'), null)
  assert.equal(response.headers.get('location'), null)
  const request = seen[0]
  assert.deepEqual(request.packet, list)
  for (const key of ['authorization', 'cookie', 'origin', 'referer', 'x-xiyu-community', 'x-other'])
    assert.equal(request.headers[key], undefined)
  for (const bad of [
    { themes: Array(101).fill(featured[0]) },
    { themes: [{ ...featured[0], wallpaper: 'private' }] },
    { themes: [{ ...featured.find((t) => t.name === '跨时区协作'), extensions: {} }] },
    { themes: [featured[0]], token: 'not allowed' },
    { themes: [{ name: 'a'.repeat(3400000) }] },
  ]) {
    body = bad
    assert.equal((await send(list)).status, 502)
  }
  body = { submitted: true, id: 'bad' }
  assert.equal((await send(proposal(featured.find((t) => t.name === '午夜专注')))).status, 502)
  status = 307
  assert.equal((await send(list)).status, 502)
  assert.ok(seen.every((item) => item.url === '/fixed'))
})

test('corrupted, linked and full catalogs fail closed without changing stored files', async (t) => {
  const { folder, endpoint, command } = await service(t)
  const path = join(folder, 'catalog-v1.json'),
    send = await client(t, endpoint)
  const bad = JSON.stringify({
    version: 1,
    published: [{ id: '4'.repeat(32), theme: { ...featured[0], profile: null } }],
    pending: [],
  })
  await writeFile(path, bad)
  assert.equal((await send(list)).status, 502)
  assert.equal((await send(proposal(featured[0]))).status, 502)
  assert.equal(await readFile(path, 'utf8'), bad)
  const records = Array.from({ length: 100 }, (_, i) => ({
    id: i.toString(16).padStart(32, '0'),
    theme: { ...featured[0], name: '主题 ' + i },
  }))
  const full = JSON.stringify({ version: 1, pending: records, published: [] })
  await writeFile(path, full)
  assert.equal((await send(proposal(featured.find((t) => t.name === '午夜专注')))).status, 429)
  await link(path, join(folder, 'hardlink'))
  await assert.rejects(command('approve', records[0].id))
  assert.equal((await send(list)).status, 502)
  assert.equal(await readFile(path, 'utf8'), full)
})

test('workbench exposes a fresh local community route only for configured instances', async (t) => {
  const { createWorkbench } = await import('../server/http.js')
  const { endpoint } = await service(t)
  const plain = await listen(t, createWorkbench())
  const local = await listen(t, createWorkbench({ marketUrl: endpoint }))
  const another = await listen(t, createWorkbench({ marketUrl: endpoint }))
  const tag = /<meta name="xiyu-community" content="([a-f0-9]{64})">/
  const readToken = async (url) => tag.exec(await (await fetch(url)).text())?.[1]
  const localKey = await readToken(local)
  assert.ok(localKey)
  assert.notEqual(localKey, await readToken(another))
  assert.equal(await readToken(plain), undefined)
  const query = (origin) =>
    fetch(origin + '/api/community', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin, 'X-Xiyu-Community': localKey },
      body: JSON.stringify(list),
    })
  assert.equal((await query(plain)).status, 404)
  assert.equal((await query(another)).status, 403)
  assert.deepEqual(await result(query(local)), { themes: [] })
})
