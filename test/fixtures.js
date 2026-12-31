import { crc32, deflateRawSync } from 'node:zlib'

// Fabricated test events. Never use a personal session as a fixture.
export function fixture(title = '整理晨会笔记') {
  let seq = 0
  const event = (type, data, op) => ({
    seq: ++seq,
    time: 1700000000000 + seq * 60000,
    type,
    data,
    surfaceOp: op,
  })
  const text = (value) => ({ type: 'text', text: value })
  const user = (content) =>
    event('user/message', { source: { kind: 'user' }, content: [text(content)] }, 'append')
  return [
    { type: 'session', version: 4, id: 'fixture', createdAt: 1700000000000 },
    event('session/title', { title }),
    event('turn/start', { turn: 1 }),
    user('请列出下周的工作。'),
    event('user/message', { source: { kind: 'injected' }, content: [text('invisible')] }, 'append'),
    event('developer/message', { content: [text('invisible')] }),
    event('step/start', { turn: 1, step: 1 }),
    event('tool/call', { name: 'read_notes', callId: 34, arguments: '{"date":"Monday"}' }),
    event('tool/result', { message: { toolCallId: 34, content: [text('准备资料')] } }, 'append'),
    event(
      'assistant/message',
      {
        message: {
          content: [{ type: 'reasoning', text: 'invisible' }, text('先准备资料，再发出会议邀请。')],
        },
        usage: { inputTokens: 1600, outputTokens: 125, totalTokens: 1725 },
      },
      'append',
    ),
    event('step/end', { turn: 1, step: 1 }),
    event('turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
    .map((e) => JSON.stringify(e))
    .join('\n')
}
// Minimal single-member ZIP for testing both storage methods and CRC validation.
export function archive(text, file = 'session.v4.jsonl', deflated = true) {
  const raw = Buffer.from(text),
    b = deflated ? deflateRawSync(raw) : raw,
    name = Buffer.from(file)
  const head = Buffer.alloc(30),
    record = Buffer.alloc(46),
    end = Buffer.alloc(22)
  head.writeUInt32LE(0x04034b50)
  head.writeUInt16LE(20, 4)
  head.writeUInt16LE(deflated ? 8 : 0, 8)
  head.writeUInt32LE(crc32(raw), 14)
  head.writeUInt32LE(b.length, 18)
  head.writeUInt32LE(raw.length, 22)
  head.writeUInt16LE(name.length, 26)
  record.writeUInt32LE(0x02014b50)
  head.copy(record, 6, 4, 30)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(record.length + name.length, 12)
  end.writeUInt32LE(head.length + name.length + b.length, 16)
  return Buffer.concat([head, name, b, record, name, end])
}
