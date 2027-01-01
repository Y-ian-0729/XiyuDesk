// No workbench startup or real bridges. Mount each feature in the same page,
// then verify repeated teardown without relying on a reload.
const { chromium } = require('playwright')
const { once } = require('node:events')
const assert = require('node:assert/strict')
async function run() {
  const { createWorkbench } = await import('../server/http.js')
  const host = createWorkbench().listen(0, '127.0.0.1')
  await once(host, 'listening')
  const base = 'http://127.0.0.1:' + host.address().port + '/'
  const browser = await chromium.launch()
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN' })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(base) && !r.url().startsWith('blob:' + base)) errors.push(r.url())
    })
    await p.route(base + 'app.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: '' }),
    )
    await p.goto(base)
    const result = await p.evaluate(async () => {
      const [
        music,
        { createFocus },
        { createDesktop },
        { createBackdrop },
        { createStudio },
        { selectionTools },
        { publish },
        { mediaStore },
      ] = await Promise.all(
        [
          'music',
          'focus',
          'applications',
          'ambient',
          'studio-host',
          'selection',
          'work-events',
          'media',
        ].map((name) => import('./' + name + '.js')),
      )
      const $ = (s) => document.querySelector(s),
        noop = () => {},
        icon = () => '',
        check = (ok, name) => {
          if (!ok) throw Error(name)
        }
      const sleep = (duration) => new Promise((resolve) => setTimeout(resolve, duration))
      const modal = (title, html) => ($('#pop').innerHTML = html)
      $('#foot').innerHTML =
        '<span class="demo"></span><div id="dock"></div><div id="miniMusic"></div>'
      $('#mast').innerHTML = '<div id="lookup"></div><div id="desk-date"></div>'
      $('#side').innerHTML = '<div id="focus-widget"></div>'
      const oldAudio = Audio,
        all = []
      window.Audio = function () {
        const a = new oldAudio()
        all.push(a)
        return a
      }
      const bus = new EventTarget()
      window.chrome ??= {}
      window.chrome.webview = bus
      // Generate a silent 8-bit PCM fixture in memory.
      const name = 'lifetime.wav'
      const arr = new Uint8Array(80000 + 44)
      arr.fill(128, 44)
      const data = new DataView(arr.buffer)
      for (const [pos, s] of [
        [0, 'RIFF'],
        [8, 'WAVEfmt '],
        [36, 'data'],
      ])
        arr.set(new TextEncoder().encode(s), pos)
      for (const [pos, n] of [
        [4, arr.length - 8],
        [16, 16],
        [24, 8000],
        [28, 8000],
        [40, arr.length - 44],
      ])
        data.setUint32(pos, n, true)
      for (const [pos, n] of [
        [20, 1],
        [22, 1],
        [32, 1],
        [34, 8],
      ])
        data.setUint16(pos, n, true)
      const file = new File([arr], name, { type: 'audio/wav' })
      const notify = []
      localStorage.setItem(
        'xiyu.studio.v1',
        JSON.stringify({
          version: 1,
          rules: [
            {
              id: 'a',
              trigger: 'daily',
              at: '06:00',
              action: 'notify',
              value: 'tick',
              enabled: true,
            },
            { id: 'b', trigger: 'project.done', action: 'notify', value: 'notice', enabled: true },
          ],
          bindings: { qq: { kind: 'player', name: 'QQ', source: 'qq' } },
          paused: false,
        }),
      )
      let ticks = 0
      const previousSet = window.setInterval,
        previousClear = window.clearInterval,
        live = new Set()
      window.setInterval = (fn, ms, ...args) => {
        const i = previousSet(fn, ms, ...args)
        if (ms === 15000) live.add(i)
        return i
      }
      window.clearInterval = (i) => {
        live.delete(i)
        previousClear(i)
      }
      for (let i = 0; i < 3; i++) {
        const d = createDesktop({
          modal,
          notify: noop,
          dismiss: () => $('#pop').replaceChildren(),
          icon,
          mark: icon,
          esc: String,
          redraw: noop,
          onTool: noop,
          organize: noop,
        })
        await d.start()
        $('#dock').innerHTML = d.dockHTML()
        const scene = createBackdrop({
          native: true,
          load: async () => 'auto',
          save: async () => {},
          jump: noop,
        })
        scene.footer()
        scene.open()
        check(document.body.classList.contains('watching'), 'open wallpaper')
        scene.dispose()
        scene.dispose()
        check(
          !document.body.classList.contains('watching') &&
            !$('#desktop').inert &&
            !$('#ambient').childElementCount,
          'wallpaper clean',
        )
        bus.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'xiyu.motion', paused: false, saver: false },
          }),
        )
        const drop = selectionTools({ writeDiary: noop, makeCard: noop, explain: noop }, icon)
        check(document.querySelectorAll('.clip-tools').length === 1, 'selector')
        drop()
        drop()
        check(!$('.clip-tools'), 'selector clean')
        const focus = createFocus({ icon, notify: noop, save: () => ticks++ })
        focus.mount()
        focus.toggle()
        focus.editRound()
        focus.dispose()
        focus.dispose()
        focus.toggle()
        check(!$('.focus-panel') && !$('dialog[open]'), 'focus clean')
        const studio = await createStudio({
          icon,
          esc: String,
          notify: (text) => notify.push(text),
          desktop: d,
          prefs: {},
          getCanvas: () => ({ utilities: () => [], peek: { showing: false } }),
        })
        studio.start()
        studio.start()
        check(live.size === 1, 'one schedule')
        publish('project.done', { key: 'test' + i })
        await sleep(20)
        const card = document.createElement('article')
        studio.software.sync(new Map([['qq', { node: card }]]), () => true, false)
        check(card.childElementCount === 1, 'software')
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', altKey: true }))
        check($('#rule-studio')?.open, 'shortcut active')
        await studio.dispose()
        await studio.dispose()
        publish('project.done', { key: 'after' + i })
        await sleep(20)
        check(!$('#rule-studio') && !card.childElementCount && !live.size, 'studio clean')
        check(notify.length === i + 1, 'stale event ' + JSON.stringify(notify))
        d.dispose()
        d.dispose()
        $('#dock').dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 2 }))
        await sleep(30)
        check(!$('#dock').hasAttribute('data-aiming'), 'old listener')
        music.configureMusic({ volume: 0, playback: 'order' }, noop, noop)
        music.mountPlayer($('#miniMusic'), icon, noop)
        music.openMusic(modal)
        for (let n = 0; n < 200 && $('.music-hint').textContent.includes('恢复'); n++)
          await sleep(25)
        check(!$('.music-hint').textContent.includes('恢复'), 'music restore timeout')
        if (!i) {
          const input = $('#music-player input[type=file]'),
            transfer = new DataTransfer()
          transfer.items.add(file)
          input.files = transfer.files
          input.dispatchEvent(new Event('change'))
        }
        const current = all.at(-1)
        for (let n = 0; n < 160 && current.readyState < 2; n++) await sleep(35)
        check(current.readyState >= 2, 'audio loaded')
        if (i)
          check(
            Math.abs(current.currentTime - (i + 1)) < 0.3,
            'audio restore ' + current.currentTime + ' at ' + i,
          )
        await music.localPlayback('play')
        check(!current.paused, 'playing before teardown')
        current.currentTime = i + 2
        // A rejected save keeps a recoverable queue. The second attempt must
        // release the URL only after the new checkpoint has reached IndexedDB.
        if (!i) {
          const write = mediaStore.write
          mediaStore.write = async () => {
            throw Error('disk')
          }
          const failed = await music.dispose().then(
            () => false,
            () => true,
          )
          check(failed && music.musicPending() && current.src, 'failed checkpoint retained')
          mediaStore.write = write
        }
        await Promise.all([music.dispose(), music.dispose()])
        check(
          current.paused &&
            !current.src &&
            !$('#music-player') &&
            !$('#miniMusic').childElementCount,
          'music clean',
        )
        check(!music.musicPending(), 'clean pending')
        check((await mediaStore.read('music')).position === i + 2, 'music checkpoint')
      }
      return { ticks, notices: notify.length, audio: all.length }
    })
    assert.deepEqual(errors, [])
    assert.deepEqual(result, { ticks: 3, notices: 3, audio: 3 })
    console.log('Lifecycle passed', result)
  } finally {
    await browser.close()
    await host.shutdown()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
