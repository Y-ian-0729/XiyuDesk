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
  for (const id of counts.keys())
    if (mounted.get(id)?.version !== next.get(id)?.version) counts.delete(id)
  for (const id of registered)
    if (mounted.has(id) && mounted.get(id)?.version !== next.get(id)?.version) registered.delete(id)
  mounted = next
  resources = paths
  connectScreens()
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

// Measurements are opt-in. We only time named synchronous entry points.
// Timer waits and promise lifetimes are not work. A child call contributes to
// its own component once, even if its caller belongs to another component.
const counts = new Map()
const registered = new Set()
// An unobserved component is different from a measured idle component.
// A module that did not register a callback must not be assigned a zero.
export function registerCalls(...ids) {
  for (const id of ids) {
    registered.add(id)
    if (measuring && !counts.has(id)) counts.set(id, { ms: 0, calls: 0 })
  }
}
let frame,
  leases = 0
export let measuring = false
export function measure(id, fn, args = []) {
  if (!measuring) return fn(...args)
  const parent = frame
  const start = performance.now()
  const current = (frame = { nested: 0 })
  try {
    return fn(...args)
  } finally {
    const elapsed = performance.now() - start
    frame = parent
    if (parent) parent.nested += elapsed
    if (measuring) {
      let counter = counts.get(id)
      if (!counter) counts.set(id, (counter = { ms: 0, calls: 0 }))
      counter.ms += Math.max(0, elapsed - current.nested)
      counter.calls++
    }
  }
}
export function sampleScripts() {
  if (!leases) for (const id of registered) counts.set(id, { ms: 0, calls: 0 })
  leases++
  measuring = true
  let closed = false
  return {
    read: () => Object.fromEntries(Array.from(counts, ([id, row]) => [id, { ...row }])),
    close() {
      if (closed) return
      closed = true
      if (!--leases) {
        counts.clear()
        measuring = false
      }
    },
  }
}
export function componentVersions() {
  return Object.fromEntries([...mounted].map(([id, { version }]) => [id, version]))
}

// The UI never exchanges process names, records, contents or traffic over
// this channel. Remote windows time calls only while a visible subscriber
// renews a short lease. An abrupt window exit cannot leave sampling enabled.
let service, channel, remote, expiry, listener
const requesters = new Map()
export const resourceSource = () => service
function stopRemote() {
  requesters.clear()
  clearTimeout(expiry)
  remote?.close()
  remote = null
}
function connectScreens() {
  if (!service || !mounted.has('resources')) {
    stopRemote()
    channel?.close()
    channel = null
    return
  }
  if (channel || typeof BroadcastChannel !== 'function') return
  try {
    channel = new BroadcastChannel('xiyu.monitor.scripts.1')
  } catch {
    return
  }
  const key = crypto.randomUUID()
  channel.onmessage = ({ data }) => {
    if (data?.type === 'reading') {
      listener?.(data)
      return
    }
    if (typeof data?.subscriber !== 'string' || data.subscriber.length > 48) return
    if (data.type === 'stop') {
      requesters.delete(data.subscriber)
      if (!requesters.size) stopRemote()
      return
    }
    if (data.type !== 'request' || document.hidden || !service.screen()?.multi) return
    const now = performance.now()
    for (const [key, at] of requesters) if (now - at > 6200) requesters.delete(key)
    if (requesters.size >= 16 && !requesters.has(data.subscriber)) return
    requesters.set(data.subscriber, now)
    remote ??= sampleScripts()
    clearTimeout(expiry)
    expiry = setTimeout(stopRemote, 6200)
    channel.postMessage({
      type: 'reading',
      key,
      name: service.screen().name,
      at: performance.now(),
      counts: remote.read(),
      versions: componentVersions(),
    })
  }
}
export function registerMetrics(status, screen, traffic) {
  service = {
    status,
    screen,
    traffic,
    measure,
    observe() {
      const local = sampleScripts()
      const subscriber = crypto.randomUUID()
      const peers = new Map()
      listener = (msg) => {
        if (typeof msg.key !== 'string' || (!peers.has(msg.key) && peers.size >= 16)) return
        peers.set(msg.key, { ...msg, seen: performance.now() })
      }
      const ping = () => {
        if (screen()?.multi) channel?.postMessage({ type: 'request', subscriber })
      }
      ping()
      return {
        read() {
          const at = performance.now()
          for (const [id, p] of peers) if (at - p.seen > 4400 || !screen()?.multi) peers.delete(id)
          ping()
          return [
            {
              key: 'local',
              name: screen()?.name || '本窗口',
              at,
              counts: local.read(),
              versions: componentVersions(),
            },
            ...peers.values(),
          ]
        },
        close() {
          channel?.postMessage({ type: 'stop', subscriber })
          local.close()
          peers.clear()
          listener = null
        },
      }
    },
  }
  connectScreens()
  window.addEventListener(
    'pagehide',
    () => {
      service = null
      connectScreens()
    },
    { once: true },
  )
}
