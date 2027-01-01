import { chromium } from 'playwright'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { generateKeyPairSync } from 'node:crypto'

const portable = process.argv[2]
const base = resolve(portable || '.')
const load = (name) => import(pathToFileURL(join(base, 'server', name + '.js')))
const temp = mkdtempSync(join(tmpdir(), 'xiyu-single-'))
process.env.LOCALAPPDATA = temp
delete process.env.XIYU_COMPONENT_URL
const { componentFiles: files, externalFiles } = await load('component-files')
async function makeStore() {
  if (portable) {
    const { released, releaseStore, storeFor } = await load('component-host')
    assert(released)
    for (const file of externalFiles) assert(!existsSync(join(base, 'web', file)), file)
    const config = releaseStore('browser')
    assert(config.root.startsWith(temp))
    assert(existsSync(join(config.source, 'catalog.json')))
    console.log(
      'Portable checked',
      externalFiles.size,
      'external files absent, signed offline catalog detected.',
    )
    return storeFor(config)
  }
  const { buildCatalog, createComponentStore } = await load('component-store')
  const keys = generateKeyPairSync('ed25519')
  const source = join(temp, 'source')
  await buildCatalog({ dir: source, files, web: join(base, 'web'), version: '1.0.0', ...keys })
  return createComponentStore({
    root: join(temp, 'installed'),
    source,
    files,
    publicKey: keys.publicKey,
  })
}
const expected = {
  sessions: '#pop .modal',
  archive: '#pop .modal',
  focus: '.focus-editor[open]',
  translation: '[data-tutor-translate]',
  apps: '#shelf',
  dock: '#shelf',
  organizer: '#pop .modal',
  music: '#music-player',
  wallpaper: 'body.watching',
  designer: '#board-tools',
  scenes: '[data-scene-command=add]',
  studio: '#rule-studio[open]',
  software: '#rule-studio[open] [data-new]',
  market: '#theme-market .market-card',
  extensions: '#theme-market [data-market=install]',
  crossScreen: '[data-enable=crossScreen]',
}
let http, browser
try {
  const store = await makeStore()
  const { createWorkbench } = await load('http')
  http = createWorkbench({ packs: 'web', componentStore: store }).listen(0, '127.0.0.1')
  await once(http, 'listening')
  const origin = 'http://127.0.0.1:' + http.address().port + '/'
  browser = await chromium.launch()
  const issues = []
  const page = await browser.newPage({
    viewport: { width: 1280, height: 760 },
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(7000)
  page.on('request', (r) => {
    if (!r.url().startsWith(origin)) issues.push(r.url())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) issues.push([r.status(), r.url()])
  })
  page.on('pageerror', (err) => issues.push(err.message))
  for (const id of Object.keys(files)) {
    await page.goto(origin)
    await page.click('#packs-open')
    await page.click('#pack-center [data-toggle=' + id + ']:enabled')
    const trigger = page.locator('#pack-center [data-open=' + id + ']:enabled')
    const card = { moyi: 'moyiWrite', kmp: 'kmpCards', explain: 'kmpAsk' }[id] || id
    try {
      await trigger.click()
      assert.deepEqual(Object.keys((await store.status()).installed), [id])
      if (id === 'wallpaper') await page.waitForSelector('body.watching', { state: 'attached' })
      else
        await page.waitForSelector(
          expected[id] ||
            '#utility-peek[open] #widget-' +
              card +
              ' :is(button,input,textarea,.resource-graph,select,form,section,h3,.rs-cap,div):visible',
        )
      await page.waitForLoadState('load')
      assert.deepEqual(issues, [])
    } catch (e) {
      console.error(
        'FAIL',
        id,
        issues,
        await page
          .locator('#pack-center [role=status],#utility-peek[open] .peek-scene,#pop')
          .allTextContents(),
      )
      throw e
    }
    await page.goto('about:blank')
    const { revision } = await store.status()
    await store.change({ id, action: 'remove', revision })
  }
  assert.deepEqual(issues, [])
  console.log(
    'Independent signed installs and launches passed for',
    Object.keys(files).length,
    'components.',
  )
} finally {
  await browser?.close()
  await http?.shutdown()
  rmSync(temp, { recursive: true, force: true })
}
