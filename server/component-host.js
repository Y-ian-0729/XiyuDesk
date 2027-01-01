import { homedir } from 'node:os'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve, isAbsolute } from 'node:path'
import { componentFiles as files } from './component-files.js'
import { createComponentStore } from './component-store.js'

const base = resolve(import.meta.dirname, '..')
const keyFile = join(base, 'server', 'component-key.pem')
export const released = existsSync(keyFile) || !existsSync(join(base, 'tools', 'build-market.js'))
function text(path) {
  try {
    return readFileSync(path, 'utf8').trim()
  } catch {
    return ''
  }
}
export function releaseStore(mode) {
  const data = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'XiyuDesk')
  const root = join(data, mode === 'desktop' ? 'components-v1' : mode + '-components-v1')
  const publicKey = text(keyFile)
  const pointer = text(join(data, 'component-folder.txt'))
  const paths = [
    join(base, 'XiyuDesk-Market'),
    resolve(base, '../XiyuDesk-Market'),
    join(data, 'XiyuDesk-Market'),
  ]
  if (isAbsolute(pointer) && !/^[\\/]{2}/.test(pointer)) paths.push(pointer)
  const mirror = paths.find((dir) => existsSync(join(dir, 'catalog.json')))
  const source =
    process.env.XIYU_COMPONENT_URL ||
    text(join(base, 'server', 'component-url.txt')) ||
    mirror ||
    paths[0]
  return { root, source, publicKey, files }
}
export function storeFor(config, deferScan = false) {
  // The native launcher has already verified installed entry points. A new
  // transport may only be used for history. Don't inflate 25 packages again
  // until an operation actually requires a fresh, fully validated store.
  if (deferScan) {
    let instance
    const open = () => (instance ??= storeFor(config))
    return {
      status: (...args) => open().status(...args),
      change: (...args) => open().change(...args),
      asset: (...args) => open().asset(...args),
      version: (...args) => open().version(...args),
      footprint: (...args) => open().footprint?.(...args),
    }
  }
  try {
    return createComponentStore(config)
  } catch {
    console.warn('组件市场配置或安装目录异常，已进入基础工作台。')
    return {
      status: () => ({ installed: {}, available: {}, error: 'storage' }),
      change: () => {
        throw Error()
      },
      asset: () => null,
      version: () => null,
    }
  }
}
