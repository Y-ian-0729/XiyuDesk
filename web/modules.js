// Module IDs and assets are selected only by the bundled application.
// A theme may contain data, but never scripts, asset paths or an activation list.
const sheets = new Map()
export function sheet(name) {
  if (sheets.has(name)) return sheets.get(name)
  const offline = document.querySelector('style[data-sheet="' + name + '"]')
  if (offline) {
    offline.media = 'all'
    return Promise.resolve()
  }
  const loaded = new Promise((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = './' + name + '.css'
    link.onload = resolve
    link.onerror = () => {
      link.remove()
      sheets.delete(name)
      reject(Error('无法加载样式 ' + name))
    }
    const anchor = document.querySelector('meta[data-sheet="' + name + '"]')
    if (anchor) anchor.before(link)
    else document.head.append(link)
  })
  sheets.set(name, loaded)
  return loaded
}
export function optional(loader, ...styles) {
  let promise
  return () =>
    (promise ??= Promise.all([loader(), ...styles.map(sheet)])
      .then(([api]) => api)
      .catch((error) => {
        promise = null
        throw error
      }))
}
