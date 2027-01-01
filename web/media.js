import { canSync, sessionKey } from './desktop.js'
import { changes, check, metadata, validId, validKey } from './media-schema.js'

// A desktop instance has a different loopback origin after every restart.
// Only its trusted WebView can obtain the credential for the local service.
// Preview pages use their own browser database, including when offline.
const desktop = canSync && !!document.querySelector('meta[name="xiyu-media"]')
const ranges = desktop && !!document.querySelector('meta[name="xiyu-media"][data-audio="ranges"]')
const pending = new Map()
const known = new Map()
let channel

function serial(key, task) {
  if (!validKey(key)) return Promise.reject(new Error('未知的媒体列表。'))
  const operation = (pending.get(key) || Promise.resolve()).catch(() => {}).then(task)
  pending.set(key, operation)
  const clear = () => {
    if (pending.get(key) === operation) pending.delete(key)
  }
  operation.then(clear, clear)
  return operation
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    // Chromium file pages can share an origin. Keep separate copies of the
    // standalone workbench from changing each other's playlist or pictures.
    const suffix = location.protocol === 'file:' ? ':' + location.pathname : ''
    const request = indexedDB.open('xiyu.media.v1' + suffix, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('media')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// IndexedDB rolls back metadata and all blob edits together, including on
// quota errors. Keep the transaction active by issuing requests in callbacks.
async function local(key, next, files, id) {
  const db = await openDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('media', next ? 'readwrite' : 'readonly')
      const store = tx.objectStore('media')
      const path = (entry) => key + '/' + entry.id
      let result, failure
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(failure || tx.error || new Error('无法读写本地媒体。'))
      const safe = (fn) => (event) => {
        try {
          fn(event.target.result)
        } catch (e) {
          failure = e
          tx.abort()
        }
      }
      store.get(key).onsuccess = safe((raw) => {
        const previous = raw ? metadata(key, raw) : null
        if (next) {
          const { add, remove } = changes(previous, next)
          for (const entry of add) {
            const file = files.get(entry.id)
            check(file instanceof Blob && file.size === entry.size)
            // Store a blob without the original file's name or other attributes.
            store.put(file.slice(0, file.size, entry.type), path(entry))
          }
          for (const entry of remove) store.delete(path(entry))
          if (next.files.length) store.put(next, key)
          else store.delete(key)
        } else if (id) {
          const entry = previous?.files.find((f) => f.id === id)
          check(entry)
          store.get(path(entry)).onsuccess = safe((blob) => {
            check(blob instanceof Blob && blob.size === entry.size)
            result = new File([blob], entry.name, { type: entry.type })
          })
        } else result = previous
      })
    })
  } finally {
    db.close()
  }
}

async function send(command, parts = []) {
  channel ??= sessionKey().catch((err) => {
    channel = null
    throw err
  })
  const token = await channel
  check(typeof token === 'string' && /^[a-f0-9]{64}$/.test(token))
  const prefix = new TextEncoder().encode(JSON.stringify(command))
  const response = await fetch('/api/media', {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    mode: 'same-origin',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Xiyu-Media': token,
      'X-Xiyu-Metadata': String(prefix.byteLength),
    },
    body: new Blob([prefix, ...parts]),
  })
  if (!response.ok) throw new Error('读写本机媒体失败，请检查磁盘空间和应用目录权限。')
  return response
}

async function readList(key) {
  const raw = await (await send({ op: 'read', key })).json()
  const list = raw ? metadata(key, raw) : null
  known.set(key, list)
  return list
}

async function native(key, next, files, id) {
  try {
    if (!next && !id) return structuredClone(await readList(key))
    const before = known.has(key) ? known.get(key) : await readList(key)
    if (id) {
      const entry = before?.files.find((f) => f.id === id)
      check(entry)
      const blob = await (await send({ op: 'file', key, id })).blob()
      check(blob.size === entry.size)
      return new File([blob], entry.name, { type: entry.type })
    }
    const { add } = changes(before, next)
    const parts = add.map((entry) => {
      const file = files.get(entry.id)
      check(file instanceof Blob && file.size === entry.size)
      return file
    })
    await send({ op: 'write', key, next, added: add.map((f) => f.id) }, parts)
    known.set(key, next.files.length ? next : null)
  } catch (e) {
    // An interrupted response may already have committed. Re-read before retry.
    known.delete(key)
    throw e
  }
}

const access = desktop ? native : local
export const mediaStore = {
  read: (key) => serial(key, () => access(key)),
  file: (key, id) =>
    serial(key, () => {
      check(validId(id))
      return access(key, null, null, id)
    }),
  // Saved desktop tracks stream through the native loopback service. Local
  // previews, signed updates on older hosts, and newly added Files continue
  // using file-backed object URLs and never grant access to an external path.
  async playback(track) {
    if (!track.file && ranges) {
      const { grant } = await serial('music', async () => {
        check(validId(track.id))
        return (await send({ op: 'audio', key: 'music', id: track.id })).json()
      })
      check(validId(grant))
      return {
        url: location.origin + '/api/media/audio/' + grant,
        release: () => void send({ op: 'release', key: 'music', grant }).catch(() => {}),
      }
    }
    const file = track.file ?? (await this.file('music', track.id))
    const url = URL.createObjectURL(file)
    return { url, release: () => URL.revokeObjectURL(url) }
  },
  async write(key, value) {
    // Freeze the order, file handles and selection at the time of the request.
    const next = metadata(key, value)
    const files = new Map(value.files.map(({ id, file }) => [id, file]))
    return serial(key, () => access(key, next, files))
  },
}
