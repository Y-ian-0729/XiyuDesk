// Restart an isolated browser profile and a desktop-like server with a fresh
// port and ticket. Only a temporary file containing PCM silence is used here.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { randomBytes } = require('node:crypto')
const { once } = require('node:events')
const { mkdtemp, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

function silence() {
  const bytes = Buffer.alloc(44 + 8000 * 12, 128)
  bytes.fill(0, 0, 44)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(8000, 28)
  bytes.writeUInt16LE(1, 32)
  bytes.writeUInt16LE(8, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

async function exercise(native) {
  const { createWorkbench } = await import('../server/http.js')
  const dir = await mkdtemp(join(tmpdir(), 'xiyu-media-browser-'))
  const path = join(dir, '声音测试.wav')
  const servers = []
  const issues = []
  let browser
  async function open(restart) {
    const token = randomBytes(32).toString('hex')
    const desktopToken = randomBytes(32).toString('hex')
    // Desktop processes are ephemeral. A regular browser preview reuses a URL.
    if (!restart || native) {
      const options = native
        ? {
            desktopToken,
            media: { root: join(dir, 'settings', 'media-v1'), token },
          }
        : {}
      const server = createWorkbench(options).listen(0, '127.0.0.1')
      servers.push(server)
      await once(server, 'listening')
    }
    const origin = 'http://127.0.0.1:' + servers.at(-1).address().port
    browser = await chromium.launchPersistentContext(join(dir, 'profile'))
    const page = browser.pages()[0]
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => issues.push(e.message))
    page.on('request', (r) => {
      if (
        !r.url().startsWith(origin + '/') ||
        (r.method() !== 'GET' && (!native || r.url() !== origin + '/api/media'))
      )
        issues.push(r.url())
    })
    if (native)
      await page.addInitScript(
        ({ token, desktopToken }) => {
          window.chrome ??= {}
          const events = new EventTarget()
          window.chrome.webview = {
            addEventListener: (name, fn) => events.addEventListener(name, fn),
            postMessage: ({ id, method, ticket }) => {
              if (ticket !== desktopToken || method !== 'sessions.connect')
                throw new Error('Unexpected request')
              events.dispatchEvent(new MessageEvent('message', { data: { id, result: token } }))
            },
          }
        },
        { token, desktopToken },
      )
    // Keep the real server CSP and assets. Exercise only the storage module.
    await page.route(origin + '/app.js', (r) =>
      r.fulfill({ contentType: 'text/javascript', body: '' }),
    )
    await page.goto(origin)
    await page.evaluate(async () => {
      const { mediaStore } = await import('./media.js')
      window.media = mediaStore
      const field = document.createElement('input')
      field.id = 'media-test'
      field.type = 'file'
      document.body.append(field)
    })
    return page
  }
  try {
    await writeFile(path, silence())
    const first = await open(false)
    await first.locator('#media-test').setInputFiles(path)
    const ids = await first.evaluate(async () => {
      if ((await media.read('music')) !== null) throw new Error('Fixture not empty')
      const file = document.querySelector('#media-test').files[0]
      const image = new File(
        [
          Uint8Array.from(
            atob(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            ),
            (c) => c.charCodeAt(0),
          ),
        ],
        'wallpaper.png',
        { type: 'image/png' },
      )
      function item(file) {
        return { id: crypto.randomUUID(), file, name: file.name, type: file.type, size: file.size }
      }
      const a = item(file),
        b = { ...item(file), name: '第二首.wav' },
        picture = item(image)
      const meta = ({ id, name, type, size }) => ({ id, name, type, size })
      await Promise.all([
        media.write('music', { files: [a, b], index: 1, position: 0 }),
        media.write('music', { files: [meta(b), meta(a)], index: 1, position: 4.5 }),
        media.write('wall2', { files: [picture] }),
      ])
      return [a.id, b.id, picture.id]
    })
    await browser.close()
    browser = null
    await rm(path)
    const second = await open(true)
    if (native) {
      assert.notEqual(servers[0].address().port, servers[1].address().port)
      await servers.shift().shutdown()
    }
    if (native) {
      const read = second.waitForResponse((res) => res.url().includes('/api/media/audio/'))
      const played = await second.evaluate(async () => {
        const list = await media.read('music')
        const playback = await media.playback(list.files[0])
        const audio = new Audio()
        audio.preload = 'metadata'
        const done = new Promise((resolve, reject) => {
          audio.onloadedmetadata = () => {
            audio.currentTime = 7
          }
          audio.onseeked = () => resolve([audio.duration, audio.currentTime])
          audio.onerror = () => reject(Error('audio stream failed'))
          setTimeout(() => reject(Error('audio seek timed out')), 5000)
        })
        audio.src = playback.url
        try {
          return await done
        } finally {
          audio.removeAttribute('src')
          audio.load()
          playback.release()
        }
      })
      assert.deepEqual(played, [12, 7])
      assert.equal((await read).status(), 206)
      // A newly signed music component can also run on a pre-range desktop.
      // No stream is requested when the older host omits the capability.
      assert.equal(
        await second.evaluate(async () => {
          document.querySelector('meta[name="xiyu-media"]').removeAttribute('data-audio')
          const { mediaStore } = await import('./media.js?legacy')
          const list = await mediaStore.read('music')
          const playback = await mediaStore.playback(list.files[0])
          playback.release()
          return playback.url.startsWith('blob:' + location.origin + '/')
        }),
        true,
      )
    }
    const state = await second.evaluate(async () => {
      const sound = await media.read('music')
      const wallpaper = await media.read('wall2')
      const a = await media.file('music', sound.files[1].id)
      const b = await media.file('wall2', wallpaper.files[0].id)
      const raw = new Uint8Array(await a.arrayBuffer())
      const decoded = await createImageBitmap(b)
      const width = decoded.width
      decoded.close()
      const list = {
        ids: [sound.files[1].id, sound.files[0].id, wallpaper.files[0].id],
        name: a.name,
        size: a.size,
        last: raw.at(-1),
        width,
        position: sound.position,
        index: sound.index,
      }
      await media.write('music', { files: [] })
      await media.write('wall2', { files: [] })
      return list
    })
    assert.deepEqual(state, {
      ids,
      name: '声音测试.wav',
      size: silence().length,
      last: 128,
      width: 1,
      position: 4.5,
      index: 1,
    })
    assert.deepEqual(
      await second.evaluate(async () => Promise.all(['music', 'wall2'].map((k) => media.read(k)))),
      [null, null],
    )
    assert.deepEqual(issues, [])
  } finally {
    if (browser) await browser.close()
    for (const server of servers) await server.shutdown()
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}
async function run() {
  await exercise(false)
  await exercise(true)
  console.log(
    'Media browser passed: persistent IndexedDB, native port and token rotation, original removed, reorder, paused position, wallpaper and clearing.',
  )
}

run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
