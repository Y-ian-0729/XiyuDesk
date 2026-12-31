import test from 'node:test'
import assert from 'node:assert/strict'
import { publicEvent } from '../server/public-events.js'
import { parseSession } from '../web/sessions.js'

const block = (text) => ({ type: 'text', text, metadata: 'hidden' })
const append = (type, data) => ({ type, surfaceOp: 'append', data, raw: 'hidden' })
const call = (args) => ({ type: 'tool/call', data: { name: 'read', callId: 4, arguments: args } })

test('live events round trip through the v4 session parser without private fields', () => {
  const message = { content: [{ type: 'reasoning', text: 'hidden' }, block('摘要 key.1')] }
  const events = [
    { type: 'session/title', data: { title: '演示 key.1' } },
    { type: 'turn/start', time: 123, data: { turn: 2, raw: 'hidden' } },
    append('user/message', { source: { kind: 'user', id: 'hidden' }, content: [block('问题 key.1')] }),
    { type: 'step/start', data: { step: 3 } },
    { type: 'assistant/attempt', data: { error: 'hidden' } },
    call({ path: 'key.1' }),
    append('tool/result', { message: { ...message, toolCallId: 4, isError: true, error: 'hidden' } }),
    append('assistant/message', {
      message,
      usage: { inputTokens: 2, outputTokens: 9, cost: 'hidden' },
    }),
    { type: 'step/end', data: {} },
    { type: 'turn/end', data: { reason: { kind: 'completed', error: 'hidden' } } },
  ].map((event) => publicEvent(event, ['', 'key.1']))
  assert.ok(events.every(Boolean))
  assert.deepEqual(events[1], { type: 'turn/start', time: 123, data: { turn: 2 } })
  assert.deepEqual(events[3].data, { step: 3 })
  const jsonl = [{ type: 'session', version: 4 }, ...events].map((e) => JSON.stringify(e)).join('\n')
  assert.doesNotMatch(jsonl, /hidden|key\.1/)
  const session = parseSession(jsonl)
  assert.equal(session.title, '演示 [已隐藏]')
  assert.equal(session.summary, '摘要 [已隐藏]')
  assert.deepEqual(session.usage, { input: 2, output: 9 })
  assert.equal(session.done, 1)
  assert.equal(session.calls, 1)
  assert.ok(session.events.some((row) => row[1] === 'err' && row[3] === 'read 返回'))
})

test('hidden events, streams and non-user input do not cross the API', () => {
  const message = { content: [block('hidden')] }
  for (const type of [
    'system/message',
    'developer/message',
    'assistant/reasoning',
    'stream',
    'other',
  ]) {
    assert.equal(publicEvent(append(type, { message })), null)
  }
  for (const kind of ['system', 'developer', 'tool', undefined]) {
    assert.equal(publicEvent(append('user/message', { source: { kind }, ...message })), null)
  }
  for (const type of ['assistant/message', 'user/message', 'tool/result']) {
    const data = { message, source: { kind: 'user' }, ...message }
    assert.equal(publicEvent({ type, surfaceOp: 'stream', data }), null)
  }
  assert.equal(publicEvent({ ...call({}), surfaceOp: 'stream' }), null)
  for (const role of ['developer', 'system']) {
    assert.equal(publicEvent(append('assistant/message', { message: { ...message, role } })), null)
  }
  const data = { message: { content: [{ type: 'reasoning', text: 'hidden' }] } }
  assert.equal(publicEvent(append('assistant/message', data)), null)
  data.usage = { inputTokens: 0, outputTokens: 7 }
  assert.deepEqual(publicEvent(append('assistant/message', data)).data, {
    message: { content: [] },
    usage: data.usage,
  })
})

test('nested tool secrets are redacted in object and JSON arguments', () => {
  const args = {
    headers: [{ Authorization: 'hidden', 'X-API-Key': 'hidden' }],
    params: { password: 'hidden', access_token: 'hidden', apiKey: 'hidden' },
    body: JSON.stringify({ clientSecret: 'hidden' }),
    path: 'ok/file.txt',
    'key.1': 'key.1key.1',
  }
  for (const value of [args, JSON.stringify(args)]) {
    const result = publicEvent(call(value), ['key.1']).data.arguments
    assert.doesNotMatch(result, /hidden|key\.1/)
    assert.equal(JSON.parse(result).path, args.path)
  }
  assert.equal(args.params.password, 'hidden')
})

test('malformed events, bad tool arguments and oversized text fail safely', () => {
  for (const event of [
    null,
    false,
    [],
    {},
    { type: 'step/end', data: null },
    append('assistant/message', {}),
  ]) {
    assert.equal(publicEvent(event), null)
  }
  const cyclic = {}
  cyclic.child = cyclic
  for (const args of ['{"password":"hidden"', cyclic, { list: Array(1000).fill('hidden') }]) {
    assert.equal(publicEvent(call(args)).data.arguments, '[已隐藏]')
  }
  const data = { message: { content: [block('字'.repeat(7998) + 'SECRET' + '字'.repeat(99999))] } }
  const result = publicEvent(append('assistant/message', data), ['SECRET'])
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 65536)
  assert.match(result.data.message.content[0].text, /已截断/)
  assert.doesNotMatch(result.data.message.content[0].text, /SE/)
  assert.deepEqual(publicEvent({ type: 'turn/end', data: { reason: { kind: 'hidden' } } }).data, {
    reason: { kind: 'unknown' },
  })
})

test('log and live projections reject private visibility annotations even on text blocks', () => {
  const response = () => append('assistant/message', { message: { content: [block('secret')] } })
  for (const field of [
    { role: 'private' },
    { hidden: true },
    { private: true },
    { visibility: 'future-format' },
  ]) {
    for (const target of [
      (e) => e,
      (e) => e.data,
      (e) => e.data.message,
      (e) => e.data.message.content[0],
    ]) {
      const e = response()
      Object.assign(target(e), field)
      assert.equal(publicEvent(e), null)
    }
  }
  assert.ok(publicEvent({ ...response(), visibility: 'public' }))
})
