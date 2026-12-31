import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { access, mkdir, readFile, readdir, realpath, rename, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { approvedDump, createProfile } from '../server/profile.js'

const installDir = join(process.cwd(), 'Test & check', 'DeepSeek Harness')
const apiKey = 'fake-secret-for-unit-test'

function mockDump(t, output = approvedDump, error = null, stderr = '') {
  return t.mock.method(childProcess, 'execFile', (_exe, _args, _opts, cb) => {
    cb(
      error,
      '# == @deepseek-ai/dsh-sdk-minimal\r\n' + output.replaceAll('\n', '\r\n') + '\r\n',
      stderr,
    )
  })
}

test('only the validated DSH receives the key, with isolated homes, argv and an empty cwd', async (t) => {
  const dump = mockDump(t)
  const profile = await createProfile({ installDir, apiKey })
  t.after(profile.dispose)
  const { command, args, cwd, env, dispose } = profile
  const root = dirname(cwd)
  const [exe, argv, opts] = dump.mock.calls[0].arguments
  assert.equal(exe, join(installDir, 'DeepSeek Harness.exe'))
  assert.equal(exe, command)
  assert.deepEqual(argv, [...args, '--dump-config'])
  assert.deepEqual(args, [
    '--expose-internals',
    join(installDir, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),
    '--profile',
    'sdk-minimal',
    '--patch',
    join(root, 'restrict.yml'),
  ])
  assert.equal(opts.shell, false)
  assert.equal(opts.windowsHide, true)
  assert.equal(opts.cwd, cwd)
  assert.ok(opts.timeout > 0 && opts.maxBuffer > 0)
  assert.ok(!JSON.stringify([exe, argv, opts]).includes(apiKey))
  assert.equal(opts.env.DEEPSEEK_API_KEY, undefined)
  assert.equal(env.DEEPSEEK_API_KEY, apiKey)
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1')
  assert.equal(env.NODE_OPTIONS, undefined)
  assert.equal(env.DSH_SYSTEM_PROMPT, undefined)
  assert.equal(env.HTTPS_PROXY, undefined)
  for (const key of [
    'DSH_HOME',
    'HOME',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'TEMP',
    'TMP',
    'TMPDIR',
  ]) {
    assert.equal(dirname(env[key]), root)
    assert.deepEqual(await readdir(env[key]), [])
  }
  assert.deepEqual(await readdir(cwd), [])
  const patch = await readFile(args.at(-1), 'utf8')
  assert.ok(!patch.includes(apiKey))
  for (const id of [
    'persistent-pwsh',
    'persistent-bash',
    'terminal-pwsh',
    'terminal-bash',
    'tool-fs',
    'mcp-resources',
    'subprocess',
    'pty',
    'session-log-deepseek',
    'plugin-package-inventory-deepseek',
    'deepseek-llm-api-extensions',
  ])
    assert.ok(patch.includes(`- id: ${id}\n  disabled: true\n`), id)
  assert.match(patch, /- id: sandbox-policy\n  config:\n    mode: read-only\n/)
  assert.match(patch, /models:\n      - id: deepseek-flash\n      - id: deepseek-v4-pro/)
  const another = await createProfile({ installDir })
  t.after(another.dispose)
  assert.notEqual(dirname(another.cwd), root)
  assert.equal(another.env.DEEPSEEK_API_KEY, undefined)
  await Promise.all([dispose(), dispose()])
  assert.equal(env.DEEPSEEK_API_KEY, undefined)
  await assert.rejects(access(root), { code: 'ENOENT' })
  await access(another.cwd)
})

test('a relative installation is rejected before running a command', async (t) => {
  const dump = mockDump(t)
  await assert.rejects(createProfile({ installDir: '../desktop' }), { code: 'DSH_PROFILE' })
  assert.equal(dump.mock.callCount(), 0)
})

for (const [title, output, error, stderr] of [
  ['command error', '', new Error('private-path')],
  ['startup warning', approvedDump, null, 'private-path'],
  ['empty config', ''],
  ['write access', approvedDump.replace('mode: read-only', 'mode: danger-full-access')],
  ['active tool', approvedDump.replace(/(dsh-tool-pwsh-persistent'\n  disabled: )true/, '$1false')],
  ['new plugin', approvedDump + '\n- id: extra'],
  ['duplicate policy', approvedDump + '\n- id: sandbox-policy\n  disabled: true'],
  [
    'unexpected endpoint',
    approvedDump.replace('apiKeyEnv:', 'baseURL: https://example.invalid\n    apiKeyEnv:'),
  ],
]) {
  test('preflight fails closed and cleans up on ' + title, async (t) => {
    const dump = mockDump(t, output, error, stderr)
    await assert.rejects(createProfile({ installDir, apiKey }), (err) => {
      assert.equal(err.code, 'DSH_PROFILE')
      assert.doesNotMatch(err.stack, /private-path|fake-secret-for-unit-test/)
      return true
    })
    const root = dirname(dump.mock.calls[0].arguments[2].cwd)
    await assert.rejects(access(root), { code: 'ENOENT' })
  })
}

test('cleanup refuses to remove a replacement directory', async (t) => {
  mockDump(t)
  const profile = await createProfile({ installDir })
  const root = dirname(profile.cwd)
  assert.equal(dirname(root), await realpath(tmpdir()))
  assert.match(basename(root), /^xiyu-dsh-[a-z0-9]{6}$/i)
  assert.equal(await realpath(root), root)
  const original = root + '-original'
  await rename(root, original)
  t.after(async () => {
    assert.equal(await realpath(original), original)
    await rm(original, { recursive: true, force: true })
  })
  await mkdir(root)
  t.after(() => rmdir(root))
  await assert.rejects(profile.dispose(), { code: 'DSH_PROFILE' })
  await access(root)
})
