// The same public events go through both the local bridge and the disk adapter.
export function syntheticTurn() {
  const block = [
    ['turn/start', {}],
    [
      'user/message',
      { source: { kind: 'user' }, content: [{ type: 'text', text: '检查示例项目' }] },
    ],
    ['tool/call', { callId: '1', name: '示例', arguments: { count: 2 } }],
    ['tool/result', { message: { toolCallId: '1', content: [{ type: 'text', text: '完成' }] } }],
    [
      'assistant/message',
      {
        message: { content: [{ type: 'text', text: '示例项目核对完成。' }] },
        usage: { inputTokens: 100, outputTokens: 20 },
      },
    ],
    ['turn/end', { reason: { kind: 'completed' } }],
  ].map(([type, data]) => ({ time: Date.now(), type, data, surfaceOp: 'append' }))
  return block
}
