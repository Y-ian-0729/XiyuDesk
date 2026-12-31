const assert = require('node:assert/strict')
const { once } = require('node:events')
const { chromium } = require('playwright')

// Delayed synthetic SDK to exercise project switches while the first turn is still running.
function fakeRuntime() {
  const turns = []
  let resume
  return {
    turns,
    unblock: () => resume(),
    options: {
      apiKey: 'dummy-local-test-key',
      profile: async () => ({ dispose: async () => {} }),
      client: ({ onEvent, model }) => {
        let cancel
        return {
          async start() {},
          async close() {
            cancel?.(new Error('stopped'))
          },
          async run(id, text) {
            const emit = (type, data = {}, surfaceOp) =>
              onEvent(id, { type, time: Date.now(), data, surfaceOp })
            const index = turns.push({ id, text, model })
            emit('turn/start')
            emit(
              'user/message',
              {
                source: { kind: 'runtime-context' },
                content: [{ type: 'text', text: 'hidden directory' }],
              },
              'append',
            )
            emit(
              'user/message',
              { source: { kind: 'user' }, content: [{ type: 'text', text }] },
              'append',
            )
            emit('step/start')
            if (index === 1 || text === '长时间运行')
              await new Promise((resolve, reject) => {
                resume = resolve
                cancel = reject
              })
            if (text === '模拟鉴权失败') {
              emit('assistant/attempt')
              emit('step/end')
              emit('turn/end', { reason: { kind: 'error' } })
              return
            }
            const answers = [
              '建议以三条步行路线为主线，按清晨、午后和傍晚组织素材。',
              '暗色底图搭配高对比文字，重点标注站点与换乘信息。',
              '清晨从老街出发，午后沿河步行，傍晚到码头看日落。',
            ]
            emit(
              'assistant/message',
              {
                message: {
                  content: [
                    { type: 'text', text: answers[index - 1] || '<img src=x> dummy-local-test-key' },
                  ],
                },
                usage: { inputTokens: index * 1200, outputTokens: index * 310 },
              },
              'append',
            )
            emit('step/end')
            emit('turn/end', { reason: { kind: 'completed' } })
          },
        }
      },
    },
  }
}

async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const { fixture } = await import('./fixtures.js')
  const mock = fakeRuntime()
  const server = createWorkbench({ live: mock.options }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      reducedMotion: 'reduce',
    })
    const errors = []
    page.on('pageerror', (e) => {
      console.error(e)
      errors.push(e.stack)
    })
    page.on('request', (r) => {
      if (!r.url().startsWith(url)) errors.push(r.url())
    })
    page.on('response', (r) => {
      if (r.status() >= 400) console.error(r.url(), r.status())
    })
    page.setDefaultTimeout(5000)
    const $ = (s) => page.locator(s)
    const act = (k) =>
      $('[data-act="' + k + '"]')
        .first()
        .click()
    const project = (i) => $('#side [data-proj="' + i + '"]').click()
    const view = (k) => $('.views8 [data-view="' + k + '"]').click()
    const create = async (name, pro = false) => {
      await act('newLive')
      await $('#live-name').fill(name)
      if (pro) await $('#live-model').selectOption('deepseek-v4-pro')
      await act('createLive')
    }
    const send = async (text) => {
      await $('#draft').fill(text)
      await $('#draft').press('Control+Enter')
    }
    const capture = async (name) => {
      if (process.env.XIYU_CAPTURE) {
        await page.mouse.move(1, 1)
        await page.screenshot({ path: 'docs/' + name + '.png' })
      }
    }
    await page.goto(url)
    await $('.live-welcome').waitFor()
    assert.ok(await $('.group').evaluate((el) => el.offsetHeight < 83))
    await capture('live-welcome')
    await create('城市漫步 · 选题策划')
    await view('flow')
    assert.equal(await $('.node').count(), 0)
    await view('detail')
    assert.equal(mock.turns.length, 0)
    await send('请给我一份城市漫步的选题大纲。')
    await $('#log8').getByText('开始模型步骤').waitFor()
    await $('#draft').fill('记得保留这条草稿')
    assert.ok(await $('#send').isDisabled())
    await create('出行指南 · 视觉设计', true)
    await send('地铁出行图怎么排版？')
    await $('.badge').getByText('已完成').waitFor()
    mock.unblock()
    await $('.proj').first().getByText('已完成').waitFor()
    assert.match(await $('h1').innerText(), /出行指南/)
    assert.match(await $('#log8').innerText(), /高对比/)
    assert.doesNotMatch(await $('#log8').innerText(), /hidden directory|步行路线/)
    await project(0)
    assert.equal(await $('#draft').inputValue(), '记得保留这条草稿')
    await view('flow')
    assert.match(await $('.resultText').innerText(), /步行路线/)
    await $('.node').first().click()
    await send('请为每一段选一个地点。')
    await $('.badge').getByText('已完成').waitFor()
    assert.equal(await $('.node').count(), 2)
    assert.match(await $('.resultText').innerText(), /码头/)
    assert.match(await $('.live-node').last().innerText(), /4,530 Token/)
    await capture('live-flow')
    await view('detail')
    assert.equal(await $('.me8').count(), 2)
    assert.equal(await $('.ai8').count(), 2)
    await capture('live-detail')
    assert.match(await $('#log8').innerText(), /关于第 1 轮/)
    assert.equal(mock.turns[0].id, mock.turns[2].id)
    assert.notEqual(mock.turns[0].id, mock.turns[1].id)
    assert.equal(mock.turns[1].model, 'deepseek-v4-pro')
    await act('home')
    assert.match(await $('.live-stats').innerText(), /9,060/)
    await capture('live')
    await $('#import-log').setInputFiles([
      { name: 'offline.jsonl', mimeType: 'application/octet-stream', buffer: Buffer.from(fixture()) },
    ])
    await $('.archive-row').click()
    await send('本地备注')
    assert.equal(mock.turns.length, 3)
    await act('goLive')
    await project(0)
    await send('模拟鉴权失败')
    await $('.badge').getByText('执行失败').waitFor()
    assert.match(await $('#log8').innerText(), /密钥/)
    await send('再试一次')
    await $('.badge').getByText('已完成').waitFor()
    assert.equal(await $('img').count(), 0)
    assert.doesNotMatch(await $('#log8').innerText(), /dummy-local-test-key/)
    await view('flow')
    await send('第五轮 <img src=x>')
    await $('.badge').getByText('已完成').waitFor()
    assert.equal(await $('.node').count(), 4)
    assert.match(await $('.node').first().innerText(), /第 2 轮/)
    assert.equal(await $('img').count(), 0)
    await $('.node').first().click()
    await $('[data-jumpstep="0"]').click()
    assert.equal(await $('.me8').count(), 5)
    await act('backResult')
    await send('长时间运行')
    await $('.badge').getByText('执行中').waitFor()
    await act('stopLive')
    await act('confirmStop')
    assert.ok(await $('#draft').isDisabled())
    assert.match(await $('#log8').innerText(), /已中止/)
    await act('goSample')
    assert.equal(await $('.proj').count(), 4)
    await page.reload()
    await $('.live-welcome').waitFor()
    assert.deepEqual(errors, [])
    console.log(
      'Live browser passed: delayed turns, models, draft retention, flow, usage, offline isolation, errors, redaction and cancellation.',
    )
  } finally {
    await browser.close()
    await server.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
