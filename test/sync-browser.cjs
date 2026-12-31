const assert = require('node:assert/strict')
const {
  mkdtemp,
  realpath,
  lstat,
  mkdir,
  appendFile,
  writeFile,
  readFile,
  rm,
} = require('node:fs/promises')
const { dirname, join, basename } = require('node:path')
const { tmpdir } = require('node:os')
const { once } = require('node:events')
const { zstdCompressSync, constants } = require('node:zlib')
const { chromium } = require('playwright')
const key = 'a'.repeat(64),
  desktopToken = 'f'.repeat(64)
const frame = (rows) =>
  zstdCompressSync(rows.map((e) => JSON.stringify(e) + '\n').join(''), {
    params: { [constants.ZSTD_c_checksumFlag]: 1 },
  })
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { fixture } = await import('./fixtures.js')
  const parent = await realpath(tmpdir())
  const temp = await mkdtemp(join(parent, 'xiyu-sync-'))
  const identity = await lstat(temp, { bigint: true })
  const root = join(temp, 'sessions')
  const file = async (id, title) => {
    const dir = join(root, '--test--', id)
    await mkdir(dir, { recursive: true })
    const path = join(dir, 'session.v4.jsonl.zstd')
    const rows = fixture(title).split('\n').map(JSON.parse)
    rows[0].id = id
    rows[0].cwd = 'private-working-directory'
    rows.splice(3, 0, {
      type: 'request/context',
      data: { model: 'deepseek-flash', private: 'invisible' },
    })
    const bytes = Buffer.concat([frame(rows.slice(0, 1)), frame(rows.slice(1))])
    await writeFile(path, bytes)
    return path
  }
  const browser = await chromium.launch()
  const server = createWorkbench({ desktopToken, studio: true, sync: { root, token: key } }).listen(
    0,
    '127.0.0.1',
  )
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
        postMessage: ({ id, method, params }) => {
          let result = method === 'sessions.connect' ? token : null
          if (method === 'studio.load')
            result = JSON.stringify({
              version: 1,
              paused: false,
              bindings: {},
              rules: [
                {
                  id: 'observed',
                  enabled: true,
                  trigger: 'project.done',
                  action: 'task',
                  value: '复核 {标题}',
                },
              ],
            })
          if (method === 'widgets.save') {
            window.widgetWrites ??= []
            window.widgetWrites.push(JSON.parse(params.value))
            result = true
          }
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
    assert.deepEqual(posts, [])
    await $('[data-act="connectControl"]').waitFor()
    assert.match(await $('.modalBody').innerText(), /产生费用/)
    assert.match(await $('.modalBody').innerText(), /install-bridge\.cmd/)
    await action('connectSync')
    await $('.sync-empty').getByText('正在等待 DSH').waitFor()
    const first = await file('real-id-1', '下周工作安排')
    await action('syncNow')
    await $('.live-card').waitFor()
    assert.match(await $('.live-stats').innerText(), /1,725/)
    assert.equal(await page.evaluate(() => window.widgetWrites?.length || 0), 0)
    await $('.live-card').click()
    await $('.ai8').waitFor()
    assert.ok(!/private-working-directory|invisible|real-id-1/.test(await page.content()))
    await action('controlMode')
    await action('close')
    assert.match(await $('#send').innerText(), /复制草稿/)
    await $('#draft').fill('保留尚未发出的想法')
    const extra = fixture().split('\n').map(JSON.parse).slice(2)
    extra[0].data.turn = 2
    extra[1].data.content[0].text = '能否按时间顺序列出准备事项？'
    extra.find((r) => r.type === 'assistant/message').data.message.content[1].text =
      '周一整理资料，周二确认议题，周三发送会议邀请。'
    const mid = extra.findIndex((r) => r.type === 'assistant/message')
    const final = frame(extra.slice(mid))
    await appendFile(first, Buffer.concat([frame(extra.slice(0, mid)), final.subarray(0, -1)]))
    await $('.sync-entry').getByText('等待 DSH 完成写入').waitFor()
    assert.equal(await $('.ai8').count(), 1)
    await action('send')
    assert.equal(await page.evaluate(() => window.copied), '保留尚未发出的想法')
    await $('#draft').focus()
    await appendFile(first, final.subarray(-1))
    await $('#log8').getByText('周一整理资料，周二确认议题，周三发送会议邀请。').waitFor()
    assert.equal(await $('#draft').inputValue(), '保留尚未发出的想法')
    assert.equal(await page.evaluate(() => document.activeElement.id), 'draft')
    assert.equal(await $('.me8').count(), 2)
    assert.equal(await $('.ai8').count(), 2)
    await page.waitForFunction(() => window.widgetWrites?.length === 1)
    assert.equal(
      await page.evaluate(() => window.widgetWrites[0].tasks.items[0].title),
      '复核 下周工作安排',
    )
    await $('.views8 [data-view="flow"]').click()
    assert.equal(await $('.node').count(), 2)
    assert.match(await $('.resultText').innerText(), /确认议题/)
    await $('.node').first().click()
    await action('send')
    assert.match(await page.evaluate(() => window.copied), /^关于第 1 轮，保留/)
    const second = await file('real-id-2', '第二项任务 <img src=x>')
    await $('.proj').nth(1).waitFor()
    assert.equal(await $('h1').innerText(), '下周工作安排')
    assert.equal(await $('img').count(), 0)
    assert.equal(await $('#draft').inputValue(), '保留尚未发出的想法')
    await appendFile(second, frame([{ type: 'session/title', data: { title: '季度预算复核' } }]))
    await $('.proj').filter({ hasText: '季度预算复核' }).waitFor()
    await action('backResult')
    await capture('sync')
    await action('home')
    assert.match(await $('.live-stats').innerText(), /5,175/)
    const original = await $('.live-card').evaluateAll((rows) =>
      rows.map((row) => row.dataset.proj),
    )
    await $('[data-order=tokens]').click()
    assert.match(await $('.live-card').first().innerText(), /3,450/)
    assert.match(await $('.live-card').first().innerText(), /下周工作安排/)
    await $('[data-order=attention]').click()
    assert.equal(await $('[data-order=attention]').getAttribute('aria-pressed'), 'true')
    await $('[data-order=source]').click()
    assert.deepEqual(
      await $('.live-card').evaluateAll((rows) => rows.map((row) => row.dataset.proj)),
      original,
    )
    await $('.live-card').first().click()
    await $('.ai8').waitFor()
    await $('.proj').filter({ hasText: '下周工作安排' }).click()
    await $('.node').nth(1).waitFor()
    await $('.views8 [data-view="detail"]').click()
    await action('search8')
    await $('#threadSearch').fill('确认议题')
    assert.equal(await $('.ai8').count(), 1)
    const before = await readFile(first)
    await action('syncNow')
    await page.waitForTimeout(200)
    assert.equal(await $('#threadSearch').inputValue(), '确认议题')
    await mkdir(join(temp, 'storages'))
    await writeFile(
      join(temp, 'storages', 'workspace.json'),
      JSON.stringify({
        unit: { name: 'workspace', version: 2 },
        global: { archivedSessionIds: ['real-id-1'] },
      }),
    )
    await $('.live-card').waitFor()
    assert.equal(await $('.live-card').count(), 1)
    await action('stopSync')
    await action('confirmDisconnect')
    await $('#plot').waitFor()
    await page.waitForFunction(() => !document.querySelector('#pop .modal'))
    await page.waitForTimeout(100)
    const count = posts.length
    await page.waitForTimeout(1800)
    assert.equal(posts.length, count)
    assert.equal(posts.at(-1), 'api/sessions/end')
    assert.ok(posts.every((name) => ['api/sessions/sync', 'api/sessions/end'].includes(name)))
    assert.ok(
      syncRequests.length > 0 &&
        syncRequests.every((body) => Object.keys(body).sort().join() === 'selected,version'),
    )
    assert.deepEqual(before, await readFile(first))
    assert.equal(await page.evaluate(() => window.widgetWrites.length), 1)
    assert.deepEqual(errors, [])
    console.log(
      'Sync browser passed: opt-in, missing root recovery, real Zstd appends, partial frame, focus, reorder, archive, disconnect.',
    )
  } finally {
    await browser.close()
    await server.shutdown()
    const current = await lstat(temp, { bigint: true })
    if (
      dirname(temp) === parent &&
      basename(temp).startsWith('xiyu-sync-') &&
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
