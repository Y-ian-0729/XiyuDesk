const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')

// Use separate in-memory profiles on one local origin, like independent
// WebViews sharing a host. Only the hardware and persistence are simulated.
const harness = `<!doctype html><meta charset=utf-8>
<link rel="stylesheet" href="./components.css">
<style>body{font:15px sans-serif;background:#112233;color:white}button{cursor:pointer}</style>
<button id="open">测试面板</button><input id="draft">
<dialog id="components-center"><button id="components-close">关闭</button>
<button data-enable="link" aria-pressed="false">联动</button><button data-enable="bundle" aria-pressed="false">备份</button>
<div data-component-panel="link"></div><div data-component-panel="bundle"></div></dialog>
<link rel="stylesheet" href="./screen-bundle.css">
<script type="module">
 import { workspace,presets } from './workspace.js'
 import { sceneWorkspace } from './scenes.js'
 import { mount as link } from './scene-link.js'
 import { mount as bundle } from './screen-bundle.js'
 const label=location.search.slice(1)
 const profiles=structuredClone(presets)
 profiles[0].palette=label==='a'?'gold':'rose'
 profiles[0].frames.home={usage:[400,500,1400,1200],app0:[0,1200,1600,1600],ext0:[2200,200,1200,2100]}
 profiles[0].forms.home={usage:{rotate:label==='a'?30:10},app0:{opacity:80}}
 const data={version:2,profiles,active:0,snippets:[{title:'private',text:'localonly'}]}
 const notify=text=>window.note=text
 const base=await workspace({read:()=>JSON.stringify(data),write:v=>{window.stored=JSON.parse(v);return true}},notify)
 base.describe=()=>({epoch:1,name:'Display '+label,leader:label==='a',multi:true,details:'多屏'})
 const apply=()=>window.applied++
 const prefs=sceneWorkspace(base,{context:()=>({now:new Date()}),busy:()=>false,apply,notify})
 const center=document.querySelector('#components-center')
 document.querySelector('#components-close').onclick=()=>center.close()
 for(const [key,mount] of Object.entries({link,bundle})){
   const el=document.querySelector('[data-enable='+key+']')
   const panel=document.querySelector('[data-component-panel='+key+']')
   let stop
   el.onclick=()=>{
     if(stop){stop();stop=null}
     else stop=mount({id:key,prefs,getCanvas:()=>({editing:window.editing}),notify,apply,panel})
     el.setAttribute('aria-pressed',String(!!stop))
     prefs.update({minutes:40})
   }
 }
 window.prefs=prefs
 window.applied=0
 window.events=0
 window.addEventListener('xiyu:scene-changed',()=>window.events++)
 window.switchTo=slot=>prefs.update({active:slot})
 window.automatic=slot=>dispatchEvent(new CustomEvent('xiyu:scene-changed',{detail:{slot,automatic:true}}))
 document.querySelector('#open').onclick=()=>center.showModal()
 document.body.dataset.ready='true'
</script>`
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const server = createWorkbench().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const b = await chromium.launch()
  const context = await b.newContext({ locale: 'zh-CN', viewport: { width: 1420, height: 880 } })
  const errors = []
  const connect = async (key) => {
    const page = await context.newPage()
    page.setDefaultTimeout(6500)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!r.url().startsWith(url) || r.method() !== 'GET') errors.push(r.url())
    })
    await page.route(url + 'component-test?' + key, (r) =>
      r.fulfill({ contentType: 'text/html; charset=utf-8', body: harness }),
    )
    await page.goto(url + 'component-test?' + key)
    await page.waitForSelector('[data-ready=true]')
    await page.click('#open')
    return page
  }
  const toggle = async (page, key, on = true) => {
    const sel = '[data-enable=' + key + ']'
    await page.click(sel)
    await page.waitForSelector(sel + '[aria-pressed=' + on + ']:enabled')
  }
  const slot = (p, n) => p.waitForFunction((n) => window.prefs.state.active === n, n)
  const active = (p) => p.evaluate(() => window.prefs.state.active)
  const palette = (p) => p.evaluate(() => window.prefs.current(0).palette)
  try {
    const [a, c, dormant] = await Promise.all(['a', 'b', 'c'].map(connect))
    await toggle(a, 'link')
    await toggle(c, 'link')
    await a.selectOption('[data-link-direction]', 'both')
    await c.selectOption('[data-link-direction]', 'both')
    await a.waitForFunction(() =>
      document.querySelector('[data-link-count]').textContent.includes('1 个'),
    )
    await a.evaluate(() => switchTo(2))
    await slot(c, 2)
    assert.equal(await active(dormant), 0)
    assert.equal(await c.evaluate(() => window.stored.active), 0)
    assert.equal(await c.evaluate(() => window.events), 0)
    await c.evaluate(() => (window.editing = true))
    await a.evaluate(() => switchTo(1))
    await c.waitForFunction(() =>
      document.querySelector('[data-link-status]').textContent.includes('编辑'),
    )
    assert.equal(await active(c), 2)
    await c.evaluate(() => (window.editing = false))
    await slot(c, 1)
    await c.uncheck('[data-link-auto]')
    await a.evaluate(() => automatic(0))
    await c.waitForTimeout(170)
    assert.equal(await active(c), 1)
    await c.check('[data-link-auto]')
    await a.evaluate(() => automatic(0))
    await slot(c, 0)
    await c.selectOption('[data-link-direction]', 'send')
    await a.evaluate(() => switchTo(2))
    await c.waitForTimeout(150)
    assert.equal(await active(c), 0)
    await c.selectOption('[data-link-direction]', 'both')
    await c.click('#components-close')
    await c.fill('#draft', '未发送的本地草稿')
    await a.evaluate(() => switchTo(1))
    await c.waitForTimeout(160)
    assert.equal(await active(c), 0)
    await c.locator('#draft').blur()
    await slot(c, 1)
    assert.equal(await c.inputValue('#draft'), '未发送的本地草稿')
    await c.click('#open')
    await toggle(c, 'link', false)
    await a.waitForFunction(() =>
      document.querySelector('[data-link-count]').textContent.includes('0 个'),
    )
    await a.evaluate(() => switchTo(2))
    await c.waitForTimeout(180)
    assert.equal(await active(c), 1)
    await toggle(a, 'link', false)
    await toggle(a, 'bundle')
    await toggle(c, 'bundle')
    const action = (k) => a.locator('[data-bundle-action=' + k + ']')
    const status = (msg) =>
      a.waitForFunction(
        (t) => document.querySelector('[data-bundle-status]').textContent.includes(t),
        msg,
      )
    const rows = a.locator('[data-bundle-map] select')
    const set = async (i, target) => {
      await rows.nth(i).selectOption({ index: target })
    }
    const restore = async () => {
      await action('restore').click()
      await action('restore').click()
    }
    await action('collect').click()
    await status('已备份 2 屏')
    assert.equal(await rows.count(), 2)
    const code = a.locator('.screen-set textarea')
    const text = await code.inputValue()
    assert.equal(JSON.parse(text).screens.length, 2)
    assert.doesNotMatch(text, /private|localonly|Display|app0|ext0|features/)
    const download = a.waitForEvent('download')
    await action('download').click()
    assert.ok((await download).suggestedFilename().endsWith('.json'))
    await set(0, 2)
    await set(1, 2)
    assert.ok(await action('restore').isDisabled())
    await set(1, 0)
    await c.evaluate(() => (window.editing = true))
    await restore()
    await status('正在编辑')
    assert.equal(await palette(c), 'rose')
    await c.evaluate(() => (window.editing = false))
    await action('preview').click()
    await status('已读取 2 屏')
    await set(0, 2)
    await set(1, 1)
    if (process.env.XIYU_CAPTURE) await a.screenshot({ path: 'artifacts/ui21/screen-bundle.png' })
    await restore()
    await status('已恢复 2 / 2')
    assert.equal(await palette(a), 'rose')
    assert.equal(await palette(c), 'gold')
    assert.equal(await c.evaluate(() => window.stored.minutes), 40)
    assert.equal(await c.evaluate(() => window.stored.profiles[0].forms.home.app0.opacity), 80)
    assert.equal(await c.evaluate(() => window.stored.snippets[0].text), 'localonly')
    assert.equal(await c.evaluate(() => window.stored.profiles[0].forms.home.usage.rotate), 30)
    assert.equal(await active(c), 2)
    await action('undo').click()
    await status('已撤销 2 / 2')
    assert.equal(await palette(a), 'gold')
    assert.equal(await palette(c), 'rose')
    await code.fill('{"version":200}')
    await action('preview').click()
    await status('无法识别')
    assert.equal(await rows.count(), 0)
    await toggle(c, 'bundle', false)
    await action('collect').click()
    await status('已备份 1 屏')
    assert.equal(await rows.count(), 1)
    await toggle(a, 'bundle', false)
    assert.deepEqual(errors, [])
    console.log(
      'Linked scenes and multi-screen backups passed. Three windows, opt-in, no echo, editing guards, pause during text input, mapping, private slots, restore, undo and disposal.',
    )
  } catch (e) {
    console.error(errors)
    throw e
  } finally {
    await b.close()
    await server.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
