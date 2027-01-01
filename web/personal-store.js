// Data stays out of profiles, share codes and the community, even when the widgets are hidden.
export const personalLimit = 2 * 1024 * 1024
const fits = (s) =>
  typeof s === 'string' &&
  s.length <= personalLimit &&
  new TextEncoder().encode(s).length <= personalLimit
const valid = (value) => value?.version === 1 && !Array.isArray(value)

export async function openPersonalStore(storage, kind, notify) {
  if (!['moyi', 'kmp'].includes(kind)) throw new TypeError('Unknown library')
  let previous,
    revision = 0,
    value = null,
    locked = false,
    saving = false,
    drain
  const name = kind === 'moyi' ? '墨忆日记' : '知识卡盒'
  try {
    previous = await storage.read(kind)
    if (previous !== null) {
      if (!fits(previous)) throw new Error()
      const saved = JSON.parse(previous)
      if (!valid(saved)) throw new Error()
      value = saved
    }
  } catch {
    locked = true
    notify(name + '读取失败，将保留原文件并暂停写入。')
  }
  return {
    get: () => structuredClone(value),
    revision: () => revision,
    ready: () => !locked && !saving,
    async settled() {
      await drain
      return !saving
    },
    valid: async () => !locked && !saving && (await storage.read(kind)) === previous,
    async save(next) {
      if (locked) {
        notify(name + '暂不可写，请检查原文件。')
        return false
      }
      if (saving || !valid(next)) return false
      saving = true
      let release
      drain = new Promise((resolve) => {
        release = resolve
      })
      try {
        const text = JSON.stringify(next)
        if (!fits(text)) {
          notify(name + '超过 2 MiB，请先导出并精简内容。')
          return false
        }
        // Do not replace revisions from another window, or an externally restored file.
        if ((await storage.read(kind)) !== previous) {
          notify(name + '已在其他窗口更改，复制当前内容后请重新打开工作台。')
          return false
        }
        if ((await storage.write(kind, text)) !== true) throw new Error()
        previous = text
        value = JSON.parse(text)
        revision++
        return true
      } catch {
        notify(name + '未保存，请检查本机权限和剩余空间。')
        return false
      } finally {
        saving = false
        release()
      }
    },
  }
}
export async function exportPersonal(storage, kind, text, notify) {
  if (!['moyi', 'markdown'].includes(kind) || !fits(text) || text.includes('\0') || !text.trim()) {
    notify('请导出 2 MiB 以内的非空文件。')
    return false
  }
  try {
    return (await storage.download(kind, text)) === true
  } catch {
    notify('导出失败，请检查桌面版本和保存位置。')
    return false
  }
}
