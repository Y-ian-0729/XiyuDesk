import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { examples, extensionLimit, validateExtension } from '../web/extensions.js'

const [world, timer, tasks] = examples

test('each installable extension example matches its documented, shareable JSON file', () => {
  assert.deepEqual(
    examples.map((e) => e.type),
    ['world-clock', 'timer', 'checklist'],
  )
  for (const example of examples) {
    const source = JSON.parse(
      readFileSync(
        new URL('../docs/examples/' + example.id + '.widget.json', import.meta.url),
        'utf8',
      ),
    )
    assert.deepEqual(validateExtension(source), source)
    assert.deepEqual(source, example)
    assert.ok(Buffer.byteLength(JSON.stringify(example)) <= extensionLimit)
    assert.notEqual(validateExtension(example).config, example.config)
  }
  const local = structuredClone(world)
  const parsed = validateExtension(local)
  local.config.zones[0].label = '改名'
  assert.deepEqual(parsed, world)
})

test('v1 rejects extra capabilities, unknown fields, invalid ids and non-data properties', () => {
  for (const value of [null, false, '', 42, [], {}, [timer], Object.create(timer)])
    assert.equal(validateExtension(value), null)
  for (const key of Object.keys(timer)) {
    const copy = { ...timer }
    delete copy[key]
    assert.equal(validateExtension(copy), null)
  }
  for (const extra of [
    { version: 2 },
    { version: '1' },
    { type: 'script' },
    { accent: '#123456' },
    { accent: 'constructor' },
    { url: 'https://local.test' },
    { src: 'file:///example.png' },
    { onClick: 'invoke' },
    { permissions: [] },
    { style: 'color: red' },
    { html: 'content' },
    { value: 'a' },
    { [Symbol('extra')]: 1 },
    ...[
      'ab',
      'abc_123',
      '123abc',
      'a'.repeat(33),
      '../',
      'a/b',
      'constructor',
      'prototype',
      'toString',
      '__proto__',
      {},
    ].map((id) => ({ id })),
  ])
    assert.equal(validateExtension({ ...timer, ...extra }), null)
  let read = false
  const getter = {
    ...timer,
    get description() {
      read = true
      return '示例'
    },
  }
  assert.equal(validateExtension(getter), null)
  assert.equal(read, false)
  const circular = { ...timer }
  circular.config = circular
  assert.equal(validateExtension(circular), null)
  const sparse = Array(2)
  sparse[0] = '一'
  assert.equal(validateExtension({ ...tasks, config: { items: sparse } }), null)
  const hidden = Object.defineProperty({ ...timer }, 'extra', { value: 'ignored' })
  assert.equal(validateExtension(hidden), null)
})
test('all public copy is short text with no markup, controls, path or link syntax', () => {
  for (const value of [
    true,
    1,
    {},
    '',
    ' ',
    ' 标题',
    '标题 ',
    '标题\n第二行',
    '<b>文字</b>',
    'x="abc"',
    'C:\\demo',
    'x/y',
    'https://demo.test',
    'javascript:run()',
    'x\u202ey',
    '\u200b',
  ]) {
    for (const key of ['name', 'description', 'author'])
      assert.equal(validateExtension({ ...timer, [key]: value }), null)
    assert.equal(validateExtension({ ...tasks, config: { items: [value] } }), null)
    assert.equal(
      validateExtension({ ...world, config: { zones: [{ label: value, timeZone: 'UTC' }] } }),
      null,
    )
  }
  for (const [key, n] of [
    ['name', 16],
    ['description', 48],
    ['author', 18],
  ]) {
    assert.ok(validateExtension({ ...timer, [key]: '中'.repeat(n) }))
    assert.equal(validateExtension({ ...timer, [key]: '中'.repeat(n + 1) }), null)
  }
})

test('timer and checklist configurations have strict bounds and never accept runtime state', () => {
  for (const config of [
    { minutes: 1, breakMinutes: 0 },
    { minutes: 180, breakMinutes: 60 },
  ])
    assert.deepEqual(validateExtension({ ...timer, config }).config, config)
  for (const extra of [
    { minutes: 0 },
    { minutes: -1 },
    { minutes: 181 },
    { minutes: '12' },
    { minutes: NaN },
    { minutes: 1.2 },
    { breakMinutes: 61 },
    { breakMinutes: -1 },
    { until: 0 },
    { running: true },
  ]) {
    assert.equal(validateExtension({ ...timer, config: { ...timer.config, ...extra } }), null)
  }
  for (const items of [
    [],
    new Array(13).fill('标题'),
    ['重复', '重复'],
    ['长'.repeat(41)],
    [{ name: '项目', done: true }],
  ]) {
    assert.equal(validateExtension({ ...tasks, config: { items } }), null)
  }
  const items = Array.from({ length: 12 }, (_, n) => '项'.repeat(39) + String.fromCharCode(65 + n))
  assert.ok(validateExtension({ ...tasks, config: { items } }))
  assert.equal(validateExtension({ ...tasks, config: { items, checked: [1] } }), null)
})

test('world clock accepts runtime IANA names and UTC, rejects arbitrary data inside rows', () => {
  const london = { label: '英国', timeZone: 'Europe/London' }
  const config = { zones: [{ label: '标准时', timeZone: 'UTC' }, london] }
  assert.deepEqual(validateExtension({ ...world, config }).config, config)
  for (const zones of [
    [],
    [london, london],
    [...world.config.zones, london],
    ['UTC'],
    [{ ...london, offset: 0 }],
    ...['', null, '../Europe/London', 'Unknown/Nowhere', '+01:00', 'file:///etc/config'].map(
      (timeZone) => [{ label: '测试', timeZone }],
    ),
  ]) {
    assert.equal(validateExtension({ ...world, config: { zones } }), null)
  }
})
