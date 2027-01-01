const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { readFile } = require('node:fs/promises')
async function main() {
  const { createWorkbench } = await import('../server/http.js')
  const app = createWorkbench().listen(0, '127.0.0.1')
  await once(app, 'listening')
  const base = 'http://127.0.0.1:' + app.address().port + '/'
  const browser = await chromium.launch()
  try {
    const p = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
      acceptDownloads: true,
    })
    p.setDefaultTimeout(4500)
    const errors = []
    p.on('pageerror', (err) => errors.push(err.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(base) || r.method() !== 'GET') errors.push(r.url())
    })
    const $ = (s) => p.locator(s).first(),
      click = (s) => $(s).click()
    const act = (s) => click('.my-modal [data-my=' + s + ']')
    const read = () => p.evaluate(() => JSON.parse(localStorage.getItem('xiyu.moyi.v1')).entries)
    const write = '#widget-moyiWrite ',
      dialog = '.my-modal',
      save = dialog + ' [type=submit]'
    await p.goto(base)
    await click('#widgets-open')
    for (const selector of [
      '[data-toggle=moyiWrite]',
      '[data-toggle=moyiMood]',
      '[data-toggle=moyiReview]',
    ])
      await click(selector)
    await click('[data-cmd=save]')
    await click(write + '[data-mood=happy]')
    assert.equal(await $(dialog + ' [data-mood=happy]').getAttribute('aria-pressed'), 'true')
    const today = await $(dialog + ' input[type=date]').inputValue()
    await $(dialog + ' textarea').fill('今天试着做了一枚书签')
    await $(dialog + ' .my-title').fill('日光、手作与书')
    await $(dialog + ' select').selectOption('sunny')
    await $(dialog + ' .my-tags').fill('手作，书')
    await p.keyboard.press('Escape')
    await click(write + '[data-my=new]')
    assert.equal(await $(dialog + ' textarea').inputValue(), '今天试着做了一枚书签')
    await click(save)
    const first = (await read())[0]
    assert.equal(first.mood, 'happy')
    assert.equal(first.weather, 'sunny')
    assert.deepEqual(first.tags, ['手作', '书'])
    assert.equal(await $('.my-ring b').textContent(), '1')
    assert.equal(await $('.my-grid button[aria-current] i').count(), 1)
    await p.reload()
    await $(write + '.my-panel').waitFor()
    assert.doesNotMatch(await $('#utilities').innerText(), /书签|手作/)
    await click('.my-grid [aria-current]')
    await click('.my-list button')
    await $(dialog + ' textarea').fill('山海与月亮')
    await p.keyboard.press('Control+Enter')
    assert.equal((await read())[0].text, '山海与月亮')
    await click('.my-review [data-my=year]')
    assert.equal(await p.locator('.my-bars button:enabled').count(), 1)
    await act('close')
    const backup = {
      version: 2,
      data: {
        users: [{ id: 'home-u', email: 'private@example.invalid' }, { id: 'other' }],
        diaries: [
          {
            id: 'd1',
            userId: 'home-u',
            type: 'text',
            title: '<img src=x onerror=alert(1)>',
            mood: 'calm',
            createdAt: today + 'T05:00:00.034',
            content: JSON.stringify([{ insert: '测试副本' }, { insert: { image: 'skipped' } }]),
            videoPath: 'private-path',
          },
          { id: 'd2', userId: 'other', type: 'text', title: '不同账号', createdAt: today },
        ],
      },
    }
    const loadFile = async () => {
      await $(dialog + ' input[type=file]').setInputFiles({
        name: 'moyi.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(backup)),
      })
      await $(dialog + ' select').selectOption('home-u')
    }
    await click(write + '[data-my=import]')
    await loadFile()
    assert.equal(await p.locator('.my-pick label').count(), 1)
    assert.equal(await p.locator('.my-pick img').count(), 0)
    assert.equal((await read()).length, 1)
    await act('select')
    await act('commit')
    const records = await read()
    assert.equal(records.length, 2)
    assert.equal(records[1].text, '测试副本')
    assert.doesNotMatch(JSON.stringify(records), /home-u|private|skipped|不同账号/)
    assert.doesNotMatch(
      await p.evaluate(() => localStorage.getItem('xiyu.workspace.v1')),
      /山海|手作|副本/,
    )
    await click(write + '[data-my=import]')
    await loadFile()
    assert.equal(await p.locator('.my-pick label').count(), 0)
    await act('back')
    await act('export')
    await loadFile()
    await act('select')
    const [download] = await Promise.all([p.waitForEvent('download'), act('commit')])
    const out = JSON.parse(await readFile(await download.path(), 'utf8'))
    assert.equal(out.version, 2)
    assert.equal(out.data.diaries.length, 2)
    assert.ok(
      out.data.diaries.every((d) => d.userId === 'home-u' && d.id !== 'd1' && d.id !== first.id),
    )
    await click(write + '[data-my=browse]')
    await $(dialog + ' input[type=search]').fill('测试副本')
    await click('.my-list button')
    await act('remove')
    await act('remove')
    assert.equal((await read()).length, 1)
    await act('close')
    assert.deepEqual(errors, [])
    console.log(
      'Moyi diary, calendar, annual review, private backup import, export and persistence passed',
    )
  } finally {
    await browser.close()
    app.close()
  }
}
main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
