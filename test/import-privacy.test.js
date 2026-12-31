import assert from 'node:assert/strict'
import test from 'node:test'
import { addFiles, emptyLibrary } from '../web/library.js'
import { parseSession } from '../web/sessions.js'
import { archive, fixture } from './fixtures.js'

const secret = 'SAMPLE_PRIVATE'
const text = { type: 'text', text: secret }
const log = (...extra) => [fixture(), ...extra.map((row) => JSON.stringify(row))].join('\n')
const call = (args) => ({ type: 'tool/call', data: { name: 'example', arguments: args } })

test('offline visibility flags suppress the whole row before titles, rounds, usage and summaries', () => {
  const expected = parseSession(fixture())
  const rows = []
  for (const flag of [
    { role: 'developer' },
    { role: 'system' },
    { role: 'reasoning' },
    { role: 'private' },
    { visibility: 'private' },
    { visibility: 'unknown' },
    { hidden: true },
    { private: true },
  ]) {
    rows.push(
      { type: 'session/title', data: { title: secret }, ...flag },
      { type: 'tool/call', data: { name: secret, ...flag } },
      {
        type: 'user/message',
        surfaceOp: 'append',
        data: { source: { kind: 'user', ...flag }, content: [text] },
      },
      {
        type: 'tool/result',
        surfaceOp: 'append',
        data: { message: { content: [text], ...flag } },
      },
      {
        type: 'assistant/message',
        surfaceOp: 'append',
        data: {
          message: { content: [text, { type: 'text', text: 'omit this row', ...flag }] },
          usage: { inputTokens: 10, outputTokens: 20 },
        },
      },
    )
  }
  rows.push({ ...call({ content: secret }), surfaceOp: 'stream' })
  assert.deepEqual(parseSession(log(...rows)), expected)
  assert.throws(() => parseSession('{"type":"session","hidden":true}\n' + fixture()), /非公开/)
})

test('JSONL and ZIP imports redact structured credentials and retain ordinary tool arguments', async () => {
  const args = {
    password: secret,
    headers: [{ Authorization: secret, 'X-API-Key': secret }],
    nested: JSON.stringify({ access_token: secret, sessionCookie: secret, count: 2 }),
    file: 'notes.txt',
  }
  const raw = log(call(args), call(JSON.stringify(args)), {
    type: 'assistant/message',
    surfaceOp: 'append',
    data: { message: { role: 'developer', content: [text] } },
  })
  const library = emptyLibrary()
  const files = [new File([raw], 'example.jsonl'), new File([archive(raw)], 'example.zip')]
  assert.deepEqual(await addFiles(library, files, ['#000']), { added: 2, errors: [] })
  assert.ok(!JSON.stringify(library).includes(secret))
  for (const events of library.sessions) {
    const tools = events.filter((row) => row[3] === '调用 example')
    assert.equal(tools.length, 2)
    for (const tool of tools) {
      const safe = JSON.parse(tool[5])
      assert.equal(safe.file, 'notes.txt')
      assert.equal(safe.password, '[已隐藏]')
      assert.equal(JSON.parse(safe.nested).count, 2)
    }
  }
})

test('malformed or excessive tool arguments never fall back to the source text', () => {
  const rows = [
    '{"password":"' + secret,
    { nested: '{"token":"' + secret },
    [secret],
    { items: Array(300).fill(secret) },
    { items: Array(10).fill('文'.repeat(1900) + secret) },
  ]
  const parsed = parseSession(log(...rows.map(call)))
  assert.ok(!JSON.stringify(parsed).includes(secret))
  assert.ok(parsed.events.some((event) => event[5] === '…[已截断]'))
})
