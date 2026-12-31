// A separate Cordis bundle drives one synthetic session alongside the unmodified
// shipped bridge. It never registers or executes a model tool.
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'

export const name = 'xiyu-compat-fixture'
export const inject = ['sessionController', 'agents', 'approval']
export function apply(ctx) {
  const sessionId = process.env.PROBE_SESSION
  const fail = () => writeFileSync('failed', 'fixture')
  if (typeof ctx.sessionController.resumeQueue === 'function') writeFileSync('resumeQueue', 'yes')
  ctx.on('tools/execute', async () => {
    writeFileSync('blocked', 'tool')
    throw Error('No tools permitted during compatibility tests')
  }, { prepend: true })

  // The mock holds the second request open while the real approval gateway
  // handles a synthetic audit pair. There is no executable operation behind it.
  async function requestApproval() {
    const agent = ctx.agents.get(sessionId)
    const callId = randomUUID()
    const toolName = 'compat_fixture'
    agent.session.append('tool/call', {
      turn: 2, step: 1, callId, name: toolName, arguments: '{"synthetic":true}',
    })
    const decision = await ctx.approval.request({ agent, callId, toolName, reason: 'Test only' })
    if (decision === 'allowed-once') writeFileSync('approved', 'yes')
    else fail()
  }
  ctx.on('session/event', (session, event) => {
    if (session.id === sessionId && event.type === 'step/start' && event.data.turn === 2)
      setImmediate(() => requestApproval().catch(fail))
  })
  async function seed() {
    await ctx.sessionController.create({ sessionId, cwd: process.cwd() })
    await ctx.sessionController.prompt({
      sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text: 'first' }],
    }, AbortSignal.timeout(10000))
    await ctx.agents.get(sessionId).whenIdle()
    writeFileSync('ready', 'yes')
  }
  setTimeout(() => seed().catch(fail), 1200)
}
