import test from 'node:test'
import assert from 'node:assert/strict'
import { examples } from '../web/extensions.js'
import { presets, shareCode } from '../web/workspace.js'
import {
  codePrefix,
  decodePackage,
  featured,
  installSlot,
  limit,
  makeTheme,
  refs,
  resolveTheme,
  slots,
  validateTheme,
  validWall,
} from '../web/themes.js'

const [clock, timer, list] = examples
const a = [0, 0, 3000, 3000],
  b = [3300, 0, 2900, 3000],
  c = [0, 3500, 3000, 3000]
const profile = (frames) => ({ ...presets[0], frames })
const read = (value) => decodePackage(JSON.stringify(value))

test('featured desks cover all views and round-trip through files and text codes', () => {
  assert.ok(featured.length >= 6)
  assert.equal(new Set(featured.map((d) => d.name)).size, featured.length)
  const dependencies = new Set()
  for (const theme of featured) {
    assert.deepEqual(Object.keys(theme.profile.frames).sort(), [
      'detail',
      'flow',
      'home',
      'live',
      'welcome',
    ])
    assert.equal(theme.wallpaper, null)
    assert.deepEqual(validateTheme(theme), theme)
    assert.deepEqual(read(theme), theme)
    assert.deepEqual(decodePackage('  ' + codePrefix + JSON.stringify(theme) + '\n'), theme)
    assert.deepEqual(refs(theme.profile).sort(), Object.keys(theme.extensions).sort())
    for (const manifest of Object.values(theme.extensions)) dependencies.add(manifest.id)
    const first = resolveTheme(theme, {})
    assert.deepEqual(resolveTheme(theme, first.registry), first)
    for (const boxes of Object.values(theme.profile.frames)) {
      const visible = Object.values(boxes).filter(Boolean)
      assert.ok(visible.length)
      for (const [i, [x, y, w, h]] of visible.entries()) {
        for (const [u, v, s, t] of visible.slice(0, i))
          assert.ok(x + w <= u || u + s <= x || y + h <= v || v + t <= y, theme.name)
      }
    }
  }
  for (const widget of examples) assert.ok(dependencies.has(widget.id))
})
test('only referenced extension definitions travel, with one definition per distinct id', () => {
  const layout = profile({
    home: { ext0: a, ext1: b, ext2: 0, notes: c, dial: 0 },
    detail: { ext1: a },
  })
  const theme = makeTheme(layout, { ext0: clock, ext1: timer, ext2: list })
  assert.deepEqual(refs(layout), ['ext0', 'ext1'])
  assert.deepEqual(theme.extensions, { ext0: clock, ext1: timer })
  assert.ok(!Object.hasOwn(theme.profile.frames.home, 'ext2'))
  assert.equal(theme.profile.frames.home.dial, 0)
  assert.equal(layout.frames.home.ext2, 0)
  assert.equal(makeTheme(layout, { ext0: clock }), null)
  assert.equal(makeTheme({}, {}), null)
  assert.equal(makeTheme(profile({ home: null }), {}), null)
  for (const extensions of [
    {},
    null,
    [],
    { ext0: clock },
    { ext0: clock, ext2: timer },
    { ...theme.extensions, ext4: list },
    { ext0: clock, ext1: clock },
    { ext0: clock, ext1: { ...timer, id: clock.id } },
    { ext0: clock, ext1: { ...timer, config: { ...timer.config, running: true } } },
    { ext0: clock, ext1: { ...timer, src: 'file:///example.json' } },
  ])
    assert.equal(read({ ...theme, extensions }), null)
})
test('resolving a desk swaps occupied slots in both directions and allocates free slots atomically', () => {
  const other = { ...list, id: 'team-check' }
  const registry = { ext0: timer, ext1: clock, ext2: other }
  const theme = makeTheme(
    profile({
      home: { ext0: a, ext1: b, ext2: c },
      flow: { ext1: c, ext2: b },
      detail: { ext0: b, composer: a },
    }),
    { ext0: clock, ext1: timer, ext2: list },
  )
  const authored = structuredClone(theme),
    installed = structuredClone(registry)
  const result = resolveTheme(theme, registry)
  assert.deepEqual(result.registry, { ...registry, ext3: list })
  assert.deepEqual(result.profile.frames, {
    home: { ext1: a, ext0: b, ext3: c },
    flow: { ext0: c, ext3: b },
    detail: { ext1: b, composer: a },
  })
  assert.deepEqual(resolveTheme(theme, result.registry), result)
  result.profile.frames.home.ext1[0] = 123
  assert.deepEqual(theme, authored)
  assert.deepEqual(registry, installed)
})
test('conflicting extensions and capacity limits leave both inputs untouched', () => {
  const theme = makeTheme(profile({ home: { ext0: a, ext1: b } }), { ext0: clock, ext1: timer })
  const snapshot = structuredClone(theme)
  const occupied = Object.fromEntries(slots.map((key, i) => [key, { ...list, id: 'test-' + i }]))
  assert.throws(() => installSlot(occupied, clock), /6/)
  assert.equal(installSlot({ ...occupied, ext5: timer }, timer), 'ext5')
  const almostFull = { ...occupied }
  delete almostFull.ext1
  for (const registry of [almostFull, { ext2: { ...timer, name: '重复的标识' } }]) {
    const before = structuredClone(registry)
    assert.throws(() => resolveTheme(theme, registry))
    assert.deepEqual(registry, before)
    assert.deepEqual(theme, snapshot)
  }
  assert.throws(() => resolveTheme({ ...theme, extensions: {} }, {}))
})
test('published definitions cannot contain private workspace state or active content', () => {
  const appearance = profile({ home: { tasks: a, notes: b, weather: c }, detail: { ext0: b } })
  const secret = '个人数据不分享'
  const theme = makeTheme(
    appearance,
    { ext0: timer, ext1: { ...list, name: secret } },
    {
      name: '我的方案',
      author: '作者',
      description: '使用提示',
      wallpaper: secret,
      notes: secret,
      session: secret,
    },
  )
  assert.equal(theme.wallpaper, null)
  assert.doesNotMatch(JSON.stringify(theme), /个人数据不分享/)
  for (const key of [
    'key',
    'token',
    'snippets',
    'bookmarks',
    'clock',
    'sessions',
    'draft',
    'playlist',
    'notes',
    'tasks',
    'weather',
    'permission',
    'path',
    'script',
    'onload',
    '__proto__',
    'constructor',
  ]) {
    assert.equal(read({ ...theme, [key]: secret }), null)
    assert.equal(read({ ...theme, profile: { ...appearance, [key]: secret } }), null)
  }
  for (const change of [
    { format: 'xiyu-theme-v2' },
    { version: 2 },
    { author: ' ' },
    { name: '' },
    { name: '长'.repeat(31) },
    { author: '长'.repeat(23) },
    { description: '长'.repeat(101) },
    { name: '<img src=x>' },
    { author: 'mix\u202Etext' },
    { description: '第一行\n第二行' },
    { wallpaper: 'file:///private.jpg' },
    { profile: { ...appearance, palette: 'url(...)' } },
    { profile: profile({ home: { ext6: a } }) },
    { profile: profile({ home: { ext0: [9999, 0, 500, 1000] } }) },
    { profile: profile({ home: { notes: { text: secret } } }) },
  ])
    assert.equal(read({ ...theme, ...change }), null)
  for (const key of Object.keys(theme)) {
    const copy = { ...theme }
    delete copy[key]
    assert.equal(read(copy), null)
  }
})
test('old appearance codes restore ordinary frames without resolving untrusted slot numbers', () => {
  const { frames, ...beforeLayouts } = presets[1]
  const restored = decodePackage('XIYU-1 ' + JSON.stringify(beforeLayouts))
  assert.deepEqual(restored.profile, presets[1])
  assert.deepEqual(restored.extensions, {})
  const newer = profile({ home: { dial: 0, notes: a, ext1: b }, flow: { composer: c } })
  for (const text of [shareCode(newer), 'XIYU-1 ' + JSON.stringify(newer)]) {
    const theme = decodePackage(text)
    assert.deepEqual(theme.profile.frames, { home: { dial: 0, notes: a }, flow: { composer: c } })
    assert.deepEqual(theme.extensions, {})
    assert.deepEqual(resolveTheme(theme, { ext1: clock }).registry, { ext1: clock })
  }
  assert.deepEqual(newer.frames.home.ext1, b)
  assert.equal(
    decodePackage('XIYU-1 ' + JSON.stringify({ ...beforeLayouts, session: 'private' })),
    null,
  )
})
test('import enforces package and widget byte budgets, including multibyte text', () => {
  assert.equal(limit, 2 * 1024 * 1024)
  const json = JSON.stringify(featured[0]),
    bytes = Buffer.byteLength(json)
  assert.deepEqual(decodePackage(json.padEnd(json.length + limit - bytes)), featured[0])
  assert.equal(decodePackage(json.padEnd(json.length + limit - bytes + 1)), null)
  const component = JSON.stringify(clock)
  assert.deepEqual(decodePackage(component), clock)
  assert.equal(decodePackage('{' + ' '.repeat(4096) + component.slice(1)), null)
  for (const input of [
    null,
    {},
    undefined,
    [],
    true,
    '',
    '{}',
    '[]',
    'null',
    '[',
    'XIYU-DESK-2 ' + json,
    codePrefix + '{}',
  ])
    assert.equal(decodePackage(input), null)
})

