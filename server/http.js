import { createServer } from 'node:http'
import { routes } from './assets.js'

export function createWorkbench() {
  const app = routes('/')
  return createServer((req, res) => {
    if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) {
      res.writeHead(403)
      res.end()
      return
    }
    const handler = app.get(req.url.split('?')[0])
    if (!handler) {
      res.writeHead(404)
      res.end()
      return
    }
    handler(req, res)
  })
}
