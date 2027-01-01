import { readFileSync } from 'node:fs'
import { componentFiles, externalFiles, versionedSource } from './component-files.js'

const types = { css: 'text/css', js: 'text/javascript', html: 'text/html' }
export const names = [
  'component-client.js',
  'index.html',
  'app.js',
  'canvas.js',
  'canvas.css',
  'toolbar.css',
  'frame-geometry.js',
  'multi-geometry.js',
  'layers.js',
  'layers.css',
  'display-layout.js',
  'conditions.js',
  'scenes.js',
  'scene-panel.js',
  'scenes.css',
  'modules.js',
  'dates.js',
  'layer-panel.js',
  'designer.css',
  'packs.js',
  'pack-center.js',
  'pack-center.css',
  'applications.js',
  'session-pack.js',
  'selection.js',
  'components.js',
  'components.css',
  'transfer-component.js',
  'transfer-component.css',
  'shared-cards.js',
  'scene-link.js',
  'screen-bundle.js',
  'screen-bundle.css',
  'frame-inspector.js',
  'frame-inspector.css',
  'widget-flow.css',
  'widget-sizes.js',
  'extensions.js',
  'extensions.css',
  'extension-view.js',
  'market.js',
  'market.css',
  'themes.js',
  'market-store.js',
  'theme-cards.js',
  'widgets.js',
  'studio.js',
  'studio-host.js',
  'studio-rules.js',
  'software.css',
  'calendar.js',
  'countdown.js',
  'explain.js',
  'ask-prompt.js',
  'studio.css',
  'studio-state.js',
  'software.js',
  'studio-apps.js',
  'automation.js',
  'automation-language.js',
  'work-events.js',
  'desk-tools.js',
  'peek.js',
  'peek.css',
  'widgets.css',
  'widget-layout.js',
  'widget-store.js',
  'personal.js',
  'personal-store.js',
  'personal.css',
  'task-import.js',
  'moyi.js',
  'moyi-data.js',
  'moyi.css',
  'kmp.js',
  'kmp-data.js',
  'kmp.css',
  'tutor.js',
  'tutor-text.js',
  'tutor.css',
  'links.js',
  'links.css',
  'planner.js',
  'planner.css',
  'weather.js',
  'weather.css',
  'resources.js',
  'resources.css',
  'media.js',
  'media-schema.js',
  'overview.js',
  'project-view.js',
  'workspace.js',
  'focus.js',
  'focus.css',
  'personalize.js',
  'personalize.css',
  'commands.js',
  'commands.css',
  'orbit.css',
  'horizon.css',
  'project-polish.css',
  'ambient.js',
  'ambient.css',
  'desktop.js',
  'mirror.js',
  'mirror.css',
  'desktop.css',
  'organize.js',
  'organize.css',
  'live.js',
  'live.css',
  'live-dashboard.js',
  'live-dashboard.css',
  'library.js',
  'sessions.js',
  'archive.js',
  'examples.js',
  'style.css',
  'music.js',
  'music.css',
]
const policy =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src blob:; img-src data:; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; connect-src 'none'"

// Only these public assets can be served. Never resolve URLs against the filesystem.
export function routes(
  base,
  nonce,
  desktopToken,
  syncEnabled = false,
  enableMedia = false,
  enableWeather = false,
  market = false,
  community = false,
  personal = false,
  links = false,
  tutorKey = null,
  studio = false,
  displays = false,
  crossScreen = false,
  resumeLinks = links,
  packs = 'web',
  components = null,
) {
  if (desktopToken && !/^[0-9a-f]{64}$/.test(desktopToken)) throw new Error('Invalid desktop token')
  const media = !!(enableMedia && desktopToken)
  const weather = !!(enableWeather && desktopToken)
  const csp =
    components || nonce || syncEnabled || media || weather || community || links || tutorKey
      ? policy
          .replace("connect-src 'none'", "connect-src 'self'")
          .replace('media-src blob:', media ? "media-src blob: 'self'" : 'media-src blob:')
      : policy
  const entries = new Map()
  for (const name of names) {
    const source = new URL('../web/' + name, import.meta.url)
    let buffer
    if (name === 'index.html') {
      buffer = readFileSync(source)
      const tags =
        (components ? '<meta name="xiyu-components" content="' + components.key + '">' : '') +
        (packs === 'native' && desktopToken
          ? '<meta name="xiyu-packs" content="native">'
          : packs === 'web'
            ? '<meta name="xiyu-packs" content="web">'
            : '') +
        (crossScreen && desktopToken ? '<meta name="xiyu-cross-screen" content="1">' : '') +
        (resumeLinks && links && desktopToken
          ? '<meta name="xiyu-resume-links" content="1">'
          : '') +
        (displays && desktopToken ? '<meta name="xiyu-displays" content="1">' : '') +
        (studio && desktopToken ? '<meta name="xiyu-studio" content="1">' : '') +
        (links && desktopToken ? '<meta name="xiyu-links" content="1">' : '') +
        (tutorKey ? '<meta name="xiyu-tutor" content="' + tutorKey + '">' : '') +
        (personal && desktopToken ? '<meta name="xiyu-personal" content="1">' : '') +
        (market && desktopToken ? '<meta name="xiyu-market" content="1">' : '') +
        (community ? '<meta name="xiyu-community" content="' + community + '">' : '') +
        (weather ? '<meta name="xiyu-weather" content="1">' : '') +
        (media ? '<meta name="xiyu-media" content="1" data-audio="ranges">' : '') +
        (nonce ? '<meta name="xiyu-live" content="' + nonce + '">' : '') +
        (desktopToken ? '<meta name="xiyu-desktop" content="' + desktopToken + '">' : '')
      buffer = Buffer.from(buffer.toString().replace('<head>', '<head>' + tags))
    }
    const type = types[name.split('.').at(-1)]
    entries.set(base + (name === 'index.html' ? '' : name), (req, res) => {
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end()
        return
      }
      // An installed module is served only by its signed slot and version.
      // Never fall back to files in the development checkout after removal.
      let content
      try {
        if (components && externalFiles.has(name)) {
          const query = req.url.slice(req.url.indexOf('?'))
          const match = /^\?c=([a-zA-Z]+)&v=(\d+\.\d+\.\d+)&i=\d+$/.exec(query)
          if (
            !match ||
            !Object.hasOwn(componentFiles, match[1]) ||
            !componentFiles[match[1]].includes(name) ||
            components.store.version(match[1]) !== match[2]
          )
            throw Error()
          content = components.store.asset(match[1], name)
          if (!content) throw Error()
          if (type === 'text/javascript') content = versionedSource(content, match[1], query)
        } else {
          if (!buffer) {
            buffer = readFileSync(source)
            if (components && type === 'text/javascript') buffer = versionedSource(buffer)
          }
          content = buffer
        }
      } catch {
        res.writeHead(404, { 'Cache-Control': 'no-store' })
        res.end()
        return
      }
      res.writeHead(200, {
        'Content-Type': type + '; charset=utf-8',
        'Content-Length': content.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': csp,
      })
      res.end(req.method === 'HEAD' ? undefined : content)
    })
  }
  return entries
}