// A constant grey baseline JPEG. Every 8 x 8 block uses a zero DC difference
// and an end-of-block symbol, one bit each. No external image files are needed.
function jpeg(w, h) {
  const bits = 6 * Math.ceil(w / 8) * Math.ceil(h / 8)
  const scan = Buffer.alloc(Math.ceil(bits / 8))
  if (bits % 8) scan[scan.length - 1] = (1 << (8 - (bits % 8))) - 1
  const table = (kind) => [kind, 1, ...Array(16).fill(0)]
  const segment = (mark, data) => Buffer.from([0xff, mark, 0, data.length + 2, ...data])
  const frame = [8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 17, 0, 2, 17, 0, 3, 17, 0]
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xdb, [0, ...Array(64).fill(1)]),
    segment(0xc0, frame),
    segment(0xc4, [...table(0), ...table(16)]),
    segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]),
    scan,
    Buffer.from([0xff, 0xd9]),
  ])
}
const uri = (raw) => 'data:image/jpeg;base64,' + raw.toString('base64')
test('embedded JPEGs are optional, size limited and restricted to bounded static dimensions', () => {
  const source = jpeg(16, 16)
  for (const wall of [null, uri(source), uri(jpeg(2560, 1600)), uri(jpeg(1600, 2560))]) {
    assert.equal(validWall(wall), true)
    assert.equal(read({ ...featured[0], wallpaper: wall }).wallpaper, wall)
  }
  for (const wall of [
    undefined,
    '',
    'https://example.test/x.jpg',
    'data:image/svg+xml,<svg/>',
    uri(source).replace('jpeg', 'png'),
    'data:image/jpeg;base64,%',
    'data:image/jpeg;base64,' + 'A'.repeat(1600000),
    uri(Buffer.from('not a JPEG')),
    uri(source.subarray(0, -1)),
    uri(source.subarray(1)),
    uri(Buffer.from('ffd8ffc00008080001000101ffd9', 'hex')),
    uri(
      Buffer.concat([
        source.subarray(0, source.indexOf(Buffer.from([0xff, 0xda]))),
        Buffer.from([0xff, 0xd9]),
      ]),
    ),
    uri(Buffer.from('ffd8ffdb0000ffffffffffffffffffffd9', 'hex')),
    uri(Buffer.from('ffd8ffdbffffffffffffffffffffffffd9', 'hex')),
    uri(jpeg(0, 10)),
    uri(jpeg(10, 0)),
    uri(jpeg(2561, 1)),
    uri(jpeg(1, 2561)),
    uri(jpeg(2560, 1601)),
  ]) {
    assert.equal(validWall(wall), false)
    assert.equal(read({ ...featured[0], wallpaper: wall }), null)
  }
})
