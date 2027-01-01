const { chromium } = require('playwright')
const { once } = require('node:events')
const { mkdir } = require('node:fs/promises')
const assert = require('node:assert/strict')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const base = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1540, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(5800)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (req) => {
      if (req.method() !== 'GET' || !req.url().startsWith(base)) errors.push(req.url())
    })
    const $ = (s) => page.locator(s).first()
    const click = (s) => $(s).click()
    const my = (key) => click('.my-modal [data-my=' + key + ']')
    const km = (key) => click('.km-dialog [data-' + key + ']')
    const key = (k) => page.keyboard.press(k)
    const capture = async (name) => {
      if (!process.env.XIYU_CAPTURE) return
      await mkdir('artifacts/ui16', { recursive: true })
      await page.screenshot({ path: 'artifacts/ui16/' + name + '.png' })
    }
    const read = (kind) =>
      page.evaluate((name) => JSON.parse(localStorage.getItem('xiyu.' + name + '.v1')), kind)
    const narrow = async (dialog) => {
      await page.setViewportSize({ width: 360, height: 680 })
      assert.ok(await $(dialog).evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
      await page.setViewportSize({ width: 1540, height: 1000 })
    }
    await page.clock.setFixedTime(new Date(2026, 9, 26, 16, 30))
    await page.goto(base)
    await $('#plot').waitFor()
    const { entries, cards } = await page.evaluate(() => {
      const today = new Date().toLocaleDateString('sv-SE')
      const notes = [
        '午后的阳光落在海面，潮汐一点点把浅滩铺成银色。\n\n回家的路上，我把今天的潮位记录在手册里。',
        '找出潮汐表，算好退潮时间，赶在下一场雨前走到了灯塔。',
        '趁着潮汐变换，港口的渔船一艘接一艘地靠岸。',
        '每当潮汐往复，沙洲就会留下一行新鲜的鸟爪印。',
        '今天试着用蓝色墨水，把潮汐曲线画在手账的边缘。',
        '翻了翻去年的潮汐记录，原来第一次拍到海鸥也是这个季节。',
      ]
      const entries = Array.from({ length: 16 }, (_, n) => ({
        id: 'diary-' + n,
        at: '2026-10-' + String(26 - n).padStart(2, '0') + 'T15:20:00',
        updated: today,
        title:
          ['沿着海岸线散步', '雨后，潮水退去', '港口的三个瞬间', '在海鸟的翅膀下'][n] ??
          '航海笔记 ' + n,
        mood: n === 2 ? 'happy' : 'calm',
        weather: ['sunny', 'rainy', 'sunny', 'windy', 'cloudy'][n] || 'sunny',
        tags: ['随笔', '自然'],
        text: n === 15 ? '<img src=https://invalid.invalid>' : notes[n % notes.length],
      }))
      const cards = [
        ['潮汐是如何形成的？', '月球和太阳的引潮力使海面发生周期性变化。'],
        ['什么是大潮？', '日月地近似共线，潮差较大。'],
        ['一天通常有几次涨潮？', '许多地区为半日潮。'],
        ['什么是潮差？', '相邻高潮与低潮的潮位之差。'],
      ].map(([question, answer], n) => ({
        id: 'card-' + n,
        question,
        answer,
        source: '海洋地理',
        last: n === 3 ? today : '',
        due: n === 3 ? '2026-10-28' : '',
        interval: n === 3 ? 7 : 0,
      }))
      localStorage.setItem('xiyu.moyi.v1', JSON.stringify({ version: 1, entries }))
      localStorage.setItem('xiyu.kmp.v1', JSON.stringify({ version: 1, cards }))
      return { entries, cards }
    })
    await page.reload()
    for (const s of [
      '#widgets-open',
      '[data-toggle=moyiWrite]',
      '[data-toggle=moyiMood]',
      '[data-toggle=moyiReview]',
      '[data-toggle=kmpCards]',
      '[data-toggle=kmpReview]',
      '[data-toggle=kmpAsk]',
      '[data-cmd=arrange]',
      '[data-cmd=save]',
    ])
      await click(s)
    await $('.km-list button').waitFor()
    await click('#widget-moyiWrite [data-my=browse]')
    const search = $('.my-filters input')
    const filter = $('.my-filters select')
    await search.fill('自然 潮汐')
    await filter.selectOption('calm')
    assert.equal(await page.locator('.my-result').count(), 14)
    assert.equal(await $('.my-result mark').innerText(), '潮汐')
    await capture('moyi-find')
    await my('export')
    assert.equal(await page.locator('.my-pick label').count(), 14)
    await my('back')
    await narrow('.my-modal')
    await search.press('Enter')
    assert.equal(await $('.my-page h3').innerText(), entries[0].title)
    await capture('moyi-read')
    await narrow('.my-modal')
    await key('ArrowRight')
    assert.equal(await $('.my-page h3').innerText(), entries[1].title)
    await key('ArrowRight')
    assert.equal(await $('.my-page h3').innerText(), entries[3].title)
    await my('back')
    assert.equal(await search.inputValue(), '自然 潮汐')
    assert.equal(await filter.inputValue(), 'calm')
    await click('.my-result [data-read="9"]')
    await my('back')
    assert.ok(await $('.my-browse').evaluate((el) => el.scrollTop > 0))
    await my('clear')
    await search.fill('img')
    await my('read')
    assert.equal(await page.locator('.my-page img').count(), 0)
    assert.deepEqual((await read('moyi')).entries, entries)
    await my('edit')
    await $('.my-writing textarea').fill('尚未保存的草稿')
    await my('back')
    await my('clear')
    await filter.selectOption('draft')
    assert.equal(await page.locator('.my-result').count(), 1)
    assert.match(await $('.my-result').innerText(), /尚未保存的草稿/)
    assert.ok(await $('.my-modal [data-my=export]').isDisabled())
    await key('Escape')
    assert.deepEqual((await read('moyi')).entries, entries)
    const query = $('.km-search input')
    const state = $('.km-search select')
    await query.fill('海洋 日月')
    assert.equal(await page.locator('.km-list [data-due]').count(), 1)
    await query.fill('海洋')
    await state.selectOption('due')
    assert.equal(await page.locator('.km-list [data-due]').count(), 3)
    await query.press('Enter')
    assert.equal(await $('.km-dialog h3').innerText(), cards[0].question)
    await key('ArrowRight')
    assert.equal(await $('.km-dialog h3').innerText(), cards[1].question)
    await narrow('.km-dialog')
    await km('edit')
    await $('.km-dialog [name=question]').fill('未保存的问题')
    await key('Escape')
    await km('stay')
    assert.equal(await $('.km-dialog [name=question]').inputValue(), '未保存的问题')
    await km('back')
    await km('abandon')
    assert.equal(await $('.km-dialog h3').innerText(), cards[1].question)
    await key('Escape')
    assert.deepEqual((await read('kmp')).cards, cards)
    await state.selectOption('done')
    assert.equal(await $('.km-list span').innerText(), cards[3].question)
    await query.fill('不存在的查询')
    await click('.km-no-results button')
    assert.equal(await state.inputValue(), '')
    assert.equal(await query.inputValue(), '')
    await click('#widget-kmpReview .km-main')
    await km('skip')
    assert.equal(await $('.km-dialog h3').innerText(), cards[1].question)
    await $('.km-dialog textarea').fill('太阳、地球、月球大致排成一条直线时，潮差会变大。')
    await key('Control+Enter')
    await $('.km-dialog .km-paper').waitFor()
    await capture('kmp-recall')
    await $('.km-dialog textarea').focus()
    await key('1')
    assert.deepEqual((await read('kmp')).cards, cards)
    await $('.km-dialog .km-paper').focus()
    await key('2')
    await $('.km-dialog [data-undo]').waitFor()
    assert.equal((await read('kmp')).cards[1].interval, 3)
    await km('undo')
    await $('.km-dialog [data-reveal]').waitFor()
    assert.deepEqual((await read('kmp')).cards, cards)
    await km('reveal')
    await narrow('.km-dialog')
    await key('3')
    await $('.km-dialog [data-reveal]').waitFor()
    assert.equal((await read('kmp')).cards[1].interval, 7)
    await key('Escape')
    await click('#widget-kmpReview [data-undo]')
    await page.waitForFunction(() => document.querySelector('.km-ring b').textContent === '3')
    assert.deepEqual((await read('kmp')).cards, cards)
    await click('#peek-open')
    await click('[data-peek=moyiWrite]')
    await $('#utility-peek [data-recent]').waitFor()
    assert.equal(await page.locator('#utility-peek [data-recent]').count(), 7)
    await capture('moyi-week')
    await click('#utility-peek [data-recent="2026-10-25"]')
    assert.equal(await $('.my-result b').innerText(), entries[1].title)
    await my('close')
    await click('[data-peek=kmpReview]')
    await $('#utility-peek .km-plan button').waitFor()
    assert.equal(await page.locator('#utility-peek .km-plan button:enabled').count(), 2)
    await capture('kmp-plan')
    await click('#utility-peek .km-plan button:nth-child(3)')
    assert.equal(await $('.km-dialog h3').innerText(), cards[3].question)
    await km('edit')
    await km('back')
    assert.equal(await $('.km-browse small').innerText(), '1 / 1')
    await key('Escape')
    await key('Escape')
    assert.deepEqual((await read('kmp')).cards, cards)
    assert.deepEqual(errors, [])
    console.log(
      'Personal UX passed: scoped reading, draft and search continuity, text safety, editing guard, review filters, skip, grade, undo and compact dialogs.',
    )
  } finally {
    await browser.close()
    await host.shutdown()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
