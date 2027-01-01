import test from 'node:test'
import { makePrompt } from '../web/ask-prompt.js'
import assert from 'node:assert/strict'
import {
  dayKey,
  duplicate,
  limits,
  makeCard,
  maxFileBytes,
  parseCard,
  queue,
  rate,
  readDeck,
  relatedCards,
  toMarkdown,
} from '../web/kmp-data.js'

const sample = '# 为什么月亮会有圆缺？\n\n我们看到受光部分的比例在变化。\n\n---\n\n来源 · 天文课\n'
const card = parseCard(sample)

test('KMP DSH question, Markdown answer and optional source round-trip independently of review data', () => {
  assert.equal(card.question, '为什么月亮会有圆缺？')
  assert.equal(card.answer, '我们看到受光部分的比例在变化。')
  assert.equal(card.source, '天文课')
  const reviewed = rate(card, 7, '2027-02-20')
  assert.equal(toMarkdown(reviewed), sample)
  assert.ok(duplicate(reviewed, parseCard('\ufeff' + sample.replaceAll('\n', '\r\n'))))
  const noSource = parseCard('# 简答\n\n段落\n\n---\n\n下一段\n')
  assert.equal(noSource.source, '')
  assert.equal(noSource.answer, '段落\n\n---\n\n下一段')
  assert.equal(parseCard(toMarkdown(noSource)).answer, noSource.answer)
})

test('KMP vault import keeps the answer, source and due date but not hidden machine metadata', () => {
  const file = [
    '---',
    'title: "日食"',
    'session: private-id',
    'source: "课本"',
    'evidence_text: private-data',
    'due: 2028-02-29',
    '---',
    '',
    '# 日食',
    '',
    '> **一句话结论**：月亮挡住了阳光。',
    '',
    '## 要点',
    '- 日月位置',
    '',
    '![截图](_assets/local.png)',
    '',
    '---',
    '<details>',
    '<summary>机器信息（测试）</summary>',
    'sensitive',
    '</details>',
  ].join('\n')
  const result = parseCard(file)
  assert.equal(result.question, '日食')
  assert.equal(result.source, '课本')
  assert.equal(result.due, '2028-02-29')
  assert.match(result.answer, /一句话结论/)
  assert.match(result.answer, /## 要点/)
  assert.doesNotMatch(JSON.stringify(result), /private|sensitive|details/)
  const minimal = parseCard('---\ntitle: "概念"\ndue: 2026-02-29\n---\n补记')
  assert.equal(minimal.question, '概念')
  assert.equal(minimal.due, '')
})

test('invalid or oversized card input and corrupt persisted collections cannot replace the deck', () => {
  for (const bad of [
    '',
    null,
    {},
    '无标题\n\n正文',
    '# 只有标题',
    '# 标题\n\0',
    '---\ntitle: bad\n无结尾',
    '# 问题\n' + '字'.repeat(limits.answer + 1),
    '# 问题\n' + '字'.repeat(maxFileBytes + 1),
  ]) {
    assert.equal(parseCard(bad), null)
  }
  assert.equal(makeCard({ question: '   ', answer: 'a' }), null)
  assert.deepEqual(readDeck(null), [])
  assert.deepEqual(readDeck({ version: 1, cards: [card] }), [card])
  assert.equal(readDeck({ version: 2, cards: [] }), null)
  for (const bad of [
    null,
    'text',
    [],
    { ...card, due: '2027-02-30' },
    { ...card, last: {} },
    { ...card, interval: 100 },
  ])
    assert.equal(readDeck({ version: 1, cards: [bad] }), null)
})

test('review scheduling uses local day boundaries, overdue-first order, graded intervals and a ceiling', () => {
  assert.equal(dayKey(new Date(2027, 11, 31, 23, 59)), '2027-12-31')
  const leap = rate(card, 1, '2028-02-28')
  assert.equal(leap.due, '2028-02-29')
  const next = rate(leap, 3, '2028-02-29')
  assert.equal(next.due, '2028-03-03')
  assert.deepEqual(queue([next, card, leap], '2028-03-01'), [leap, card])
  assert.equal(rate(card, 7, '2027-12-31').due, '2028-01-07')
  assert.equal(rate(next, 7).interval, 9)
  assert.equal(rate({ ...card, interval: 89 }, 7).interval, 90)
  assert.equal(rate(next, 1).interval, 1)
  assert.equal(rate(next, 2), null)
})

test('prompts are explicit, keep the selected excerpt quoted, and never add hidden context', () => {
  for (const mode of ['出题', '举例', '讲解'])
    assert.match(makePrompt(mode, '甲\n乙'), /\n\n> 甲\n> 乙$/)
  assert.equal(makePrompt('讲解', ' '), '')
  assert.equal(makePrompt('toString', '甲'), '')
})

test('local lookup prioritizes exact questions, caps results and excludes source fields', () => {
  const other = makeCard({ question: '月球', answer: '月亮' })
  const candidates = [card, card, card, other]
  assert.deepEqual(relatedCards(candidates, '月球？'), [other])
  assert.equal(relatedCards(candidates, '月亮').length, 3)
  assert.deepEqual(relatedCards(candidates, '天文课'), [])
  assert.deepEqual(relatedCards(candidates, '!?'), [])
})

test('legacy KMP documents without front matter also drop trailing machine details', () => {
  const file =
    '# 例子\n\n保留正文\n\n---\n<details>\n<summary>机器信息（溯源）</summary>\n私密来源\n</details>'
  assert.equal(parseCard(file).answer, '保留正文')
})
