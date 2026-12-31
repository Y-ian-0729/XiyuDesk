import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'

const mode = process.argv[2]
const write = (payload) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...payload }) + '\n')
const counts = new Map()
let initialized = false,
  denied = false,
  dismissed = false
for await (const input of createInterface({ input: process.stdin })) {
  const { id, method, params, result, jsonrpc } = JSON.parse(input)
  assert.equal(jsonrpc, '2.0')
  if (method === 'shutdown') break
  if (method === 'initialize') {
    if (mode === 'stall') continue
    if (mode === 'abort') process.exit(1)
    if (mode === 'large') {
      process.stdout.write('x'.repeat(8 * 1024 * 1024 + 1))
      continue
    }
    if (mode === 'error') {
      process.stderr.write('private stderr')
      write({ id, error: { code: -32603, message: 'private config', data: 'private data' } })
      continue
    }
    assert.equal(initialized, false)
    assert.equal(params.approvalRequests, true)
    assert.equal(params.capabilities.userQuestions, true)
    assert.equal(params.model, 'test')
    initialized = true
    write({ id, result: { serverInfo: { name: 'deepseek-harness-sdk-runtime', version: 'test' } } })
  } else if (method === 'session/prompt') {
    assert.equal(initialized, true)
    const { sessionId, contentBlocks } = params
    assert.equal(contentBlocks[0].type, 'text')
    const count = (counts.get(sessionId) ?? 0) + 1
    counts.set(sessionId, count)
    write({ method: 'session.status', params: { sessionId, status: 'running' } })
    // An incoming request may share the outgoing prompt's numeric ID.
    write({ id, method: 'approval/request', params: { sessionId, toolName: 'write' } })
    write({ id: 'question', method: 'user-question/ask', params: { sessionId, questions: [] } })
    write({ id, result: { messageId: String(count) } })
  } else if (!method) {
    if (id === 'question') dismissed = result.cancelled === true
    else denied = result.outcome === 'rejected'
  } else if (method === 'session/wait') {
    if (mode === 'wait') continue
    const { sessionId } = params
    const frame = Buffer.from(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'session.event',
        params: {
          sessionId,
          event: { type: 'turn/end', detail: '你好', denied, dismissed },
        },
      }) + '\r\n',
    )
    const cut = frame.indexOf('你') + 1
    process.stdout.write(frame.subarray(0, cut))
    await new Promise((r) => setTimeout(r, 5))
    process.stdout.write(frame.subarray(cut))
    write({ id, result: {} })
  } else throw new Error('Unexpected method')
}
