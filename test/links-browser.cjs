const { chromium } = require('playwright')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { mkdtemp, writeFile, readFile, rm } = require('node:fs/promises')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { createLinkService } = await import('../adapters/kmp/host.js')
  const root = await mkdtemp(join(tmpdir(), 'xiyu-ui-'))
  const ticket = '8'.repeat(64),
    token = '7'.repeat(64)
  const host = createWorkbench({
    desktopToken: ticket,
    personal: true,
    links: { root, token },
  }).listen(0, '127.0.0.1')
  await once(host, 'listening')
  const url = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  const errors = [],
    libraries = {}
  const page = await browser.newPage({
    viewport: { width: 1540, height: 1000 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(7500)
  const $ = (s) => page.locator(s).first()
  const click = (s) => $(s).click()
  const poll = async (fn) => {
    for (let i = 0; i < 80; i++) {
      const result = await fn()
      if (result) return result
      await page.waitForTimeout(120)
    }
    throw Error('timeout ' + fn + ' ' + (await $('.library-links').textContent()))
  }
  const text = (name, value) =>
    poll(async () => (await $('[data-link=' + name + '] strong').textContent()) === value)
  const get = async (name) =>
    JSON.parse(await readFile(join(root, name + '.json'), 'utf8').catch(() => 'null'))
  const storage = (key) => JSON.parse(libraries[key] ?? 'null')
  const day = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'))
  const sample = {
    id: 'plain',
    title: '冬日手记',
    text: '今天完成了新书的第一章。',
    at: day,
    updated: day,
    mood: 'happy',
    weather: 'sunny',
    tags: ['读书'],
  }
  const task = {
    id: 'local-plan',
    date: day,
    title: '复盘本周的阅读笔记',
    done: false,
    priority: 'high',
  }
  const diary = {
    version: 1,
    scope: randomUUID(),
    rev: randomUUID(),
    ack: '',
    entries: [sample],
    tasks: [task],
  }
  const peer = {
    version: 1,
    scope: randomUUID(),
    rev: randomUUID(),
    ack: '',
    cards: [
      {
        id: 'kmp-first',
        question: '潮汐是怎么形成的？',
        answer: '日月引潮力',
        source: '自然笔记',
        due: '',
        last: '',
        interval: 0,
      },
    ],
  }
  const addon = createLinkService({ root })
  const cards = async () => JSON.parse(await addon.sync(JSON.stringify(peer))).desk
  const publish = async () => {
    diary.rev = randomUUID()
    await writeFile(join(root, 'moyi.peer.json'), JSON.stringify(diary))
  }
  try {
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith(url) || (r.method() !== 'GET' && r.url() !== url + 'api/links'))
        errors.push(r.url())
    })
    await page.exposeFunction('hostAction', ({ method, params, ticket: sent }) => {
      assert.equal(sent, ticket)
      if (method === 'apps.list') return []
      if (method === 'background.load') return 'auto'
      if (method === 'sessions.connect') return token
      if (method.startsWith('sessions.')) errors.push(method)
      const name = params.kind ?? method.split('.')[0]
      if (method.endsWith('.load')) return libraries[name] ?? null
      if (method.endsWith('.save')) {
        libraries[name] = params.value
        return true
      }
      return null
    })
    await page.addInitScript(() => {
      window.chrome ??= {}
      const target = new EventTarget()
      window.chrome.webview = {
        addEventListener: (type, fn) => target.addEventListener(type, fn),
        async postMessage(request) {
          const result = await window.hostAction(request)
          target.dispatchEvent(new MessageEvent('message', { data: { id: request.id, result } }))
        },
      }
    })
    await cards()
    await publish()
    await page.goto(url)
    await $('#plot').waitFor()
    await click('#links-open')
    for (const kind of ['moyi', 'kmp']) {
      const selector = '[data-link=' + kind + '] '
      await text(kind, '可连接')
      assert.ok(!libraries[kind])
      await click(selector + '[data-do=enable]')
      await click(selector + '[data-do=confirm]')
      await text(kind, '已同步')
    }
    assert.equal(storage('widgets').tasks.items[0].id, task.id)
    assert.deepEqual(storage('moyi').entries, [sample])
    assert.equal(storage('kmp').cards[0].question, peer.cards[0].question)
    if (process.env.XIYU_CAPTURE) await page.screenshot({ path: 'artifacts/ui15/links.png' })
    await page.keyboard.press('Escape')
    for (const s of [
      '#widgets-open',
      '[data-toggle=moyiWrite]',
      '[data-toggle=moyiMood]',
      '[data-toggle=moyiReview]',
      '[data-toggle=kmpCards]',
      '[data-toggle=kmpReview]',
      '[data-toggle=kmpAsk]',
      '[data-toggle=calendar]',
      '[data-toggle=tasks]',
      '[data-toggle=notes]',
      '[data-cmd=arrange]',
      '[data-cmd=save]',
    ])
      await click(s)
    await click('#widget-moyiWrite [data-my=new]')
    await $('.my-modal textarea').fill('来自汐屿的第二篇日记')
    await click('.my-modal [type=submit]')
    const push = await poll(() => get('moyi.desk'))
    assert.equal(push.entries.length, 2)
    assert.ok(push.entries.some((e) => e.text === '来自汐屿的第二篇日记'))
    diary.entries = push.entries
    diary.ack = push.op
    diary.tasks[0].title = '已在墨忆修改的计划'
    await publish()
    await poll(async () => (await $('.plan-items').textContent()).includes('已在墨忆修改的计划'))
    await click('.plan-row button')
    const edit = await poll(async () => {
      const updated = await get('moyi.desk')
      return updated?.tasks[0].done && updated
    })
    assert.equal(edit.tasks[0].id, task.id)
    diary.ack = edit.op
    diary.tasks = edit.tasks
    await publish()
    await click('.km-list button')
    await click('[data-edit]')
    await $('.km-dialog [name=answer]').fill('汐屿修改版')
    peer.cards[0].answer = 'KMP 修改版'
    peer.rev = randomUUID()
    await cards()
    await page.waitForTimeout(2000)
    assert.equal(await $('.km-dialog [name=answer]').inputValue(), '汐屿修改版')
    await click('.km-dialog [type=submit]')
    await click('#links-open')
    await text('kmp', '等待选择')
    await click('[data-link=kmp] summary')
    const diff = await $('[data-link=kmp] details').innerText()
    assert.ok(diff.includes('汐屿修改版') && diff.includes('KMP 修改版'))
    if (process.env.XIYU_CAPTURE) await page.screenshot({ path: 'artifacts/ui15/compare.png' })
    await click('[data-link=kmp] [data-do=both]')
    const both = await poll(cards)
    assert.deepEqual(
      new Set(both.cards.map((c) => c.answer)),
      new Set(['汐屿修改版', 'KMP 修改版']),
    )
    peer.ack = both.op
    peer.rev = randomUUID()
    peer.cards = both.cards
    await cards()
    await text('kmp', '已同步')
    await page.reload()
    await $('#plot').waitFor()
    peer.cards = peer.cards.slice(0, 1)
    peer.rev = randomUUID()
    await cards()
    await poll(() => storage('kmp').cards.length === 1)
    await click('#links-open')
    await click('[data-link=kmp] [data-do=pause]')
    await text('kmp', '已暂停')
    peer.cards = []
    peer.rev = randomUUID()
    await cards()
    await page.waitForTimeout(2100)
    assert.equal(storage('kmp').cards.length, 1)
    assert.deepEqual(errors, [])
    console.log(
      'Links browser passed: explicit linking, invisible widgets, diary, bidirectional planner, KMP edits, conflicts, ack, reload, pause and DSH isolation.',
    )
  } catch (e) {
    console.error(
      errors,
      await $('.library-links')
        .textContent({ timeout: 500 })
        .catch(() => ''),
    )
    throw e
  } finally {
    await browser.close()
    await host.shutdown()
    await rm(root, { recursive: true, force: true })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
