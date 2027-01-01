// Only these browser assets may come from a signed component. Common
// renderers, data schemas and native service contracts remain host-owned.
const project = ['live.css', 'live-dashboard.js', 'live-dashboard.css']
const apps = ['applications.js', 'desktop.css']
const selection = ['selection.js', 'personal.css']
const records = [...selection, 'personal.js', 'personal-store.js', 'links.js', 'links.css']
const studio = ['studio-host.js', 'studio.css', 'studio-state.js', 'studio-rules.js']
const themes = [
  'market.js',
  'market.css',
  'market-store.js',
  'theme-cards.js',
  'extension-view.js',
  'extensions.css',
]
const tutor = ['tutor.js', 'tutor.css', 'kmp.css']
export const componentFiles = Object.freeze({
  sessions: [...project, 'live.js', 'mirror.js', 'mirror.css', 'session-pack.js'],
  archive: [...project, 'library.js', 'archive.js'],
  calendar: ['calendar.js', 'planner.css'],
  tasks: ['planner.js', 'planner.css', 'task-import.js'],
  notes: ['desk-tools.js', 'planner.css'],
  countdown: ['countdown.js'],
  focus: ['focus.js', 'focus.css'],
  moyi: [...records, 'moyi.js', 'moyi.css'],
  kmp: [...records, 'kmp.js', 'kmp.css'],
  explain: [...selection, ...tutor, 'explain.js', 'ask-prompt.js'],
  translation: tutor,
  apps,
  dock: apps,
  organizer: ['organize.js', 'organize.css'],
  music: ['music.js', 'music.css', 'media.js'],
  weather: ['weather.js', 'weather.css'],
  resources: ['resources.js', 'resources.css'],
  wallpaper: ['ambient.js', 'ambient.css', 'media.js'],
  designer: [
    'layer-panel.js',
    'layers.css',
    'designer.css',
    'frame-inspector.js',
    'multi-geometry.js',
    'scenes.css',
  ],
  scenes: ['scene-panel.js', 'scenes.css'],
  studio: [...studio, 'studio.js', 'automation.js', 'automation-language.js'],
  software: [...studio, 'software.js', 'software.css', 'studio-apps.js'],
  market: themes,
  extensions: themes,
  crossScreen: [
    'components.js',
    'components.css',
    'transfer-component.js',
    'transfer-component.css',
    'scene-link.js',
    'shared-cards.js',
    'screen-bundle.js',
    'screen-bundle.css',
  ],
})
export const externalFiles = new Set(Object.values(componentFiles).flat())

// Resolve dynamic entry points at call time, including in an already loaded
// shell. Static dependencies inside a component travel with the same release.
export function versionedSource(source, id, query) {
  let code = source.toString('utf8')
  if (id)
    code = code.replace(/(\bfrom\s*['"]\.\/)([\w-]+\.js)(['"])/g, (raw, prefix, file, end) =>
      componentFiles[id].includes(file) ? prefix + file + query + end : raw,
    )
  let inject = false
  code = code.replace(/\bimport\(\s*['"]\.\/([\w-]+\.js)['"]\s*\)/g, (raw, file) => {
    if (!externalFiles.has(file)) return raw
    inject = true
    return '__xiyuFeature("' + file + '")'
  })
  if (inject) code = "import { importFeature as __xiyuFeature } from './modules.js'\n" + code
  return Buffer.from(code)
}
