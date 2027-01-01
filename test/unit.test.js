import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { fixture, archive } from './fixtures.js'
import { eventProjection, parseSession, projectEvents } from '../web/sessions.js'
import { readExport } from '../web/archive.js'
import { addFiles, emptyLibrary } from '../web/library.js'
import { createWorkbench } from '../server/http.js'
import plugin from '../server/plugin.js'

test('visible events only, numeric tool IDs and reported usage', () => {
  const parsed = parseSession(fixture())
  assert.equal(parsed.title, '整理晨会笔记')
  assert.equal(parsed.done, 1)
  assert.equal(parsed.max, 1)
  assert.equal(parsed.calls, 1)
  assert.deepEqual(parsed.usage, { input: 1600, output: 125 })
  assert.ok(parsed.events.some((e) => e[3] === 'read_notes 返回' && e[5] === '准备资料'))
  assert.ok(!JSON.stringify(parsed).includes('invisible'))
})
test('short graph keeps older turns in the transcript and does not infer missing usage', () => {
  const lines = fixture().split('\n').map(JSON.parse)
  const body = lines.slice(2)
  for (const { data } of body) delete data.usage
  const parsed = parseSession(
    [...lines.slice(0, 2), ...Array(6).fill(body).flat()].map((o) => JSON.stringify(o)).join('\n'),
  )
  assert.equal(parsed.max, 6)
  assert.equal(parsed.nodes.length, 4)
  assert.equal(parsed.events.filter((x) => x[1] === 'me').length, 6)
  assert.equal(parsed.usage, null)
  assert.equal(parsed.events[0][2], -1)
})
test('streaming catalog matches full counters without retaining turns or transcript rows', () => {
  const input = fixture().split('\n').slice(2).map(JSON.parse)
  const events = Array.from({ length: 10 }, () => input).flat()
  events.push({ type: 'turn/end', data: { reason: { kind: 'aborted' } } })
  const catalog = eventProjection(false, 20000, false)
  for (const row of events) catalog.push(row)
  const full = projectEvents(events)
  assert.equal(full.done, 9)
  assert.equal(full.title, '请列出下周的工作。')
  assert.deepEqual(
    full.rounds.map((turn) => turn.number),
    [7, 8, 9, 10],
  )
  assert.deepEqual(catalog.finish(), {
    ...full,
    nodes: [],
    rounds: [],
    events: [],
    summary: '尚未收到可展示的助手回复。',
  })
  const limited = eventProjection(false, 1, false)
  limited.push(input[0])
  assert.throws(() => limited.push(input[1]), /最多显示/)
})
test('incremental live projection preserves row identity and graph indices across frame updates', () => {
  const timeline = eventProjection(true, 5000)
  const records = []
  const turn = fixture().split('\n').slice(2).map(JSON.parse)
  let firstRow
  for (let i = 1; i <= 12; i++) {
    for (const event of turn) {
      timeline.push(event)
      records.push(event)
      if (records.length < 2) continue
      const view = timeline.finish()
      firstRow ??= view.events[0]
      assert.equal(view.events[0], firstRow)
      assert.deepEqual(view, projectEvents(records, true))
      assert.deepEqual(timeline.finish(), view)
    }
  }
  assert.equal(firstRow[2], -1)
})
test('bad headers, truncated logs and unsupported events fail clearly', () => {
  assert.throws(() => parseSession('{}'), /会话头/)
  assert.throws(() => parseSession(fixture() + '\n{'), /JSON/)
  assert.throws(() => parseSession('{"type":"session"}'), /未找到/)
})
test('accept stored or deflated ZIP containing root session only', async () => {
  const text = fixture()
  for (const mode of [true, false]) {
    const file = new File([archive(text, 'session.v4.jsonl', mode)], 'session.zip')
    assert.equal(await readExport(file), text)
  }
  await assert.rejects(readExport(new File([archive(text, 'nested/session.jsonl')], 'x.zip')))
  const corrupted = archive(text, 'session.jsonl', false)
  corrupted[100] ^= 1
  await assert.rejects(readExport(new File([corrupted], 'x.zip')))
  const bomb = archive(text)
  bomb.writeUInt32LE(
    10 * 1024 * 1024,
    bomb.length - 22 - 46 - Buffer.byteLength('session.v4.jsonl') + 24,
  )
  await assert.rejects(readExport(new File([bomb], 'x.zip')), /8 MiB/)
})
test('partial import keeps valid sessions isolated from broken files', async () => {
  const lib = emptyLibrary()
  const result = await addFiles(
    lib,
    [new File(['{}'], 'x.jsonl'), new File([fixture()], 'test.jsonl')],
    ['#123456'],
  )
  assert.equal(result.errors.length, 1)
  assert.equal(result.added, 1)
  assert.equal(lib.projects[0].mode, '只读')
})
test('only allowlisted static GET and HEAD requests reach the loopback app', async (t) => {
  const server = createWorkbench().listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const port = server.address().port
  const base = 'http://127.0.0.1:' + port
  const res = await fetch(base)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-security-policy'), /connect-src 'none'/)
  await res.text()
  assert.equal((await fetch(base + '/app.js', { method: 'HEAD' })).status, 200)
  for (const [file, type] of [
    ['ambient.js', 'text/javascript'],
    ['ambient.css', 'text/css'],
    ['overview.js', 'text/javascript'],
    ['project-view.js', 'text/javascript'],
    ['workspace.js', 'text/javascript'],
    ['canvas.js', 'text/javascript'],
    ['canvas.css', 'text/css'],
    ['widget-sizes.js', 'text/javascript'],
    ['extensions.js', 'text/javascript'],
    ['extensions.css', 'text/css'],
    ['extension-view.js', 'text/javascript'],
    ['market.js', 'text/javascript'],
    ['market.css', 'text/css'],
    ['themes.js', 'text/javascript'],
    ['market-store.js', 'text/javascript'],
    ['theme-cards.js', 'text/javascript'],
    ['personal.js', 'text/javascript'],
    ['personal-store.js', 'text/javascript'],
    ['personal.css', 'text/css'],
    ['moyi.js', 'text/javascript'],
    ['moyi-data.js', 'text/javascript'],
    ['moyi.css', 'text/css'],
    ['kmp.js', 'text/javascript'],
    ['kmp-data.js', 'text/javascript'],
    ['kmp.css', 'text/css'],
    ['task-import.js', 'text/javascript'],
    ['widgets.js', 'text/javascript'],
    ['widgets.css', 'text/css'],
    ['widget-layout.js', 'text/javascript'],
    ['widget-store.js', 'text/javascript'],
    ['planner.js', 'text/javascript'],
    ['planner.css', 'text/css'],
    ['weather.js', 'text/javascript'],
    ['weather.css', 'text/css'],
    ['resources.js', 'text/javascript'],
    ['resources.css', 'text/css'],
    ['media.js', 'text/javascript'],
    ['media-schema.js', 'text/javascript'],
    ['focus.js', 'text/javascript'],
    ['focus.css', 'text/css'],
    ['personalize.js', 'text/javascript'],
    ['personalize.css', 'text/css'],
    ['commands.js', 'text/javascript'],
    ['commands.css', 'text/css'],
    ['orbit.css', 'text/css'],
    ['horizon.css', 'text/css'],
    ['project-polish.css', 'text/css'],
  ]) {
    const asset = await fetch(base + '/' + file)
    assert.equal(asset.status, 200)
    assert.equal(asset.headers.get('content-type'), type + '; charset=utf-8')
    assert.ok((await asset.text()).trim().length > 0)
  }
  assert.equal((await fetch(base + '/server/plugin.js')).status, 404)
  assert.equal((await fetch(base + '/api/live/turn', { method: 'POST' })).status, 404)
  assert.doesNotMatch(await (await fetch(base)).text(), /xiyu-live|xiyu-desktop/)
  assert.equal((await fetch(base + '/', { method: 'POST' })).status, 405)
  const code = await new Promise((resolve, reject) => {
    const req = request(base, { headers: { host: 'example.invalid' } }, (res) => {
      res.resume()
      resolve(res.statusCode)
    })
    req.on('error', reject)
    req.end()
  })
  assert.equal(code, 403)
})
test('DSH plugin registers exact asset routes and disposes them cleanly', () => {
  const paths = new Set()
  let stop
  const ctx = {
    effect: (f) => {
      stop = f()
    },
    webServer: {
      register: ({ kind, path }) => {
        assert.equal(kind, 'exact')
        assert.ok(path.startsWith('/xiyudesk/'))
        paths.add(path)
        return () => paths.delete(path)
      },
    },
  }
  plugin.apply({
    inject(deps, fn) {
      assert.deepEqual(deps, ['webServer'])
      fn(ctx)
    },
  })
  assert.ok(paths.has('/xiyudesk/') && paths.has('/xiyudesk/app.js'))
  assert.ok(paths.has('/xiyudesk/ambient.js') && paths.has('/xiyudesk/ambient.css'))
  assert.ok(paths.has('/xiyudesk/overview.js') && paths.has('/xiyudesk/project-polish.css'))
  stop()
  assert.equal(paths.size, 0)
})

test('desktop markup does not expose shell operations over HTTP', async (t) => {
  const desktopToken = 'c'.repeat(64)
  const server = createWorkbench({ desktopToken }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.shutdown())
  const url = 'http://127.0.0.1:' + server.address().port
  const page = await fetch(url)
  assert.match(page.headers.get('content-security-policy'), /connect-src 'none'/)
  assert.ok((await page.text()).includes('name="xiyu-desktop" content="' + desktopToken + '"'))
  for (const name of ['apps.launch', 'organize.apply', 'dock.save']) {
    const result = await fetch(url + '/api/' + name, { method: 'POST' })
    assert.equal(result.status, 404)
  }
  assert.throws(() => createWorkbench({ desktopToken: '<script>' }))
})
