// The browser and desktop service enforce the same limits. The original path
// is never metadata. An id names one immutable entry, not a path on disk.
const MiB = 1024 * 1024
export const maxMusicBytes = 1024 * MiB
export const validKey = (s) => ['music', 'wall0', 'wall1', 'wall2'].includes(s)
export const validId = (s) =>
  typeof s === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s)

export function check(ok) {
  if (!ok) throw new Error('无效的本地媒体数据。')
}

export function metadata(key, value) {
  check(validKey(key) && Array.isArray(value?.files))
  const { files, position = 0, index = 0 } = value
  check(Number.isFinite(position) && position >= 0)
  check(
    Number.isSafeInteger(index) &&
      (files.length ? index >= 0 && index < files.length : index === 0 || index === -1),
  )
  const music = key === 'music'
  const ids = new Set()
  let total = 0
  if (files.length > (music ? 300 : 1))
    throw new Error(music ? '播放列表最多保存 300 首。' : '每个方案仅支持一张壁纸。')
  const entries = files.map(({ id, name, type, size }) => {
    check(validId(id) && !ids.has(id))
    ids.add(id)
    check(
      typeof name === 'string' &&
        name.length > 0 &&
        name.length <= 255 &&
        !/[\x00-\x1f\/\\:]/.test(name) &&
        Number.isSafeInteger(size) &&
        size > 0 &&
        typeof type === 'string' &&
        type.length <= 96,
    )
    if (music) {
      check(
        /^audio\/[a-z0-9.+_-]+$/i.test(type) ||
          (['', 'application/octet-stream', 'application/ogg', 'video/mp4', 'video/webm'].includes(
            type,
          ) &&
            /\.(mp3|wav|flac|aac|ogg|opus|m4a|weba)$/i.test(name)),
      )
      if (size > 128 * MiB) throw new Error('每首音频最多可保存 128 MiB。')
      if ((total += size) > maxMusicBytes) throw new Error('播放列表最多可保存 1 GiB 音频。')
    } else {
      check(['image/png', 'image/jpeg'].includes(type))
      if (size > 8 * MiB) throw new Error('背景图片最多可保存 8 MiB。')
    }
    return { id, name, type, size }
  })
  return { files: entries, index: files.length ? index : 0, position: files.length ? position : 0 }
}

// A playlist reorder, seek or song skip reuses every committed object. Only
// new ids need a binary payload. Removed ids are collected after the commit.
export function changes(before, after) {
  const old = new Map(before?.files.map((f) => [f.id, f]))
  const add = []
  for (const entry of after.files) {
    const prev = old.get(entry.id)
    if (prev) {
      check(prev.name === entry.name && prev.size === entry.size && prev.type === entry.type)
      old.delete(entry.id)
    } else add.push(entry)
  }
  return { add, remove: Array.from(old.values()) }
}
