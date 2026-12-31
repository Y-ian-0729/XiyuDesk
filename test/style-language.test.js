import assert from 'node:assert/strict'
import test from 'node:test'
import { parseAutomation } from '../web/automation.js'

const items = [
  { id: 'app1', name: '日夜与星辰' },
  { id: 'ext2', name: '圆角时钟' },
]
const plan = (text) => parseAutomation(text, { items, today: '2028-03-11' })

test('appearance directives belong to a single widget and survive mixed plans', () => {
  assert.deepEqual(
    plan('把日历改为正方形，便签改成圆角，天气放到右上角并等比例放大到 120%。每天 16:09 打开日历'),
    {
      widgets: [
        { id: 'calendar', aspect: 10000 },
        { id: 'notes', shape: 'round' },
        { id: 'weather', position: 'tr', scale: 120 },
      ],
      rules: [{ trigger: 'daily', at: '16:09', action: 'open', value: 'calendar' }],
    },
  )
  assert.deepEqual(plan('日历放在右上角并放大到 150% 和便签放大到 125%').widgets, [
    { id: 'calendar', scale: 150, position: 'tr' },
    { id: 'notes', scale: 125 },
  ])
  assert.deepEqual(plan('日历并放大号便签').widgets, [
    { id: 'calendar' },
    { id: 'notes', size: 'large' },
  ])
  assert.deepEqual(plan('日夜与星辰改为胶囊形，圆角时钟改成直角，日历改为圆角正方形').widgets, [
    { id: 'app1', shape: 'pill' },
    { id: 'ext2', shape: 'square' },
    { id: 'calendar', shape: 'round', aspect: 10000 },
  ])
})

test('frame shape, fit, aspect and scale remain separate, including full-width punctuation', () => {
  const cases = [
    ['把倒数日改成圆形', { id: 'countdown', shape: 'circle' }],
    ['把天气的外框形状恢复为原生', { id: 'weather', shape: 'auto' }],
    ['将便签的形状改成直角', { id: 'notes', shape: 'square' }],
    ['天气恢复默认形状', { id: 'weather', shape: 'auto' }],
    ['待办改成宽屏 １６：９', { id: 'tasks', aspect: 17778 }],
    ['待办改成宽屏', { id: 'tasks', size: 'wide' }],
    ['锁定便签比例', { id: 'notes', aspect: 'lock' }],
    ['解锁便签组件的宽高比', { id: 'notes', aspect: 'free' }],
    ['日历切换为自适应布局', { id: 'calendar', fit: 'auto' }],
    ['把日历的内容适配切换为等比显示', { id: 'calendar', fit: 'contain' }],
    ['日历等比显示', { id: 'calendar', fit: 'contain' }],
    ['便签，内容重排并放到左上角', { id: 'notes', fit: 'flow', position: 'tl' }],
    ['日历，宽高比为 9 比 16，底部居中', { id: 'calendar', aspect: 5625, position: 'b' }],
    ['天气等比例缩小至 50％', { id: 'weather', scale: 50 }],
    ['天气缩小 20%', { id: 'weather', scale: 80 }],
    ['天气放大 20%', { id: 'weather', scale: 120 }],
    ['天气放大到 1.15 倍', { id: 'weather', scale: 115 }],
    ['天气放大到 200%', { id: 'weather', scale: 200 }],
    ['QQ音乐放到右侧，放大到 120%', { id: 'qq', scale: 120, position: 'r' }],
    [
      '圆角便签写上“倒数日改成圆形，宽高比 16:9”',
      { id: 'notes', shape: 'round', text: '倒数日改成圆形，宽高比 16:9' },
    ],
    ['便签写上天气放大到 120%', { id: 'notes', text: '天气放大到 120%' }],
  ]
  for (const [message, expected] of cases)
    assert.deepEqual(plan(message), { widgets: [expected], rules: [] }, message)
})

test('conflicting, unsupported or out-of-range adjustments reject the whole request', () => {
  for (const text of [
    '天气, 便签缩放到 200.5%',
    '天气缩小至 49%',
    '天气放大到 201%',
    '天气放大到 2.01 倍',
    '天气放大 1.5 倍',
    '天气放大到 70%',
    '天气缩小到 150%',
    '日历放大到 120%，缩小到 80%',
    '大号日历放大到 120%',
    '日历圆形改成直角',
    '日历比例 101:1',
    '日历1:101',
    '日历0:0',
    '日历1:0',
    '日历竖版16:9',
    '日历正方形，宽高比16:9',
    '日历解锁比例，锁定比例',
    '日历自适应布局，内容重排',
    '日历圆形宽屏16:9',
    '删除圆形日历',
    '日历改为圆形并执行 DSH 任务',
  ])
    assert.throws(() => plan(text), Error, text)
})
