import { randomBytes } from 'node:crypto'
import { componentFiles } from './component-files.js'
import { componentTraffic } from './component-traffic.js'

const failures = new Set(['invalid', 'unavailable', 'untrusted', 'conflict', 'storage'])
export function componentApi(store) {
  const key = randomBytes(32).toString('hex')
  const traffic = componentTraffic(store)
  async function handle(req, res) {
    const reply = (code, data) => {
      res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(JSON.stringify(data))
    }
    if (
      req.method !== 'POST' ||
      req.headers['x-xiyu-components'] !== key ||
      !/^(127\.0\.0\.1|localhost):[0-9]+$/.test(req.headers.host) ||
      req.headers.origin !== 'http://' + req.headers.host ||
      req.headers['content-type'] !== 'application/json' ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
    ) {
      req.resume()
      return reply(403, { error: 'denied' })
    }
    try {
      let text = ''
      for await (const chunk of req) {
        if (text.length + chunk.length > 512) return reply(413, { error: 'invalid' })
        text += chunk
      }
      const cmd = JSON.parse(text)
      if (!cmd || Array.isArray(cmd) || typeof cmd.action !== 'string')
        return reply(400, { error: 'invalid' })
      if (cmd.action === 'traffic' && Object.keys(cmd).length === 1) {
        // This hot path must never scan disk or contact the market.
        const totals = traffic.current()
        if (!totals) return reply(403, { error: 'denied' })
        return reply(200, {
          traffic: totals,
          cache: store.footprint(),
          installed: store.installedSummary(),
        })
      }
      let status
      if (['status', 'refresh'].includes(cmd.action) && Object.keys(cmd).length === 1) {
        status = await store.status(cmd.action === 'refresh')
      } else {
        if (
          !['install', 'update', 'remove'].includes(cmd.action) ||
          typeof cmd.id !== 'string' ||
          !Object.hasOwn(componentFiles, cmd.id) ||
          typeof cmd.revision !== 'string' ||
          !/^[a-f0-9]{64}$/.test(cmd.revision) ||
          Object.keys(cmd).length !== 3
        )
          return reply(400, { error: 'invalid' })
        status = await store.change(cmd)
      }
      if (!status.installed.resources) traffic.reset()
      const installed = Object.fromEntries(
        Object.entries(status.installed).map(([id, item]) => [
          id,
          { ...item, files: componentFiles[id] },
        ]),
      )
      return reply(200, { ...status, installed })
    } catch (error) {
      return reply(error.code === 'conflict' ? 409 : 400, {
        error: failures.has(error.code) ? error.code : 'invalid',
      })
    }
  }
  return { key, handle, store, traffic }
}
