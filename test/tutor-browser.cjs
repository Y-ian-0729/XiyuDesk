const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createServer } = require('node:http')
const {
  mkdtemp,
  realpath,
  lstat,
  mkdir,
  writeFile,
  readFile,
  appendFile,
  rm,
} = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, dirname, basename } = require('node:path')
const { zstdCompressSync } = require('node:zlib')
const { chromium } = require('playwright')

const frame = (rows) => zstdCompressSync(rows.map((e) => JSON.stringify(e) + '\n').join(''))
const initial = 'I am checking the agenda now.'
const update = 'Checking each outstanding task.'
const blocked = 'Review API_KEY=sample-secret now.'
const user = 'Keep this private user message.'
const hold = 'Hold this stream open.'
const topic = '图片加载失败时，网页如何显示说明文字？'
const explanation =
  '把图片传递的信息写进 alt 属性。比如 <img src="chart.png" alt="本周完成 5 项任务">。图片加载失败时，浏览器可以显示这段文字。'
const follow = '纯装饰的图片也需要说明吗？'
const example =
  '装饰图可用空属性 alt=""，让屏幕阅读器跳过它。如果图片是按钮中唯一的内容，就要说明按钮的用途，比如“返回首页”。'
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { fixture } = await import('./fixtures.js')
  const parent = await realpath(tmpdir())
  const temp = await mkdtemp(join(parent, 'xiyu-tutor-'))
  const identity = await lstat(temp, { bigint: true })
  const root = join(temp, 'sessions')
  const dir = join(root, '--test--', 'tutor-fixture')
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'session.v4.jsonl.zstd')
  const rows = fixture('晨会准备与任务跟进').split('\n').map(JSON.parse)
  rows[0].id = 'tutor-fixture'
  rows[3].data.content[0].text = user
  rows[8].data.message.content[0].text = 'Keep private tool result hidden.'
  rows[9].data.message.content[1].text = initial
  const running = frame(rows.slice(0, 10))
  await writeFile(file, running)

  const requests = []
  let aborted = 0
  const provider = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { messages } = JSON.parse(Buffer.concat(chunks).toString())
    requests.push(messages)
    const text = messages.at(-1).content
    const delta = (content) =>
      'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n'
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    if (text === hold) {
      res.on('close', () => aborted++)
      res.write(delta('正在模拟…'))
      return
    }
    const output =
      text === initial
        ? '正在核对议程。'
        : text === update
          ? '正在逐项核查待办。'
          : text === follow
            ? example
            : explanation
    res.end(delta(output) + 'data: [DONE]\n\n')
  }).listen(0, '127.0.0.1')
  await once(provider, 'listening')
  const key = 'a'.repeat(64)
  const app = createWorkbench({
    desktopToken: 'f'.repeat(64),
    sync: { root, token: key },
    tutor: {
      baseURL: 'http://127.0.0.1:' + provider.address().port + '/v1',
      model: 'synthetic-model',
    },
  }).listen(0, '127.0.0.1')
  const offline = createWorkbench().listen(0, '127.0.0.1')
  const native = createWorkbench({
    desktopToken: 'f'.repeat(64),
    tutor: { setupToken: key },
  }).listen(0, '127.0.0.1')
  const browser = await chromium.launch()
  const errors = []
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      const url = new URL(req.url())
      if (
        url.hostname !== '127.0.0.1' ||
        (req.method() !== 'GET' &&
          !['/api/sessions/sync', '/api/sessions/end', '/api/tutor'].includes(url.pathname))
      )
        errors.push(req.method() + ' ' + url.pathname)
    })
    const $ = (s) => page.locator(s).first()
    const click = (s) => $(s).click()
    const act = (name) => click('[data-act="' + name + '"]')
    const base = (server) => 'http://127.0.0.1:' + server.address().port + '/'
    const openAsk = async () => {
      await click('#widgets-open')
      await click('[data-toggle=kmpCards]')
      await click('[data-toggle=kmpAsk]')
      await click('[data-cmd=save]')
      await $('#widget-kmpAsk .km-quote').fill(topic)
      await click('#widget-kmpAsk [data-tutor]')
    }
    const capture = async (name) => {
      if (process.env.XIYU_CAPTURE)
        await page.screenshot({ path: 'artifacts/ui15/' + name + '.png' })
    }
    await page.goto(base(offline))
    await $('#plot').waitFor()
    await openAsk()
    await $('.tu-setup').waitFor()
    assert.match(await $('.tu-setup').innerText(), /XIYU_TUTOR_BASE_URL/)
    assert.ok(await $('[data-tutor-submit]').isDisabled())
    await page.keyboard.press('Escape')

    await page.goto(base(native))
    await $('#plot').waitFor()
    await openAsk()
    await page.getByText(/Windows 桌面窗口中设置/).waitFor()
    assert.equal(await page.locator('[data-secret]').count(), 0)
    await page.goto(base(app))
    await $('#plot').waitFor()
    await openAsk()
    await page.getByText(/synthetic-model/).waitFor()
    assert.equal(requests.length, 0)
    await click('[data-tutor-submit]')
    await $('[data-tutor-save]').waitFor()
    assert.match(await $('.tu-answers').innerText(), /alt 属性/)
    assert.equal(await page.locator('.tu-answers img').count(), 0)
    await $('.tutor-dialog textarea').fill(follow)
    await page.keyboard.press('Control+Enter')
    await page.getByText(example, { exact: true }).waitFor()
    assert.deepEqual(
      requests[1].slice(1).map((x) => x.content),
      [topic, explanation, follow],
    )
    await capture('tutor')
    await click('[data-tutor-save]')
    assert.equal(await $('[name=answer]').inputValue(), example)
    await click('.km-dialog [type=submit]')
    await $('.km-list').getByText(follow).waitFor()
    assert.equal(requests.length, 2)

    // A new document acquires an isolated, simulated desktop sync capability.
    await page.addInitScript((token) => {
      window.chrome ??= {}
      const events = new EventTarget()
      window.chrome.webview = {
        addEventListener: (name, fn) => events.addEventListener(name, fn),
        postMessage: ({ id, method }) => {
          const result = method === 'sessions.connect' ? token : null
          events.dispatchEvent(new MessageEvent('message', { data: { id, result } }))
        },
      }
    }, key)
    await page.reload()
    await act('goSync')
    await act('connectSync')
    await click('.live-card')
    await $('.ai8').waitFor()
    await $('#draft').fill('保留私人草稿')
    await click('[data-tutor-translate]')
    await page.getByText(/synthetic-model/).waitFor()
    assert.equal(requests.length, 2)
    await click('[data-tutor-enable]')
    assert.equal(requests.length, 2, 'past rows must remain local by default')
    await click('[data-tutor-translate]')
    await click('[data-tutor-translate]')
    await $('.tu-check input').check()
    await click('[data-tutor-enable]')
    await page.getByText('正在核对议程。').waitFor()
    assert.deepEqual(requests[2].map((x) => x.content).slice(1), [initial])
    await click('.tu-translation button')
    assert.ok(await $('.speech').isHidden())
    await click('.tu-translation button')
    assert.ok(await $('.speech').isVisible())

    await $('.speech').evaluate((node) => {
      document.activeElement.blur()
      const range = document.createRange()
      range.selectNodeContents(node)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      node.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))
    })
    await click('[data-pick=ask]')
    assert.equal(await $('.km-dialog .km-quote').inputValue(), initial)
    await $('.km-dialog .km-quote').fill(hold)
    await click('.km-dialog [data-tutor]')
    await click('[data-tutor-submit]')
    await page.getByText('正在模拟…').waitFor()
    await click('[data-tutor-stop]')
    await page.getByText('已停止本次讲解。').waitFor()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await $('#draft').focus()
    const extra = [update, blocked, hold].map((text, i) => {
      const row = structuredClone(rows[9])
      row.seq += i + 1
      row.time += 60000 * (1 + i)
      row.data.message.content[1].text = text
      return row
    })
    const more = frame(extra.slice(0, 1))
    await appendFile(file, more)
    await page.getByText('正在逐项核查待办。').waitFor()
    assert.equal(await $('#draft').inputValue(), '保留私人草稿')
    assert.equal(await page.evaluate(() => document.activeElement.id), 'draft')
    assert.equal(aborted, 1)
    await capture('translation')
    const last = frame(extra.slice(1))
    await appendFile(file, last)
    await act('syncNow')
    await page.getByText('正在模拟…').waitFor()
    await click('.views8 [data-view=flow]')
    await click('.views8 [data-view=detail]')
    assert.equal(await $('[data-tutor-translate]').getAttribute('aria-pressed'), 'false')
    assert.equal(await page.locator('.tu-translation').count(), 0)
    assert.equal(requests.length, 6)
    assert.equal(aborted, 2)
    assert.doesNotMatch(
      JSON.stringify(requests),
      /private|invisible|sample-secret|保留私人草稿|tutor-fixture/,
    )
    assert.deepEqual(await readFile(file), Buffer.concat([running, more, last]))

    // Native-only, process-scoped setup, with an explicit second click for inference.
    await page.goto(base(native))
    await $('#plot').waitFor()
    await openAsk()
    await $('.tu-wizard').waitFor()
    await click('.tu-presets [data-cloud]')
    await capture('tutor-setup')
    assert.equal(await $('[data-secret]').getAttribute('type'), 'password')
    await $('[data-secret]').fill('disposable-test-key')
    await $('[data-base]').fill('http://not-a-loopback.invalid')
    assert.equal(await $('[data-secret]').inputValue(), '')
    await click('[data-configure]')
    await $('.tu-warning').waitFor()
    await click('.tu-presets [data-local]')
    const address = 'http://127.0.0.1:' + provider.address().port + '/v1'
    await $('[data-base]').fill(address)
    await $('[data-model]').fill('demo-one')
    await $('[data-secret]').fill('disposable-test-key')
    await click('[data-configure]')
    await page.getByText(/demo-one/).waitFor()
    assert.equal(requests.length, 6)
    assert.doesNotMatch(await page.content(), /disposable-test-key/)
    assert.doesNotMatch(
      await page.evaluate(() => JSON.stringify(localStorage)),
      /disposable-test-key/,
    )
    await click('[data-forget-model]')
    await $('.tu-wizard').waitFor()
    assert.equal(await $('[data-secret]').inputValue(), '')
    await $('[data-base]').fill(address)
    await $('[data-model]').fill('demo-two')
    await click('[data-configure]')
    await page.getByText(/demo-two/).waitFor()
    assert.equal(requests.length, 6)
    await click('[data-tutor-submit]')
    await $('[data-tutor-save]').waitFor()
    assert.ok(await $('[data-forget-model]').isDisabled())
    assert.equal(requests.length, 7)
    assert.deepEqual(errors, [])
    console.log(
      'Tutor browser passed. Consent, separate context, save, cancel, live Zstd translation and draft isolation.',
    )
  } finally {
    await browser.close()
    await app.shutdown()
    await offline.shutdown()
    await native.shutdown()
    provider.closeAllConnections()
    provider.close()
    const current = await lstat(temp, { bigint: true })
    if (
      dirname(temp) === parent &&
      basename(temp).startsWith('xiyu-tutor-') &&
      current.isDirectory() &&
      current.ino === identity.ino &&
      (await realpath(temp)) === temp
    )
      await rm(temp, { recursive: true, maxRetries: 3 })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
