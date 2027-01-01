import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../docs/examples/widget-port-demo.mjs', import.meta.url))
const nonce = () => randomUUID().replaceAll('-', '')

async function waitFor(predicate) {
  const end = Date.now() + 8000
  while (Date.now() < end) {
    if (await predicate()) return
    await delay(30)
  }
  assert.fail('demo did not respond in time')
}

async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), 'xiyu-port-demo-'))
  const dir = join(root, 'XiyuDesk', 'Ports', 'app-export-demo')
  const state = join(dir, 'state.json')
  const request = join(dir, 'request.json')
  const read = async () => JSON.parse(await readFile(state, 'utf8'))
  const missing = async (file) => {
    try {
      await access(file)
      return false
    } catch (error) {
      if (error.code === 'ENOENT') return true
      // An unlink in progress on Windows can still deny access to the name.
      if (file === request && process.platform === 'win32' && error.code === 'EPERM') return false
      throw error
    }
  }
  const children = new Set()
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode) continue
      const stopped = once(child, 'exit')
      child.kill('SIGKILL')
      await stopped
    }
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })

  function launch() {
    // Windows treats environment keys as case insensitive. Never inherit
    // LOCALAPPDATA or the user's Node preloads, even for tests of invalid files.
    const child = spawn(process.execPath, [script], {
      cwd: root,
      windowsHide: true,
      env: {
        LOCALAPPDATA: root,
        ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
      },
    })
    let stderr = ''
    child.stderr.on('data', (data) => {
      stderr += data
    })
    const done = once(child, 'exit')
    children.add(child)
    return {
      async ready() {
        await waitFor(async () => {
          assert.equal(child.exitCode, null, stderr)
          return !(await missing(state)) && (await read()).status === '正在导出'
        })
      },
      async stop() {
        child.stdin.write('q\n')
        await waitFor(() => child.exitCode !== null)
        const [code] = await done
        assert.equal(code, 0, stderr)
      },
      async rejected() {
        const [code] = await done
        assert.equal(code, 1, stderr)
      },
    }
  }
  async function send(action, patch = {}) {
    const frame = {
      version: 1,
      nonce: nonce(),
      revision: (await read()).revision,
      action,
      expires: Date.now() + 30000,
      ...patch,
    }
    const part = join(dir, frame.nonce + '.part')
    await writeFile(part, JSON.stringify(frame), { flag: 'wx' })
    await rename(part, request)
    await waitFor(() => missing(request))
    return read()
  }
  return { root, dir, state, read, launch, send }
}

test('software demo publishes valid states, runs pause/resume/reset and exits without leaving a pending action', async (t) => {
  const demo = await sandbox(t)
  const app = demo.launch()
  await app.ready()
  const initial = await demo.read()
  assert.equal(initial.version, 1)
  assert.match(initial.revision, /^demo-[a-f0-9]{32}$/)
  assert.deepEqual(initial.actions, [
    { id: 'pause', label: '暂停' },
    { id: 'reset', label: '重置' },
  ])
  await waitFor(async () => (await demo.read()).progress > initial.progress)
  const paused = await demo.send('pause', { revision: initial.revision })
  assert.equal(paused.status, '已暂停')
  assert.notEqual(paused.revision, initial.revision)
  assert.equal(paused.actions[0].id, 'resume')
  await delay(1100)
  assert.deepEqual(await demo.read(), paused)
  const resumed = await demo.send('resume')
  assert.equal(resumed.status, '正在导出')
  await waitFor(async () => (await demo.read()).progress > paused.progress)
  const reset = await demo.send('reset')
  assert.equal(reset.progress, 0)
  assert.notEqual(reset.revision, resumed.revision)
  await app.stop()
  const stopped = await demo.read()
  assert.equal(stopped.status, '演示已退出')
  assert.deepEqual(stopped.actions, [])
  assert.deepEqual(await readdir(demo.dir), ['state.json'])
  assert.deepEqual(await readdir(demo.root), ['XiyuDesk'])
  const again = demo.launch()
  await again.ready()
  assert.notEqual((await demo.read()).revision, stopped.revision)
  await again.stop()
})

test('demo consumes expired, stale, repeated or unknown requests without carrying out the action', async (t) => {
  const demo = await sandbox(t)
  const app = demo.launch()
  await app.ready()
  const used = nonce()
  const paused = await demo.send('pause', { nonce: used })
  for (const bad of [
    { nonce: used },
    { nonce: 'invalid' },
    { version: 2 },
    { revision: 'old' },
    { expires: Date.now() - 1 },
    { expires: Date.now() + 120000 },
    { action: 'pause' },
    { action: 'other' },
    { extra: 'ignore' },
  ])
    assert.deepEqual(await demo.send('resume', bad), paused)
  assert.equal((await demo.send('resume')).status, '正在导出')
  await app.stop()
})

test('demo refuses a foreign state and a linked directory', async (t) => {
  const demo = await sandbox(t)
  await mkdir(demo.dir, { recursive: true })
  const foreign = '{"title":"other"}'
  await writeFile(demo.state, foreign)
  await demo.launch().rejected()
  assert.equal(await readFile(demo.state, 'utf8'), foreign)
  await unlink(demo.state)
  await rm(demo.dir, { recursive: true })
  const outside = join(demo.root, 'outside')
  await mkdir(outside)
  await symlink(outside, demo.dir, process.platform === 'win32' ? 'junction' : 'dir')
  await demo.launch().rejected()
  assert.deepEqual(await readdir(outside), [])
})
