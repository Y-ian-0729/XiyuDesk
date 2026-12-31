import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { DshClient } from '../server/dsh-client.js'

function make(t, mode, options = {}) {
  const fixture = fileURLToPath(new URL('./support/fixture-dsh.mjs', import.meta.url))
  const client = new DshClient({
    command: process.execPath,
    args: [fixture, mode],
    env: {},
    cwd: process.cwd(),
    model: 'test',
    provider: 'fixture',
    handshakeMs: 5000,
    ...options,
  })
  t.after(() => client.close())
  return client
}

test('handshake, two turns, ordered notifications, denial of SDK requests', async (t) => {
  const seen = []
  const client = make(t, 'ok', {
    onEvent: async (id, event) => {
      await new Promise((r) => setTimeout(r, 10))
      seen.push([id, event])
    },
    onStatus: (id, status) => seen.push([id, status]),
  })
  const started = client.start()
  assert.equal(client.start(), started)
  assert.equal((await started).serverInfo.version, 'test')
  for (const n of [1, 2]) {
    assert.deepEqual(await client.run('alpha', '多轮\n消息'), { messageId: String(n) })
    assert.deepEqual(seen.splice(0), [
      ['alpha', 'running'],
      ['alpha', { type: 'turn/end', detail: '你好', denied: true, dismissed: true }],
    ])
  }
  await Promise.all([client.close(), client.close()])
  await assert.rejects(client.start(), { code: 'DSH_CLOSED' })
})

test('close interrupts pending work and concurrent sends are refused', async (t) => {
  const began = Promise.withResolvers()
  const client = make(t, 'wait', { onStatus: () => began.resolve() })
  const first = assert.rejects(client.run('alpha', 'continue'), { code: 'DSH_CLOSED' })
  await assert.rejects(client.run('alpha', 'duplicate'), { code: 'DSH_BUSY' })
  await began.promise
  await Promise.all([client.close(), first])
})

for (const [mode, code] of [
  ['abort', 'DSH_DISCONNECTED'],
  ['large', 'DSH_LIMIT'],
  ['error', 'DSH_RPC'],
  ['stall', 'DSH_TIMEOUT'],
]) {
  test('SDK initialization failure: ' + mode, async (t) => {
    const client = make(t, mode, mode === 'stall' ? { handshakeMs: 150 } : {})
    await assert.rejects(client.start(), (err) => {
      assert.doesNotMatch(err.stack, /private/)
      assert.equal(err.code, code)
      return true
    })
  })
}
test('wait timeout ends child, missing binary reports no path', async (t) => {
  const client = make(t, 'wait', { turnMs: 100 })
  await assert.rejects(client.run('alpha', 'test'), { code: 'DSH_TIMEOUT' })
  const missing = make(t, 'unused', { command: process.execPath + '.private-missing' })
  const relative = make(t, 'unused', { command: 'node' })
  await assert.rejects(relative.start(), { code: 'DSH_START' })
  await assert.rejects(
    missing.start(),
    (err) => err.code === 'DSH_START' && !err.stack.includes('private-missing'),
  )
})
