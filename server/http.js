import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { routes } from './assets.js'
import { componentApi } from './component-api.js'
import { createRequire } from 'node:module'

// Factories are synchronous and local. A Windows host advertises available
// services at boot, but a dormant package need not create a service instance.
const require = createRequire(import.meta.url)
function onDemand(create) {
  let instance
  return {
    async handle(req, res) {
      try {
        instance ??= create()
      } catch {
        req.resume()
        res.writeHead(503, { 'Cache-Control': 'no-store' })
        res.end()
        return
      }
      if (typeof instance === 'function') return instance(req, res)
      return instance.handle(req, res)
    },
    close() {
      instance?.clear?.()
      instance?.close?.()
    },
  }
}
export function createWorkbench(options = {}) {
  const components = options.componentStore ? componentApi(options.componentStore) : null
  const nonce = options.live ? randomBytes(32).toString('hex') : null
  const api = nonce ? require('./live.js').liveApi(nonce, options.live) : null
  const sessionOptions = options.sync && { ...options.sync, cooperative: !!options.nativeOnly }
  const mirror =
    options.desktopToken && options.sync
      ? onDemand(() => require('./mirror.js').sessionMirror(sessionOptions))
      : null
  // Each native screen has a separate selection, action grant, and expiry.
  // The opaque panel id never substitutes for the authenticated sync header.
  const panels = new Map()
  function sessionPanel(req, res) {
    const id = req.headers['x-xiyu-panel']
    if (!options.nativeOnly || id === undefined) return mirror
    if (
      !/^[a-f0-9]{32}$/.test(id) ||
      req.method !== 'POST' ||
      req.headers['x-xiyu-sessions'] !== options.sync.token ||
      req.headers.origin !== 'http://' + req.headers.host
    )
      return null
    let slot = panels.get(id)
    if (!slot) {
      if (panels.size >= 16 || req.url !== '/api/sessions/sync') return null
      slot = { channel: onDemand(() => require('./mirror.js').sessionMirror(sessionOptions)) }
      panels.set(id, slot)
    }
    const drop = () => {
      if (panels.get(id) !== slot) return
      clearTimeout(slot.timer)
      slot.channel.close()
      panels.delete(id)
    }
    clearTimeout(slot.timer)
    slot.timer = setTimeout(drop, 150000)
    slot.timer.unref()
    if (req.url === '/api/sessions/end')
      res.once('finish', () => {
        if (res.statusCode === 200) drop()
      })
    return slot.channel
  }
  const media =
    options.desktopToken && options.media
      ? onDemand(() => require('./media.js').mediaService(options.media))
      : null
  const weather =
    options.desktopToken && options.weather
      ? onDemand(() => require('./weather.js').weatherService(options.weather, components?.traffic))
      : null
  const links =
    options.desktopToken && options.links
      ? onDemand(() => require('./links.js').linkService(options.links))
      : null
  const tutorKey = options.tutor ? randomBytes(32).toString('hex') : null
  const tutor = tutorKey
    ? onDemand(() => require('./tutor.js').tutorApi(tutorKey, options.tutor, components?.traffic))
    : null
  const marketKey = options.marketUrl ? randomBytes(32).toString('hex') : null
  let community = null
  if (marketKey) {
    try {
      community = require('./community.js').communityProxy(
        options.marketUrl,
        marketKey,
        components?.traffic,
      )
    } catch {
      console.warn('主题社区地址无效，已停用社区连接。')
    }
  }
  const app = options.nativeOnly
    ? new Map()
    : routes(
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
        options.packs ?? 'compat',
        components,
      )
  const server = createServer((req, res) => {
    if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) {
      res.writeHead(403)
      res.end()
      return
    }
    if (
      options.sampleToken &&
      req.url === '/api/native/archive' &&
      components?.store.version('archive')
    ) {
      require('./native-archive.js')
        .nativeArchive(req, res, options.sampleToken)
        .catch(() => res.destroy())
      return
    }
    if (options.sampleToken && req.url === '/api/native/examples') {
      req.resume()
      if (
        req.method !== 'POST' ||
        req.headers['x-xiyu-sync'] !== options.sampleToken ||
        !/^(127\.0\.0\.1|localhost):[0-9]+$/.test(req.headers.host) ||
        req.headers.origin !== 'http://' + req.headers.host ||
        req.headers['sec-fetch-site'] !== 'same-origin'
      ) {
        res.writeHead(403).end()
        return
      }
      // Reuse the same local examples as the browser. Never resolve DSH here.
      const { sampleWorkspace, sampleColors } = require('../web/examples.js')
      const sample = sampleWorkspace(sampleColors)
      const { projects, content, sessions } = sample
      const graphs = projects.map((p, i) => sample.graphData(p, i))
      const revised = projects.map((p, i) => sample.graphData({ ...p, rev: 1 }, i))
      const turns = projects.map((p, i) => {
        const start = sessions[i].length
        sample.appendTurn({ ...p, rev: 1, log: [{}] }, i, {
          text: content[i].example,
          node: 0,
          step: '',
          model: p.model,
          mode: p.mode,
          custom: false,
        })
        return sessions[i].splice(start).slice(1)
      })
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ projects, content, sessions, graphs, revised, turns }))
      return
    }
    if (components && req.url === '/api/components') {
      components.handle(req, res).catch(() => res.destroy())
      return
    }
    if (links && req.url === '/api/links') {
      links.handle(req, res).catch(() => res.destroy())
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
      weather.handle(req, res).catch(() => res.destroy())
      return
    }
    if (media && (req.url === '/api/media' || req.url.startsWith('/api/media/audio/'))) {
      media.handle(req, res).catch(() => res.destroy())
      return
    }
    if (
      mirror &&
      ['/api/sessions/sync', '/api/sessions/end', '/api/sessions/act'].includes(req.url)
    ) {
      const channel = sessionPanel(req, res)
      if (channel) channel.handle(req, res).catch(() => res.destroy())
      else {
        req.resume()
        res.writeHead(403)
        res.end()
      }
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
  Object.defineProperty(server, 'nativeCommunityKey', { value: community ? marketKey : null })
  Object.defineProperty(server, 'nativeLiveKey', { value: nonce })
  Object.defineProperty(server, 'nativeTutorKey', { value: tutorKey })
  Object.defineProperty(server, 'nativeComponentKey', { value: components?.key })
  if (api) server.once('close', () => void api.close())
  server.shutdown = async () => {
    server.close()
    mirror?.close()
    for (const slot of panels.values()) {
      clearTimeout(slot.timer)
      slot.channel.close()
    }
    panels.clear()
    tutor?.close()
    await api?.close()
    server.closeAllConnections()
  }
  return server
}
