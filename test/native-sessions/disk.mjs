import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { appendFile, mkdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createWorkbench } from '../../server/http.js'

// Compare the native reader with the existing service on exactly the same
// private fixture. It has no channel to an installed DSH process.
export async function diskFixture(temp) {
  const root = join(temp, 'sessions')
  const token = randomBytes(32).toString('hex')
  const server = createWorkbench({
    desktopToken: randomBytes(32).toString('hex'),
    nativeOnly: true,
    sync: {
      token,
      root,
      bridge: {
        async catalog() {
          throw new Error('offline')
        },
      },
    },
  }).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    async function sync(selected = null, version = null) {
      const response = await fetch(origin + '/api/sessions/sync', {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          'x-xiyu-sessions': token,
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify({ selected, version }),
      })
      assert.equal(response.status, 200)
      const result = await response.json()
      assert.equal(result.source, 'disk')
      assert.equal(result.remaining, 0)
      assert.doesNotMatch(JSON.stringify(result), /DO_NOT_SHOW|secret-location/)
      return result
    }
    const row = (type, data = {}, extra = {}) => ({
      type,
      time: 1699999999000,
      surfaceOp: 'append',
      data,
      ...extra,
    })
    const text = (text) => ({ type: 'text', text })
    const user = (value) =>
      row('user/message', { source: { kind: 'user' }, content: [text(value)] })
    const end = row('turn/end', { reason: { kind: 'completed' } })
    const redacted = 'DO_NOT_SHOW'
    const main = [
      row('session/title', { title: '校验数据' }),
      row('request/context', { model: 'local-fast', key: redacted }),
      row('request/context', { model: redacted }, { private: true }),
      row('session/title', { title: redacted }, { hidden: true }),
      row('turn/start'),
      user('核对一下'),
      row('assistant/message', { message: { role: 'developer', content: [text(redacted)] } }),
      row('assistant/message', { message: { content: [text(redacted)] } }, { surfaceOp: 'stream' }),
      row('user/message', {
        source: { kind: 'user', visibility: 'private' },
        content: [text(redacted)],
      }),
      row('user/message', {
        source: { kind: 'user' },
        content: [text(redacted), { ...text(redacted), private: true }],
      }),
      row('step/start'),
      row('approval/asked', { toolName: '预览', id: redacted }),
      row('approval/decided', { outcome: 'allowed-once' }),
      row('tool/call', {
        name: '预览',
        callId: 'tool-1',
        arguments: { count: 3, api_key: redacted, nested: { token: redacted } },
      }),
      row('tool/call', {
        name: '私密参数',
        callId: 'tool-2',
        arguments: { nested: '\uFEFF{"token":"DO_NOT_SHOW"}' },
      }),
      row('tool/result', { message: { toolCallId: 'tool-1', content: [text('公开的工具结果')] } }),
      row('assistant/message', {
        message: { content: [text('初步结论')] },
        usage: { inputTokens: 9, outputTokens: 1 },
      }),
      row('step/end'),
      end,
    ]
    for (let i = 2; i <= 6; i++)
      main.push(
        row('turn/start'),
        user('核对 ' + i),
        row('assistant/message', {
          message: { content: [text('结论 ' + i)] },
          usage: { inputTokens: i, outputTokens: 2 },
        }),
        end,
      )
    async function create(id, rows, extra = {}, complete = true) {
      const folder = join(root, '--secret-location--', id)
      await mkdir(folder, { recursive: true })
      const path = join(folder, 'session.v4.jsonl')
      const header = {
        type: 'session',
        version: 4,
        id,
        model: 'local',
        delegationDepth: 0,
        cwd: redacted,
        ...extra,
      }
      const data =
        [header, ...rows]
          .map((item) =>
            JSON.stringify(item)
              .replace('"inputTokens":9', '"inputTokens":9.0')
              .replace('"outputTokens":1', '"outputTokens":1e0'),
          )
          .join('\n') + (complete ? '\n' : '')
      await writeFile(path, data, { flag: 'wx' })
      return { path, data }
    }
    await mkdir(join(temp, 'storages'))
    await writeFile(
      join(temp, 'storages', 'workspace.json'),
      JSON.stringify({
        unit: { name: 'workspace', version: 2 },
        global: { archivedSessionIds: ['archived'], pinnedSessionIds: ['alpha'] },
      }),
    )
    await create('archived', [user(redacted)])
    await create('child', [user(redacted)], { delegationDepth: 1 })
    await create('hidden', [user(redacted)], { private: true })
    await create('other', [row('turn/start'), user('没有置顶'), end])
    const { path, data } = await create('alpha', main, {}, false)
    // An old pinned project precedes the more recently modified entry.
    await utimes(path, 1600000000, 1600000000)
    const index = await sync()
    assert.equal(index.items.length, 2)
    const first = index.items[0]
    assert(first.pinned && first.partial)
    const before = await sync(first.id)
    await appendFile(path, '\n')
    const after = await sync(first.id, first.version)
    assert.equal(after.items[0].partial, false)
    assert.equal(after.detail.nodes.length, 4)
    assert.match(JSON.stringify(after.detail.events), /已隐藏/)
    assert.equal(after.items[0].done, 6)
    await writeFile(join(temp, 'before.json'), JSON.stringify(before))
    await writeFile(join(temp, 'after.json'), JSON.stringify(after))
    await writeFile(path, data)
    await utimes(path, 1600000000, 1600000000)
    return root
  } finally {
    await server.shutdown()
  }
}
