import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { sessionMirror } from './mirror.js'
import { liveApi } from './live.js'
import { routes } from './assets.js'
import { communityProxy } from './community.js'
import { weatherService } from './weather.js'
import { tutorApi } from './tutor.js'
import { linkService } from './links.js'
import { mediaService } from './media.js'

export function createWorkbench(options = {}) {
  const nonce = options.live ? randomBytes(32).toString('hex') : null
  const api = nonce ? liveApi(nonce, options.live) : null
  const mirror = options.desktopToken && options.sync ? sessionMirror(options.sync) : null
  const media = options.desktopToken && options.media ? mediaService(options.media) : null
  const weather = options.desktopToken && options.weather ? weatherService(options.weather) : null
  const links = options.desktopToken && options.links ? linkService(options.links) : null
  const tutorKey = options.tutor ? randomBytes(32).toString('hex') : null
  const tutor = tutorKey ? tutorApi(tutorKey, options.tutor) : null
  const marketKey = options.marketUrl ? randomBytes(32).toString('hex') : null
  let community = null
  if (marketKey) {
    try {
      community = communityProxy(options.marketUrl, marketKey)
    } catch {
      console.warn('主题社区地址无效，已停用社区连接。')
    }
  }
  const app = routes(
    '/',
    nonce,
    options.desktopToken,
    !!mirror,
    !!media,
    !!weather,
    options.market,
    community ? marketKey : null,
    options.personal,
    !!links,
    tutorKey,
    options.studio,
    options.displays,
    options.crossScreen,
    options.resumeLinks,
  )
  const server = createServer((req, res) => {
    if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) {
      res.writeHead(403)
      res.end()
      return
    }
    if (links && req.url === '/api/links') {
      links(req, res).catch(() => res.destroy())
      return
    }
    if (tutor && req.url === '/api/tutor') {
      tutor.handle(req, res).catch(() => res.destroy())
      return
    }
    if (community && req.url === '/api/community') {
      community(req, res).catch(() => res.destroy())
      return
    }
    if (weather && req.url === '/api/weather') {
      weather(req, res).catch(() => res.destroy())
      return
    }
    if (media && req.url === '/api/media') {
      media(req, res).catch(() => res.destroy())
      return
    }
    if (
      mirror &&
      ['/api/sessions/sync', '/api/sessions/end', '/api/sessions/act'].includes(req.url)
    ) {
      mirror.handle(req, res).catch(() => res.destroy())
      return
    }
    if (api && ['/api/live/turn', '/api/live/stop'].includes(req.url)) {
      api.handle(req, res, req.url).catch(() => res.destroy())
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
  if (api) server.once('close', () => void api.close())
  server.shutdown = async () => {
    server.close()
    mirror?.clear()
    tutor?.close()
    await api?.close()
    server.closeAllConnections()
  }
  return server
}
