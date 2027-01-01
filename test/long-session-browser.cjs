// An isolated disk mirror and test-only event log. No DSH process or model.
const assert = require('node:assert/strict')
const { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { once } = require('node:events')
const { chromium } = require('playwright')

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'xiyu-window-'))
  const root = join(temp, 'sessions')
  const folder = join(root, '--test--', 'test')
  const path = join(folder, 'session.v4.jsonl')
  const token = 'a'.repeat(64)
  const bridge = { catalog: async () => ({ items: [] }) }
  const browser = await chromium.launch()
  const server = createWorkbench({
    desktopToken: 'f'.repeat(64),
    sync: { root, token, bridge },
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  try {
    await mkdir(folder, { recursive: true })
    const row = (type, data) =>
      JSON.stringify({ type, data, surfaceOp: 'append', time: 1700000000000 }) + '\n'
    const reply = (text) =>
      row('assistant/message', { message: { content: [{ type: 'text', text }] } })
    let data = '{"type":"session","version":4,"id":"test"}\n'
    const rounds = 3000
    for (let i = 1; i <= rounds; i++) {
      data +=
        row('turn/start', {}) +
        row('user/message', {
          source: { kind: 'user' },
          content: [{ type: 'text', text: '话题 ' + i }],
        }) +
        row('tool/call', { name: 'fixture', arguments: { i, value: '测试'.repeat(i % 5) } }) +
        reply('答复 ' + i + (i === 766 ? ' 关键字甲' : '') + '\n变长回复'.repeat(i % 9)) +
        row('turn/end', { reason: { kind: 'completed' } })
    }
    await writeFile(path, data)
    const p = await browser.newPage({ viewport: { width: 1560, height: 960 } })
    p.setDefaultTimeout(12000)
    const issues = []
    p.on('pageerror', (e) => issues.push(e.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(url)) issues.push('external request')
    })
    await p.addInitScript((token) => {
      window.chrome ??= {}
      const events = new EventTarget()
      window.chrome.webview = {
        addEventListener: (...args) => events.addEventListener(...args),
        postMessage: ({ method, id }) =>
          events.dispatchEvent(
            new MessageEvent('message', {
              data: { id, result: method === 'sessions.connect' ? token : null },
            }),
          ),
      }
    }, token)
    const click = (key) =>
      p
        .locator('[data-act="' + key + '"]')
        .first()
        .click()
    await p.goto(url)
    await click('goSync')
    await click('connectSync')
    await p.locator('.live-card').first().click()
    const log = p.locator('#log8')
    const article = (k) => log.locator('[data-row="' + k + '"]')
    const n = rounds * 5
    await article(n - 1).waitFor()
    const bounded = async () => {
      const ids = await log
        .locator('article')
        .evaluateAll((els) => els.map((el) => +el.dataset.row))
      assert(ids.length >= 20 && ids.length <= 72, 'bounded DOM window, got ' + ids.length)
      assert(ids.every((key, index) => index === 0 || key === ids[index - 1] + 1))
    }
    await bounded()
    assert.equal(await article(n - 1).getAttribute('aria-setsize'), String(n))
    await click('first8')
    await article(0).waitFor()
    await article(2).locator('[data-evt]').click()
    assert.match(await article(2).innerText(), /测试/)
    await click('expandAll8')
    await bounded()
    await click('expandAll8')
    await log.evaluate((el) => (el.scrollTop = el.scrollHeight * 0.4))
    await p.waitForFunction(
      () => Number(document.querySelector('#log8 article')?.dataset.row) > 5000,
    )
    await bounded()
    await p.evaluate(() => {
      window.anchor = document.querySelector('#log8 article:nth-child(16)')
    })
    await p.locator('#draft').fill('临时草稿')
    await appendFile(path, reply('中间阅读时有新消息'))
    await p.getByText(n + 1 + ' 条消息', { exact: true }).waitFor()
    assert.ok(await p.evaluate(() => window.anchor.isConnected))
    assert.equal(await article(n).count(), 0)
    assert.equal(await p.locator('#draft').inputValue(), '临时草稿')
    await click('search8')
    await p.locator('#threadSearch').fill('关键字甲')
    await article(765 * 5 + 3).waitFor()
    assert.equal(await p.locator('#hits8').textContent(), '1 条匹配')
    await p.locator('#threadSearch').fill('话题')
    assert.equal(await p.locator('#hits8').textContent(), rounds + ' 条匹配')
    assert.equal(await article(1).count(), 1)
    await click('search8')
    const step = p.locator('.stepDirectory [data-jumpmark]').first()
    const id = Number(await step.getAttribute('data-jumpmark'))
    await step.click()
    assert.ok(await article(id).evaluate((el) => el.classList.contains('marked')))
    await click('last8')
    await article(n).waitFor()
    await appendFile(path, reply('新消息自动跟随'))
    await article(n + 1).waitFor()
    assert.ok(await log.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop < 3))
    await bounded()
    await click('stopSync')
    await click('confirmDisconnect')
    await p.locator('#plot').waitFor()
    assert.deepEqual(issues, [])
    console.log(
      '15,000-row transcript passed. Bounded DOM, output expansion, jump, search, anchor, append and follow.',
    )
  } finally {
    await browser.close()
    await server.shutdown()
    await rm(temp, { force: true, recursive: true, maxRetries: 3 })
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
