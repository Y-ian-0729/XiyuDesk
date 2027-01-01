import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { featured, validateTheme } from '../../web/themes.js'
import { examples } from '../../web/extensions.js'

const source = await readFile(
  new URL('../../windows/NativeThemes.Featured.cs', import.meta.url),
  'utf8',
)
const native = [...source.matchAll(/"""\s*([\s\S]*?)\s*"""u8;/g)].map((m) => JSON.parse(m[1]))
assert.deepEqual(native, [featured, examples])
for (const path of process.argv.slice(2))
  assert.ok(validateTheme(JSON.parse(await readFile(path, 'utf8'))))
console.log('Native theme registry matches the web catalogue')
