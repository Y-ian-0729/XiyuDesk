import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { packageId } from './protocol.js'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const source = ['protocol', 'cards', 'link', 'client']
  .map((name) =>
    read(name + '.js')
      .replace(/^import\s+\{[^}]+\}\s+from\s+['"].+?['"];?\s*$/gm, '')
      .replace(/^export /gm, ''),
  )
  .join('\n')
const bundle = [
  'window.__ModuleLoader__.load({id:' + JSON.stringify(packageId) + ',factory:require=>{',
  '"use strict";',
  source,
  'return {inject,apply}},meta:()=>({stylesheets:{"xiyu-cards.css":{text:()=>' +
    JSON.stringify(read('panel.css')) +
    '}}})});',
].join('\n')
new Script(bundle)
mkdirSync(new URL('dist/', import.meta.url), { recursive: true })
writeFileSync(new URL('dist/client.js', import.meta.url), bundle)
