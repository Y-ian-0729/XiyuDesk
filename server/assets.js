import { readFileSync } from 'node:fs'

const types = { css: 'text/css', js: 'text/javascript', html: 'text/html' }
const names = [
  'index.html',
  'app.js',
  'canvas.js',
  'canvas.css',
  'frame-geometry.js',
  'multi-geometry.js',
  'layers.js',
  'layers.css',
  'display-layout.js',
  'conditions.js',
  'scenes.js',
  'scenes.css',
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
) {
  if (desktopToken && !/^[0-9a-f]{64}$/.test(desktopToken)) throw new Error('Invalid desktop token')
  const media = !!(enableMedia && desktopToken)
  const weather = !!(enableWeather && desktopToken)
  const csp =
    nonce || syncEnabled || media || weather || community || links || tutorKey
      ? policy.replace("connect-src 'none'", "connect-src 'self'")
      : policy
  const entries = new Map()
  for (const name of names) {
    let buffer = readFileSync(new URL('../web/' + name, import.meta.url))
    if (name === 'index.html') {
      const tags =
        (displays && desktopToken ? '<meta name="xiyu-displays" content="1">' : '') +
        (studio && desktopToken ? '<meta name="xiyu-studio" content="1">' : '') +
        (links && desktopToken ? '<meta name="xiyu-links" content="1">' : '') +
        (tutorKey ? '<meta name="xiyu-tutor" content="' + tutorKey + '">' : '') +
        (personal && desktopToken ? '<meta name="xiyu-personal" content="1">' : '') +
        (market && desktopToken ? '<meta name="xiyu-market" content="1">' : '') +
        (community ? '<meta name="xiyu-community" content="' + community + '">' : '') +
        (weather ? '<meta name="xiyu-weather" content="1">' : '') +
        (media ? '<meta name="xiyu-media" content="1">' : '') +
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
      res.writeHead(200, {
        'Content-Type': type + '; charset=utf-8',
        'Content-Length': buffer.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': csp,
      })
      res.end(req.method === 'HEAD' ? undefined : buffer)
    })
  }
  return entries
}
