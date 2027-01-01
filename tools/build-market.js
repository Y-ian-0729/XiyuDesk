import { generateKeyPairSync, createPublicKey, createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { componentFiles as files, externalFiles } from '../server/component-files.js'
import { names } from '../server/assets.js'
import { buildCatalog } from '../server/component-store.js'

const root = resolve(import.meta.dirname, '..')
const web = join(root, 'web')
const storage = join(root, 'artifacts', 'component-keys')
function signing(dev) {
  const supplied = !dev && process.env.XIYU_SIGNING_KEY
  const path = supplied || join(storage, dev ? 'development.pem' : 'release.pem')
  if (!supplied && !existsSync(path)) {
    mkdirSync(storage, { recursive: true, mode: 0o700 })
    const key = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' })
    writeFileSync(path, key, { mode: 0o600, flag: 'wx' })
    if (!dev)
      console.error(
        '已生成本地发布密钥，请单独备份 artifacts/component-keys/release.pem，切勿随市场分发。',
      )
  }
  const privateKey = readFileSync(path)
  const publicKey = createPublicKey(privateKey).export({ format: 'pem', type: 'spki' })
  return { privateKey, publicKey }
}
export async function buildRelease(dir, host) {
  const keys = signing(false)
  const version = JSON.parse(readFileSync(new URL('./component-versions.json', import.meta.url)))
  for (const file of externalFiles) if (!names.includes(file)) throw Error('Missing route ' + file)
  await buildCatalog({ dir, web, version, files, ...keys })
  if (host) {
    writeFileSync(join(host, 'component-key.pem'), keys.publicKey)
    writeFileSync(
      join(host, 'base-files.txt'),
      names.filter((name) => !externalFiles.has(name)).join('\n'),
    )
    const url = process.env.XIYU_RELEASE_MARKET || ''
    if (url && !/^https:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/[a-zA-Z0-9._~-]+)*\/?$/.test(url))
      throw Error('Expected HTTPS component base URL')
    writeFileSync(join(host, 'component-url.txt'), url)
  }
  console.log(Object.keys(files).length + ' components signed at ' + dir)
}
// Development builds use a separate key, source, version stream and installation directory.
export async function development() {
  const keys = signing(true)
  const state = join(root, 'artifacts', 'component-development')
  const digest = createHash('sha256').update(keys.publicKey).update(JSON.stringify(files))
  for (const file of externalFiles) digest.update(readFileSync(join(web, file)))
  const hash = digest.digest('hex')
  const pointer = join(state, 'current.json')
  let previous
  if (existsSync(pointer)) previous = JSON.parse(readFileSync(pointer))
  const n = (previous?.revision || 0) + (previous?.hash === hash ? 0 : 1)
  const source = join(state, 'catalog-' + n)
  if (!existsSync(join(source, 'catalog.json')))
    await buildCatalog({ dir: source, web, version: '0.0.' + n, files, ...keys })
  writeFileSync(pointer, JSON.stringify({ hash, revision: n }))
  return { root: join(state, 'installed'), source, publicKey: keys.publicKey, files }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , output, stage] = process.argv
  if (!output) throw Error('Specify an empty destination for the signed catalog.')
  await buildRelease(resolve(output), stage && resolve(stage))
}
