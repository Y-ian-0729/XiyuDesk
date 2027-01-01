import { test } from 'node:test'
import assert from 'node:assert/strict'
import { presentation } from '../web/frame-geometry.js'
import { presets, layoutFields, readCode, shareCode } from '../web/workspace.js'
import { makeTheme, decodePackage } from '../web/themes.js'

const item = { mw: 320, mh: 240, cap: 1.35, extra: true }
const epsilon = 1e-7
const near = (a, b) => assert.ok(Math.abs(a - b) < epsilon, a + ' / ' + b)

test('rotating live controls and backing together keeps their centre and stays inside the slot', () => {
  for (const [w, h] of [
    [400, 250],
    [129, 640],
    [955, 74],
    [72, 55],
    [320, 320],
  ]) {
    const box = [25, 40, w, h]
    for (let rotate = -180; rotate <= 180; rotate++) {
      const theta = (rotate * Math.PI) / 180
      const c = Math.abs(Math.cos(theta)),
        s = Math.abs(Math.sin(theta))
      for (const fit of ['auto', 'flow', 'contain']) {
        for (const shape of w === h ? ['circle', 'round'] : ['square', 'pill']) {
          const m = presentation(item, box, { rotate, fit, shape, stroke: 12, zoom: 136 })
          const [fx, fy, fw, fh] = m.faceBox
          const [x, y, width, height] = m.rect
          near(fx + fw / 2, 25 + w / 2)
          near(fy + fh / 2, 40 + h / 2)
          near(x + (width * m.z) / 2, 25 + w / 2)
          near(y + (height * m.z) / 2, 40 + h / 2)
          assert.ok(m.z > 0 && m.stroke > 0 && m.stroke <= 12)
          assert.ok(width * m.z <= fw - 2 * m.stroke + epsilon)
          assert.ok(height * m.z <= fh - 2 * m.stroke + epsilon)
          if (shape === 'circle') assert.deepEqual(m.faceBox, box)
          else {
            assert.ok(fw * c + fh * s <= w + epsilon)
            assert.ok(fh * c + fw * s <= h + epsilon)
          }
          assert.ok((width * c + height * s) * m.z <= w + epsilon)
          assert.ok((height * c + width * s) * m.z <= h + epsilon)
          if (rotate % 90 === 0) near(fw * fh, w * h)
        }
      }
    }
  }
})

test('material defaults differ from explicitly suppressing the rim and shadow', () => {
  const slot = [10, 20, 360, 240]
  const base = presentation(item, slot, { rotate: 25 })
  assert.equal(base.surface, false)
  assert.equal(base.stroke, null)
  assert.equal(base.shadow, null)
  const off = presentation(item, slot, { rotate: 25, stroke: 0, shadow: 0 })
  assert.equal(off.surface, true)
  assert.equal(off.stroke, 0)
  assert.equal(off.shadow, 0)
  assert.deepEqual(base.rect, off.rect)
  const colored = presentation(item, slot, {
    rotate: 25,
    shadow: 47,
    shadowColor: '#447755',
    blur: 18,
    offsetX: 8,
    offsetY: -7,
  })
  assert.equal(colored.surface, true)
  assert.equal(colored.offsetY, -7)
  assert.equal(colored.shadowColor, '#447755')
  assert.deepEqual(base.rect, colored.rect)
})

test('framed and angled cards survive local and shared layout boundaries without accepting invalid colour strings or sizes', () => {
  const sample = (style) => ({
    frames: { home: { notes: [1400, 3500, 4600, 3100] } },
    forms: { home: { notes: style } },
  })
  const valid = {
    rotate: -180,
    stroke: 12,
    strokeColor: '#FFcA19',
    shadow: 100,
    shadowColor: '#11ee99',
    offsetX: -64,
    offsetY: 64,
    blur: 96,
  }
  const layout = sample(valid)
  const profile = { ...presets[0], ...layout }
  assert.deepEqual(layoutFields(layout), layout)
  assert.deepEqual(readCode(shareCode(profile)).forms, layout.forms)
  const theme = makeTheme(profile, {})
  assert.deepEqual(decodePackage(JSON.stringify(theme)).profile.forms, layout.forms)
  for (const [key, invalid] of Object.entries({
    rotate: [-181, 181, 13.5, '5'],
    stroke: [-1, 13, 1.5, ''],
    strokeColor: ['#f80', '#ffe654bb', null],
    shadowColor: [
      'hsl(0,10%,20%)',
      'url(file:///test)',
      '#1955eb;display:none',
      '" style="display:none',
    ],
    shadow: [101, -1],
    offsetX: [-65, 65],
    offsetY: [-65, 65],
    blur: [-1, 97, null],
  })) {
    for (const value of invalid) {
      const malformed = sample({ ...valid, [key]: value })
      assert.equal(layoutFields(malformed), null, key)
      assert.equal(
        decodePackage(JSON.stringify({ ...theme, profile: { ...profile, ...malformed } })),
        null,
        key,
      )
    }
  }
})
