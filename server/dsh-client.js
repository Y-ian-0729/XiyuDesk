import { spawn } from 'node:child_process'
import { isAbsolute } from 'node:path'

const MAX_FRAME = 8 * 1024 * 1024
const error = (code, message) => Object.assign(new Error(message), { code })

// One independent stdio runtime. Commands, environment and cwd are supplied by
// the server, never by a browser. SDK events are raw: project them before display.
export class DshClient {
  #opts
  #child
  #started
  #failure
  #closed = Promise.resolve()
  #next = 1
  #pending = new Map()
  #active = new Set()

  constructor(options) {
    this.#opts = { handshakeMs: 30_000, turnMs: 600_000, ...options }
  }

  start() {
    if (this.#failure) return Promise.reject(this.#failure)
    this.#started ??= this.#boot().catch((err) => {
      this.#stop(err)
      throw err
    })
    return this.#started
  }

  async #boot() {
    const { command, args = [], env, cwd, provider, model, handshakeMs } = this.#opts
    const unavailable = error('DSH_START', '无法启动 DSH，请检查运行时和工作目录。')
    if (typeof command !== 'string' || !isAbsolute(command) || !Array.isArray(args)) throw unavailable
    try {
      this.#child = spawn(command, args, {
        env,
        cwd,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      })
    } catch {
      throw unavailable
    }
    const child = this.#child
    const offline = () => this.#stop(error('DSH_DISCONNECTED', 'DSH 连接已断开。'))
    this.#closed = new Promise((resolve) => child.once('close', resolve))
    child.once('error', () => this.#stop(unavailable))
    child.stdin.on('error', offline)
    this.#read(child.stdout).then(offline, offline)

    const result = await this.#request(
      'initialize',
      {
        cwd,
        model,
        provider,
        approvalRequests: true,
        capabilities: { userQuestions: true },
      },
      handshakeMs,
    )
    if (result?.serverInfo?.name !== 'deepseek-harness-sdk-runtime') {
      throw error('DSH_PROTOCOL', '无法识别这个 DSH SDK 运行时。')
    }
    return result
  }

  async run(sessionId, text) {
    if (typeof sessionId !== 'string' || !sessionId || typeof text !== 'string' || !text.trim()) {
      throw error('DSH_INPUT', '请指定会话并输入消息。')
    }
    if (this.#active.has(sessionId)) throw error('DSH_BUSY', '当前会话仍在执行。')
    this.#active.add(sessionId)
    try {
      await this.start()
      const receipt = await this.#request(
        'session/prompt',
        {
          sessionId,
          contentBlocks: [{ type: 'text', text }],
        },
        this.#opts.handshakeMs,
      )
      if (typeof receipt?.messageId !== 'string') {
        this.#stop(error('DSH_PROTOCOL', 'DSH 没有返回消息编号。'))
        throw this.#failure
      }
      // session/prompt only acknowledges queueing. session/wait is the ordered
      // barrier after the turn's events and managed child work have drained.
      await this.#request('session/wait', { sessionId }, this.#opts.turnMs)
      return receipt
    } finally {
      this.#active.delete(sessionId)
    }
  }

  #request(method, params, timeout) {
    if (this.#failure) return Promise.reject(this.#failure)
    const id = this.#next++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#stop(error('DSH_TIMEOUT', method === 'initialize' ? 'DSH 握手超时。' : 'DSH 请求超时。'))
      }, timeout)
      this.#pending.set(id, { method, resolve, reject, timer })
      this.#send({ id, method, params })
    })
  }

  #send(frame) {
    try {
      const line = JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n'
      if (Buffer.byteLength(line) + this.#child.stdin.writableLength > MAX_FRAME) {
        this.#stop(error('DSH_LIMIT', 'DSH 发送缓冲超出限制。'))
        return
      }
      this.#child.stdin.write(line)
    } catch {
      this.#stop(error('DSH_DISCONNECTED', '无法写入 DSH 连接。'))
    }
  }

  async #read(stream) {
    // Split on byte boundaries so even an unterminated line is bounded.
    let parts = []
    let length = 0
    for await (const chunk of stream) {
      let offset = 0
      while (offset < chunk.length && !this.#failure) {
        const end = chunk.indexOf(10, offset)
        const part = chunk.subarray(offset, end < 0 ? chunk.length : end)
        length += part.length
        if (length > MAX_FRAME) {
          this.#stop(error('DSH_LIMIT', 'DSH 消息超出 8 MiB 限制。'))
          return
        }
        parts.push(part)
        if (end < 0) break
        const line = Buffer.concat(parts, length).toString('utf8')
        parts = []
        length = 0
        offset = end + 1
        let frame
        try {
          frame = JSON.parse(line)
        } catch {
          continue
        }
        if (frame?.jsonrpc === '2.0') await this.#receive(frame)
      }
    }
  }

  async #receive({ id, method, params, result, error: rpcError }) {
    // Server-initiated requests can have the same id as a pending client call.
    if (method !== undefined) {
      if (id !== undefined) {
        if (method === 'approval/request') this.#send({ id, result: { outcome: 'rejected' } })
        else if (method === 'user-question/ask') this.#send({ id, result: { cancelled: true } })
        else this.#send({ id, error: { code: -32601, message: 'Method not found' } })
      } else if (typeof params?.sessionId === 'string') {
        if (method === 'session.event') await this.#opts.onEvent?.(params.sessionId, params.event)
        if (method === 'session.status') await this.#opts.onStatus?.(params.sessionId, params.status)
      }
      return
    }
    const call = this.#pending.get(id)
    if (!call) return
    this.#pending.delete(id)
    clearTimeout(call.timer)
    if (rpcError || result === undefined) {
      // Runtime errors may include request text, absolute paths and provider credentials.
      call.reject(
        error(
          'DSH_RPC',
          call.method === 'initialize'
            ? 'DSH 初始化失败，请检查模型和提供商设置。'
            : 'DSH 未能完成请求。',
        ),
      )
    } else call.resolve(result)
  }

  #stop(reason) {
    if (this.#failure) return
    this.#failure = reason
    for (const call of this.#pending.values()) {
      clearTimeout(call.timer)
      call.reject(reason)
    }
    this.#pending.clear()
    const child = this.#child
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
    const kill = setTimeout(() => child.kill('SIGKILL'), 1200)
    this.#closed.then(() => clearTimeout(kill))
    if (child.stdin.writable) {
      this.#send({ id: this.#next++, method: 'shutdown' })
      child.stdin.end()
    }
  }

  close() {
    this.#stop(error('DSH_CLOSED', 'DSH 会话已关闭。'))
    return this.#closed
  }
}
