// Only the host's verified asset list selects external modules. Local data,
// layouts and theme files never supply import URLs.
const sheets = new Map()
let generation = 0,
  mounted = new Map(),
  resources = new Map()
export function activateModules(installed) {
  const next = new Map(),
    paths = new Map()
  generation++
  for (const [id, item] of Object.entries(installed)) {
    const old = mounted.get(id)
    const query =
      old?.version === item.version
        ? old.query
        : '?c=' + id + '&v=' + item.version + '&i=' + generation
    next.set(id, { version: item.version, query })
    for (const name of item.files) {
      const prior = paths.get(name)
      if (!prior || item.version.localeCompare(prior.version, 'en', { numeric: true }) > 0)
        paths.set(name, { version: item.version, query })
    }
  }
  mounted = next
  resources = paths
  for (const [name, state] of sheets) {
    const url = asset(name + '.css')
    if (state.url === url) continue
    sheets.delete(name)
    state.link.remove()
    state.cancel()
    if (resources.has(name + '.css')) void sheet(name).catch(() => {})
  }
}
const asset = (name) => './' + name + (resources.get(name)?.query || '')
export const importFeature = (name) => import(asset(name))
export function sheet(name) {
  if (sheets.has(name)) return sheets.get(name).promise
  const offline = document.querySelector('style[data-sheet="' + name + '"]')
  if (offline) {
    offline.media = 'all'
    return Promise.resolve()
  }
  const url = asset(name + '.css')
  const link = document.createElement('link')
  let cancel
  const promise = new Promise((resolve, reject) => {
    cancel = resolve
    link.rel = 'stylesheet'
    link.href = url
    link.onload = resolve
    link.onerror = () => {
      link.remove()
      if (sheets.get(name)?.link === link) sheets.delete(name)
      reject(Error('无法加载样式 ' + name))
    }
    const anchor = document.querySelector('meta[data-sheet="' + name + '"]')
    if (anchor) anchor.before(link)
    else document.head.append(link)
  })
  sheets.set(name, { promise, url, link, cancel })
  return promise
}
export function optional(loader, ...styles) {
  let promise, epoch
  return () => {
    if (epoch !== generation) {
      promise = null
      epoch = generation
    }
    if (!promise) {
      const pending = Promise.all([loader(), ...styles.map(sheet)])
        .then(([api]) => api)
        .catch((error) => {
          if (promise === pending) promise = null
          throw error
        })
      promise = pending
    }
    return promise
  }
}
