import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { link, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkbench } from '../server/http.js'
import { metadata } from '../web/media-schema.js'

const token = '3'.repeat(64)
const desktopToken = '8'.repeat(64)
const music = (size = 1000) => ({ id: randomUUID(), name: '本机测试.wav', type: 'audio/wav', size })
const save = (files, added = files, index = 0) => ({
  key: 'music',
  op: 'write',
  next: { files, index, position: 0.5 },
  added: added.map((f) => f.id),
})
const read = { op: 'read', key: 'music' }

async function setup(t, native = true) {
  const dir = await mkdtemp(join(tmpdir(), 'xiyu-media-'))
  const root = join(dir, 'desk', 'media-v1')
  const server = createWorkbench({
    desktopToken: native ? desktopToken : null,
    media: { root, token },
  }).listen(0, '127.0.0.1')
  t.after(async () => {
    await server.shutdown()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const url = origin + '/api/media'
  const request = (data, bytes = Buffer.alloc(0), headers = {}) => {
    const prefix = Buffer.from(JSON.stringify(data))
    return fetch(url, {
      method: 'POST',
      headers: {
        origin,
        'Content-Type': 'application/octet-stream',
        'X-Xiyu-Metadata': String(prefix.length),
        'X-Xiyu-Media': token,
        ...headers,
      },
      body: Buffer.concat([prefix, bytes]),
    })
  }
  return { dir, root, request, origin, url }
}

test('media service is disabled without native desktop and requires a private same-origin request', async (t) => {
  assert.equal((await (await setup(t, false)).request(read)).status, 404)
  const { request, origin, url } = await setup(t)
  const html = await (await fetch(origin)).text()
  assert.match(html, /name="xiyu-media"/)
  assert.ok(!html.includes(token))
  assert.equal((await fetch(url)).status, 405)
  assert.equal((await request(read, undefined, { origin: 'null' })).status, 403)
  assert.equal((await request(read, undefined, { 'X-Xiyu-Media': desktopToken })).status, 403)
  assert.equal((await request(read, undefined, { 'X-Xiyu-Metadata': '5000000' })).status, 413)
  assert.equal((await request({ ...read, key: '../music' })).status, 400)
  assert.equal((await request({ ...read, op: 'file', id: '../music.json' })).status, 400)
  assert.equal(await (await request(read)).json(), null)
})

test('media atomically commits, reorders, streams only selected files and cleans old copies', async (t) => {
  const { request, root } = await setup(t)
  const a = music(500123),
    b = music(70007)
  const input = Buffer.concat([Buffer.alloc(a.size, 128), Buffer.alloc(b.size, 127)])
  assert.equal((await request(save([a, b]), input)).status, 204)
  assert.equal((await request(save([b, a], [], 1))).status, 204)
  assert.deepEqual(await (await request(read)).json(), save([b, a], [], 1).next)
  const sound = await request({ op: 'file', key: 'music', id: b.id })
  assert.equal(sound.status, 200)
  assert.equal(sound.headers.get('content-type'), 'application/octet-stream')
  assert.deepEqual(Buffer.from(await sound.arrayBuffer()), input.subarray(a.size))
  assert.equal((await request(save([a], []))).status, 204)
  assert.equal((await request({ op: 'file', key: 'music', id: b.id })).status, 400)
  assert.deepEqual((await readdir(root)).sort(), ['music-' + a.id + '.bin', 'music.json'].sort())
  assert.equal((await request(save([]))).status, 204)
  assert.equal(await (await request(read)).json(), null)
  assert.deepEqual(await readdir(root), [])
})

test('a failed upload, duplicate ids or out-of-range selection leave the old playlist intact', async (t) => {
  const { request } = await setup(t)
  const a = music(),
    b = music()
  assert.equal((await request(save([a]), Buffer.alloc(a.size))).status, 204)
  for (const input of [
    save([b]),
    save([b], []),
    save([a], [], 4),
    save([a, a], []),
    save([{ ...a, name: 'C:\\private.wav' }], []),
    save([{ ...a, size: 1 }], []),
  ])
    assert.equal((await request(input)).status, 400)
  assert.deepEqual(await (await request(read)).json(), save([a]).next)
})

test('an interrupted multi-file write rolls back and restart cleans only private orphan files', async (t) => {
  const { request, root } = await setup(t)
  const a = music(),
    b = music(),
    c = music()
  await mkdir(root, { recursive: true })
  const orphan = 'music-' + randomUUID() + '.bin'
  const temp = 'music-' + randomUUID() + '.tmp'
  const safe = join(root, 'unrelated.bin')
  for (const name of [orphan, temp, 'unrelated.bin']) await writeFile(join(root, name), 'untouched')
  assert.equal((await request(save([a]), Buffer.alloc(a.size))).status, 204)
  const collision = join(root, 'music-' + c.id + '.bin')
  await writeFile(collision, 'do not overwrite')
  const bytes = Buffer.alloc(b.size + c.size, 128)
  assert.equal((await request(save([b, c]), bytes)).status, 400)
  assert.equal(await readFile(collision, 'utf8'), 'do not overwrite')
  assert.equal(await readFile(safe, 'utf8'), 'untouched')
  assert.deepEqual(await (await request(read)).json(), save([a]).next)
  const names = await readdir(root)
  assert.ok(
    !names.includes(orphan) && !names.includes(temp) && !names.includes('music-' + b.id + '.bin'),
  )
})

test('linked directories and hard-linked content are never treated as media', async (t) => {
  const { request, root, dir } = await setup(t)
  const other = join(dir, 'unrelated')
  await mkdir(other)
  await symlink(other, join(dir, 'desk'), 'junction')
  assert.equal((await request(read)).status, 400)
  assert.deepEqual(await readdir(other), [])
  await rm(join(dir, 'desk'), { recursive: true })
  const a = music()
  assert.equal((await request(save([a]), Buffer.alloc(a.size))).status, 204)
  const file = join(root, 'music-' + a.id + '.bin')
  await link(file, join(other, 'test.txt'))
  assert.equal((await request({ op: 'file', key: 'music', id: a.id })).status, 400)
  const disk = join(root, 'music.json')
  await writeFile(disk, '{')
  assert.equal((await request(save([]))).status, 400)
  assert.equal(await readFile(disk, 'utf8'), '{')
})

test('local media limits and allowed types are shared between browser and host', () => {
  const MiB = 1024 * 1024
  const state = { files: [music()] }
  for (const key of ['music.', 'wall3', 'wall0', 'music/'])
    assert.throws(() => metadata(key, state))
  assert.throws(() => metadata('music', { files: [music(129 * MiB)] }))
  assert.throws(() =>
    metadata('music', { files: Array.from({ length: 9 }, () => music(128 * MiB)) }),
  )
  assert.throws(() => metadata('music', { files: Array.from({ length: 301 }, () => music()) }))
  assert.throws(() => metadata('wall2', { files: [{ ...music(), type: 'image/svg+xml' }] }))
  assert.throws(() => metadata('wall1', { files: [{ ...music(9 * MiB), type: 'image/png' }] }))
  const fixture = { ...music(), name: 'image.jpg', type: 'image/jpeg' }
  assert.deepEqual(metadata('wall0', { files: [fixture] }).files, [fixture])
})
