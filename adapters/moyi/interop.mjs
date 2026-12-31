// Cross-runtime test. The Flutter harness supplies its temporary synthetic directory.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { linkService } from '../../server/links.js'

const [, , root, action] = process.argv
assert.equal(basename(root), 'links')
assert.match(basename(dirname(root)), /^xiyu-moyi-test-/)
const token = randomUUID()
const service = linkService({ root, token })
async function request(action, params = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify({ kind: 'moyi', action, ...params }))])
  req.method = 'POST'
  req.headers = {
    host: 'localhost',
    origin: 'http://localhost',
    'content-type': 'application/json',
    'x-xiyu-links': token,
  }
  let status, body
  await service(req, {
    writeHead: code => { status = code },
    end: text => { body = JSON.parse(text) },
  })
  assert.equal(status, 200, body.error)
  return body
}
const { moyi } = await request('probe')
assert.equal(moyi.error, undefined)
assert.deepEqual(moyi.counts, [2, 1])
assert.equal(moyi.protected, 1)
if (action === 'propose') {
  await request('enable', { scope: moyi.scope })
  const first = await request('plan', { local: { entries: [], tasks: [] } })
  assert.equal(first.next.entries[0].text, '今日读书')
  assert.equal((await request('commit', { token: first.token })).pending, false)
  const local = first.next
  local.entries[0].text = '工作台修改'
  local.tasks[0].done = true
  const edit = await request('plan', { local })
  assert.equal((await request('commit', { token: edit.token })).pending, true)
} else {
  assert.equal(action, 'finish')
  const { op, entries, tasks } = JSON.parse(await readFile(join(root,'moyi.desk.json'), 'utf8'))
  assert.equal(moyi.ack, op)
  const result = await request('plan', { local: { entries, tasks } })
  assert.equal(result.next.entries[0].text, '墨忆再次修改')
  assert.equal(result.next.tasks[0].done, true)
  assert.equal((await request('commit', { token: result.token })).pending, false)
  assert.equal((await request('plan', { local: result.next })).clean, true)
}
