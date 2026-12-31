const assert = require('node:assert/strict')
const { mkdtemp, realpath, lstat, mkdir, writeFile, readFile, rm } = require('node:fs/promises')
const { dirname, join, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const { chromium } = require('playwright')
const key = 'a'.repeat(64),
  desktopToken = 'f'.repeat(64)
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { fixture } = await import('./fixtures.js')
  const parent = await realpath(tmpdir())
  const temp = await mkdtemp(join(parent, 'xiyu-control-'))
  const identity = await lstat(temp, { bigint: true })
  const root = join(temp, 'sessions')

  const { startChannel, localBridge } = await import('../bridge/channel.js')
  const options = { root, directory: join(temp, 'app') }
  const id = 'fixture'
  const folder = join(root, '--test--', id)
  await mkdir(folder, { recursive: true })
  const file = join(folder, 'session.v4.jsonl')
  const original = fixture('下周工作安排') + '\n'
  await writeFile(file, original)
  const calls = []
  const state = { running: false, runId: null, canContinue: false, queued: 0, approvals: [] }
  const host = {
    async inspect(target) {
      assert.equal(target, id)
      return state
    },
    async perform(target, command) {
      assert.equal(target, id)
      calls.push(command)
      if (command.kind === 'stop') {
        assert.equal(command.runId, state.runId)
        state.running = false
        state.runId = null
        state.canContinue = true
      } else if (command.kind === 'approval') {
        assert.equal(command.approvalId, state.approvals[0].id)
        state.approvals.shift()
      } else if (state.running) state.queued++
      else {
        state.running = true
        state.runId = randomUUID()
        state.canContinue = false
      }
      return { accepted: true }
    },
  }
  let channel
  const browser = await chromium.launch()
  const server = createWorkbench({
    desktopToken,
    sync: { root, token: key, bridge: localBridge(options) },
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const errors = [],
    posts = [],
    syncRequests = []
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e)
    })
    page.on('request', (req) => {
      if (!req.url().startsWith(url)) errors.push('external request')
      if (req.method() === 'POST') posts.push(req.url().slice(url.length))
      if (req.url() === url + 'api/sessions/sync') syncRequests.push(req.postDataJSON())
    })
    await page.addInitScript((token) => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (value) => {
            window.copied = value
          },
        },
      })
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
    const $ = (s) => page.locator(s)
    const action = (key) =>
      $('[data-act="' + key + '"]')
        .first()
        .click()
    const capture = async (name) => {
      if (!process.env.XIYU_CAPTURE) return
      await page.mouse.move(1, 1)
      await page.screenshot({ path: 'docs/' + name + '.png' })
    }
    await page.goto(url)

    await action('goSync')
    await action('connectControl')
    await $('.live-card').click()
    await $('.sync-control').getByText('交互离线').waitFor()
    await $('#draft').fill('按照时间顺序继续细化安排。')
    assert.equal(await $('#send').isDisabled(), true)
    channel = await startChannel(host, options)
    await action('syncNow')
    await $('[data-act="continueSync"]').waitFor()
    await $('#draft').press('Control+Enter')
    await $('[data-act="stopTurn"]').waitFor()
    assert.equal(calls[0].kind, 'prompt')
    assert.equal(calls[0].text, '按照时间顺序继续细化安排。')
    assert.equal(await $('#draft').inputValue(), '')
    await $('#draft').fill('也请列出每场会议的准备材料。')
    await action('send')
    await $('.sync-control')
      .getByText(/排队 1/)
      .waitFor()
    assert.equal(calls[1].kind, 'prompt')
    assert.notEqual(calls[1].requestId, calls[0].requestId)
    const card = () => ({
      id: randomUUID(),
      title: 'write',
      detail:
        '将在工作区写入会议准备清单。\n' +
        JSON.stringify(
          { path: '会议准备清单.md', content: '周一整理资料，周二确认议题。' },
          null,
          2,
        ),
    })
    await $('#mo-open').click()
    state.approvals = [card()]
    await $('#mo-alert').waitFor()
    assert.equal(await $('#mo-alert').innerText(), '1 待审批')
    await $('#mo-alert').click()
    assert.equal(await $('#mo-view').isVisible(), false)
    assert.equal(calls.length, 2)
    assert.ok(
      await page.evaluate(() => {
        const box = (s) => document.querySelector(s).getBoundingClientRect()
        const badge = box('#mo-alert')
        return (
          badge.left > box('#lookup').right &&
          badge.right < box('#desk-date').left &&
          badge.bottom < box('#work').top
        )
      }),
    )
    await action('reviewApproval')
    await $('.sync-request').waitFor()
    assert.equal(await $('.sync-request').innerText(), state.approvals[0].detail)
    if (process.env.XIYU_CAPTURE) await $('#notice').waitFor({ state: 'hidden' })
    await capture('control')
    state.approvals = [{ ...card(), detail: '<img src=x> 已更换请求' }]
    await $('.sync-expired').waitFor()
    assert.equal(await $('[data-act="allowOnce"]').count(), 0)
    assert.equal(calls.length, 2)
    await action('close')
    await action('reviewApproval')
    assert.equal(await $('.sync-request img').count(), 0)
    await action('rejectApproval')
    await page.waitForFunction(
      () =>
        !document.querySelector('[data-act="reviewApproval"]') &&
        document.querySelector('[data-act="stopTurn"]'),
    )
    assert.equal(calls[2].decision, 'reject')
    state.approvals = [card()]
    await action('syncNow')
    await action('reviewApproval')
    await action('allowOnce')
    await page.waitForFunction(
      () =>
        !document.querySelector('[data-act="reviewApproval"]') &&
        document.querySelector('[data-act="stopTurn"]'),
    )
    assert.equal(calls[3].decision, 'allow-once')
    await $('.views8 [data-view="flow"]').click()
    await action('stopTurn')
    state.runId = randomUUID()
    await $('.sync-expired').waitFor()
    await action('close')
    state.queued = 0
    await action('stopTurn')
    await action('confirmStopTurn')
    await action('continueSync')
    await action('confirmContinue')
    await $('[data-act="stopTurn"]').waitFor()
    assert.deepEqual(
      calls.map((c) => c.kind),
      ['prompt', 'prompt', 'approval', 'approval', 'stop', 'continue'],
    )
    // 0.4 can resume an idle queue. Mutating its identity must invalidate
    // the confirmation, even if a replacement queue has the same length.
    Object.assign(state, { running: false, runId: null, queued: 2, queueId: randomUUID() })
    host.features = () => ({
      prompt: false,
      stop: true,
      resumeQueue: true,
      approval: true,
      continue: true,
    })
    await action('syncNow')
    await $('#draft').fill('未发送的内容')
    await $('.sync-control').getByText('恢复队列').waitFor()
    assert.equal(await $('#send').isDisabled(), true)
    await $('#draft').press('Control+Enter')
    await action('checkConnection')
    await $('.sync-diagnosis').getByText('本机日志').waitFor()
    assert.match(await $('.sync-features').innerText(), /追问\s*不可用/)
    assert.match(await $('.sync-features').innerText(), /恢复队列\s*支持/)
    if (process.env.XIYU_CAPTURE) await $('#notice').waitFor({ state: 'hidden' })
    await capture('connection')
    await action('close')
    await action('continueSync')
    state.queueId = randomUUID()
    await $('.sync-expired').waitFor()
    assert.equal(calls.length, 6)
    await action('close')
    await action('continueSync')
    await action('confirmQueue')
    await $('[data-act="stopTurn"]').waitFor()
    assert.deepEqual(calls[6], { kind: 'resumeQueue', queueId: state.queueId })
    await action('readOnlySync')
    await $('#send').getByText('复制草稿').waitFor()
    assert.equal(await $('#draft').inputValue(), '未发送的内容')
    await action('send')
    assert.equal(await page.evaluate(() => window.copied), '未发送的内容')
    assert.equal(calls.length, 7)
    await action('stopSync')
    await action('confirmDisconnect')
    await $('#plot').waitFor()
    // Interleave an ordinary session. Choosing the first project other than
    // the current one would bounce between two pending requests forever.
    const catalog = ['任务甲', '已归档', '任务乙', '任务丙']
    const pending = new Map([catalog[0], catalog[2], catalog[3]].map((name) => [name, card()]))
    host.list = () =>
      catalog.map((id, i) => ({ id, stamp: '1', modified: 1700000000000 - i * 1000 }))
    host.history = (id) => {
      const [header, ...events] = fixture(id).split('\n').map(JSON.parse)
      return { header: { ...header, id }, events, partial: false }
    }
    host.waiting = () => [...pending.keys()]
    host.inspect = (id) => ({
      running: pending.has(id),
      runId: pending.get(id)?.id ?? null,
      canContinue: false,
      queued: 0,
      approvals: pending.has(id) ? [pending.get(id)] : [],
    })
    await action('goSync')
    await action('connectControl')
    await $('#mo-open').click()
    await $('#mo-alert').filter({ hasText: '3 待审批' }).waitFor()
    for (const name of [...pending.keys(), catalog[0]]) {
      await $('#mo-alert').click()
      await $('[data-act="reviewApproval"]').waitFor()
      assert.equal(await $('#right h1').innerText(), name)
    }
    assert.equal(calls.length, 7)
    assert.equal(await readFile(file, 'utf8'), original)
    assert.deepEqual(errors, [])
    assert.ok(syncRequests.some((s) => s.control === true))
    assert.equal(posts.filter((n) => n === 'api/sessions/act').length, 7)
    console.log(
      'Control browser passed: offline recovery, follow-up, queue, stale dialogs, approval, rejection, stop, continuation, diagnostics, guarded queue resume, read-only fallback, approval shortcut cycling.',
    )
  } finally {
    await channel?.close()
    await browser.close()
    await server.shutdown()
    const current = await lstat(temp, { bigint: true })
    if (
      dirname(temp) === parent &&
      basename(temp).startsWith('xiyu-control-') &&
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
