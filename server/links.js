import { createHash, randomUUID } from 'node:crypto'
import { lstat, open, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { notebook, validDay } from '../web/moyi-data.js'
import { readDeck, duplicate } from '../web/kmp-data.js'

const kinds = ['moyi', 'kmp']
const lists = (kind) => (kind === 'moyi' ? ['entries', 'tasks'] : ['cards'])
const fields = {
  entries: ['id', 'title', 'text', 'at', 'updated', 'mood', 'weather', 'tags'],
  tasks: ['id', 'title', 'date', 'done', 'priority'],
  cards: ['id', 'question', 'answer', 'source', 'due', 'last', 'interval'],
}
const uuid = (s) => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s)
const validId = (s) => typeof s === 'string' && s.length <= 160 && /^[^\s\x00-\x1f\x7f]+$/u.test(s)
const limit = 6 * 1024 * 1024
class LinkError extends Error {}
function ensure(ok, message = '同步数据格式异常，已停止合并。') {
  if (!ok) throw new LinkError(message)
}
function validTask(t) {
  return (
    validDay(t.date) &&
    t.date >= '1900-01-01' &&
    t.date <= '2099-12-31' &&
    typeof t.title === 'string' &&
    t.title.length <= 100 &&
    t.title.trim() &&
    !/[\x00-\x1f]/.test(t.title) &&
    typeof t.done === 'boolean' &&
    ['low', 'medium', 'high'].includes(t.priority)
  )
}
// v14 cards and tasks have no stable identity. Adopt an unambiguous match once.
function documentFor(kind, value, match) {
  const doc = {}
  for (const key of lists(kind)) {
    const rows = value?.[key]
    ensure(Array.isArray(rows))
    const used = new Set(rows.map((row) => row?.id).filter(Boolean))
    const ids = new Set()
    doc[key] = rows.map((row) => {
      ensure(
        row && typeof row === 'object' && Object.keys(row).every((k) => fields[key].includes(k)),
      )
      let { id } = row
      if (match && key !== 'entries' && id === undefined) {
        const known = match[key].filter(
          (r) =>
            !used.has(r.id) &&
            (key === 'cards' ? duplicate(row, r) : row.title === r.title && row.date === r.date),
        )
        id = known.length === 1 ? known[0].id : randomUUID()
        used.add(id)
      }
      ensure(validId(id) && !ids.has(id))
      ids.add(id)
      return key === 'tasks' && match ? { priority: 'medium', ...row, id } : { ...row, id }
    })
    const data = { version: 1, [key]: doc[key] }
    if (key === 'entries') notebook(data)
    if (key === 'cards') ensure(readDeck(data), '请检查卡片内容和 240 张上限。')
    if (key === 'tasks')
      ensure(
        doc.tasks.length <= 60 && doc.tasks.every(validTask),
        '请检查待办日期、标题和 60 条上限。',
      )
    else
      ensure(Buffer.byteLength(JSON.stringify(data)) <= 2097152, '合并后超过 2 MiB，请先精简内容。')
  }
  return doc
}
function preview(key, row) {
  if (!row) return '已删除'
  const value =
    key === 'tasks'
      ? [row.date, row.done ? '已完成' : '未完成', row.priority, row.title]
      : key === 'entries'
        ? [row.at.slice(0, 10), row.title, row.text, row.mood, ...row.tags]
        : [row.question, row.answer, row.source, row.due]
  const text = value.filter(Boolean).join(' · ').replace(/\s+/g, ' ')
  return text.length > 130 ? text.slice(0, 130) + '…' : text
}
const guards = { entries: 'protectedEntries', tasks: 'protectedTasks' }
function guarded(peer, key) {
  const ids = guards[key] ? (peer[guards[key]] ?? []) : []
  ensure(Array.isArray(ids) && ids.every(validId))
  return new Set(ids)
}
// Persist a small journal alongside the baseline, before publishing a proposed local
// write. A process can exit between either library write and the final commit.
const fingerprint = (rows) => createHash('sha256').update(JSON.stringify(rows)).digest('hex')
function recover(kind, state, base, local) {
  const stage = state.stage
  if (!stage) return base
  const result = {}
  for (const key of lists(kind)) {
    if (key === 'tasks' && stage.entriesOnly) {
      result.tasks = base?.tasks ?? []
      continue
    }
    const print = fingerprint(local[key])
    if (print === stage.after[key]) result[key] = stage.incoming[key]
    else if (print === stage.before[key]) result[key] = base?.[key] ?? []
    // Another edit happened during recovery. Re-union this collection without
    // making any deletion inferences until both sides agree again.
    else result[key] = []
  }
  return result
}
const index = (rows) => new Map(rows.map((r) => [r.id, r]))
function equalDoc(kind, x, y) {
  return lists(kind).every((k) => same(index(x[k]), index(y[k])))
}

// Deletions have meaning only against a shared baseline. No clocks or last-writer wins.
export function mergeDocuments(kind, base, local, peer, choice, previousMask = {}) {
  const incoming = documentFor(kind, peer)
  const here = documentFor(kind, local, incoming)
  const next = {},
    target = {},
    masked = {},
    conflicts = []
  for (const key of lists(kind)) {
    const original = index(base?.[key] ?? []),
      left = index(here[key]),
      right = index(incoming[key])
    const locked = guarded(peer, key)
    for (const id of previousMask[key] ?? []) if (!right.has(id)) locked.add(id)
    masked[key] = []
    const out = (next[key] = [])
    const send = (target[key] = [])
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const a = left.get(id),
        b = right.get(id),
        before = original.get(id)
      let row
      if (locked.has(id) && !b) {
        // Private or unsupported on the peer. Never send a prior projection back.
        if (a && !same(a, before)) {
          masked[key].push(id)
          out.push(a)
        }
        continue
      }
      const readOnly = locked.has(id)
      if (same(a, b) || same(a, before)) row = b
      else if (!readOnly && same(b, before)) row = a
      else {
        conflicts.push({ key, readOnly, local: preview(key, a), remote: preview(key, b) })
        if (!choice) continue
        if (choice === 'local' && !readOnly) row = a
        else if (choice === 'remote') row = b
        else {
          row = b ?? a
          if (a && b) {
            const copy = { ...a, id: randomUUID() }
            out.push(copy)
            send.push(copy)
          }
        }
      }
      if (row) {
        out.push(row)
        send.push(row)
      }
    }
  }
  if (conflicts.length && !choice) return { conflicts }
  return { next: documentFor(kind, next), target: documentFor(kind, target), incoming, masked }
}

function channel(root, kind) {
  const cache = new Map()
  let plan
  const path = (name) => join(root, kind + '.' + name + '.json')
  async function read(name) {
    try {
      const info = await lstat(path(name), { bigint: true })
      ensure(info.isFile() && info.nlink === 1n && info.size <= limit)
      const stamp = [info.ino, info.mtimeNs, info.ctimeNs, info.size].join('-')
      if (cache.get(name)?.stamp === stamp) return cache.get(name).data
      const file = await open(path(name), 'r')
      try {
        const real = await file.stat({ bigint: true })
        ensure(real.ino === info.ino && real.nlink === 1n && real.size <= limit)
        const raw = await file.readFile()
        ensure(raw.length <= limit)
        const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
        ensure(data?.version === 1 && uuid(data.scope))
        if (name === 'state') {
          ensure(typeof data.enabled === 'boolean')
          if (data.base !== null) documentFor(kind, data.base)
          if (data.stage) documentFor(kind, data.stage.incoming)
        } else if (name === 'peer') {
          ensure(uuid(data.rev) && (data.ack === '' || uuid(data.ack)))
          if (!data.blocked) {
            documentFor(kind, data)
            for (const key of lists(kind)) guarded(data, key)
          }
        } else {
          ensure(uuid(data.op) && uuid(data.base))
          documentFor(kind, data)
        }
        cache.set(name, { data, stamp })
        return data
      } finally {
        await file.close()
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
      cache.delete(name)
      return null
    }
  }
  async function drop(name) {
    await unlink(path(name)).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    cache.delete(name)
  }
  async function write(name, data) {
    const raw = JSON.stringify(data)
    ensure(Buffer.byteLength(raw) <= limit)
    const tmp = path(name) + '.' + randomUUID() + '.tmp'
    const file = await open(tmp, 'wx', 0o600)
    try {
      try {
        await file.writeFile(raw)
        await file.sync()
      } finally {
        await file.close()
      }
      await rename(tmp, path(name))
      cache.delete(name)
    } finally {
      await unlink(tmp).catch(() => {})
    }
  }

  return async function run(req) {
    const { action } = req
    const directory = await lstat(root).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    if (!directory) {
      if (action === 'probe') return { enabled: false }
      throw new LinkError('尚未连接，请先开启对应应用的汐屿同步。')
    }
    ensure(directory.isDirectory() && !directory.isSymbolicLink())
    if (action === 'forget') {
      await drop('desk')
      await drop('state')
      await drop('previous')
      await drop('diary-previous')
      plan = null
      return {}
    }
    let state = await read('state')
    if (action === 'pause') {
      await drop('desk')
      if (state) await write('state', { ...state, enabled: false })
      plan = null
      return {}
    }
    const peer = await read('peer')
    const desk = await read('desk')
    const bound = state?.scope
    const scope = peer?.scope
    const mismatch = !!(bound && scope && bound !== scope)
    const pending = !!(
      desk &&
      desk.scope === bound &&
      desk.op !== peer?.ack &&
      desk.base === peer?.rev
    )
    const meta = {
      enabled: !!state?.enabled,
      bound,
      scope,
      pending,
      mismatch,
      rev: peer?.rev,
      ack: peer?.ack,
      last: state?.last,
    }
    if (action === 'probe') {
      if (peer?.blocked) meta.error = '来源暂停了同步，请在原应用检查数据或容量。'
      else if (peer && !mismatch) {
        const visible = kind === 'moyi' && req.entriesOnly === true ? ['entries'] : lists(kind)
        meta.counts = visible.map((k) => peer[k].length)
        meta.protected = visible.reduce((n, k) => n + (peer[guards[k]]?.length ?? 0), 0)
      }
      return meta
    }
    ensure(peer && !peer.blocked && !mismatch, '来源未就绪或已切换账号，请核对连接。')
    if (action === 'enable') {
      ensure(req.scope === scope)
      await write('state', { version: 1, scope, base: null, ...state, enabled: true })
      return {}
    }
    ensure(state?.enabled && bound === scope && (!desk || desk.scope === scope))
    if (pending) return { retry: true }
    const acknowledged = desk && desk.op === peer.ack
    if (action === 'plan') {
      // The Moyi wire format always contains both collections. In diary-only
      // mode, carry the peer's current tasks through without projecting them
      // into the desktop, and freeze the last *shared* task baseline.
      const entriesOnly = kind === 'moyi' && req.entriesOnly === true
      if (entriesOnly) {
        ensure(req.local && !Object.hasOwn(req.local, 'tasks'))
        ensure(
          !state.stage || state.stage.entriesOnly,
          '上次待办同步尚未完成。请先恢复待办组件完成同步。',
        )
      }
      const { choice } = req
      const original = acknowledged ? documentFor(kind, desk) : state.base
      if (acknowledged && state.entriesOnly) original.tasks = state.base?.tasks ?? []
      const local = entriesOnly ? { ...req.local, tasks: original?.tasks ?? [] } : req.local
      const base = recover(kind, state, original, local)
      if (choice)
        ensure(
          ['both', 'local', 'remote'].includes(choice) &&
            plan?.conflict &&
            plan.entriesOnly === entriesOnly &&
            plan.token === req.token &&
            plan.peer === peer &&
            plan.state === state &&
            same(plan.local, local),
          '两端数据已变化，请重新确认。',
        )
      const token = randomUUID()
      const result = mergeDocuments(
        kind,
        base,
        local,
        entriesOnly ? { ...peer, tasks: local.tasks, protectedTasks: [] } : peer,
        choice,
        state.stage?.masked ?? state.masked,
      )
      // A lost file must never be interpreted as an intentional mass delete.
      for (const key of lists(kind))
        ensure(
          !((base?.[key].length || original?.[key].length) && req.missing?.includes(key)),
          '本机数据文件缺失，已停止同步。请恢复数据，或解除关联后重新合并。',
        )
      if (result.conflicts) {
        plan = { token, state, peer, local, entriesOnly, conflict: true }
        return {
          token,
          count: result.conflicts.length,
          details: result.conflicts.slice(0, 20),
          readOnly: result.conflicts.some((x) => x.readOnly),
        }
      }
      const { next, target, incoming, masked } = result
      if (entriesOnly) masked.tasks = state.masked?.tasks ?? []
      const changed = !same(local, next)
      const send = !equalDoc(kind, target, incoming)
      if (entriesOnly) target.tasks = peer.tasks
      if (
        !changed &&
        !send &&
        !desk &&
        !state.stage &&
        state.base &&
        same(state.masked, masked) &&
        equalDoc(kind, state.base, incoming)
      ) {
        plan = null
        return { clean: true }
      }
      if (changed) {
        const before = {},
          after = {}
        for (const key of lists(kind)) {
          before[key] = fingerprint(local[key])
          after[key] = fingerprint(next[key])
        }
        const backup = entriesOnly ? { entries: local.entries } : documentFor(kind, local, incoming)
        await write(entriesOnly ? 'diary-previous' : 'previous', {
          version: 1,
          scope,
          local: backup,
        })
        await write('state', {
          ...state,
          base,
          stage: { incoming, masked, before, after, entriesOnly },
        })
        state = await read('state')
      }
      plan = { token, peer, state, desk, target, incoming, masked, send, entriesOnly }
      return { token, next: changed ? (entriesOnly ? { entries: next.entries } : next) : null }
    }
    ensure(action === 'commit' && plan && !plan.conflict && req.token === plan.token)
    const current = plan
    plan = null
    if (current.peer !== peer || current.desk !== desk || current.state !== state)
      return { retry: true }
    // The local client durably saved its merged copy before acknowledging this revision.
    // Keep a command until the other side publishes the same operation ID.
    const updated = {
      version: 1,
      scope,
      enabled: true,
      entriesOnly: current.entriesOnly,
      base: current.incoming,
      masked: current.masked,
      last: Date.now(),
    }
    await write('state', updated)
    if (current.send)
      await write('desk', {
        version: 1,
        scope,
        base: peer.rev,
        op: randomUUID(),
        ...current.target,
      })
    else if (desk) await drop('desk')
    return { pending: current.send }
  }
}

const failure = (e) =>
  e instanceof LinkError ? e.message : '同步文件不可读或内容异常，已保留原数据。'
export function linkService({ root, token }) {
  ensure(typeof token === 'string' && token.length >= 32)
  const channels = new Map(kinds.map((k) => [k, channel(root, k)]))
  let tail = Promise.resolve()
  async function handle(request) {
    if (request.action === 'probe') {
      const status = {}
      if (request.kinds !== undefined)
        ensure(
          Array.isArray(request.kinds) &&
            request.kinds.length <= kinds.length &&
            request.kinds.every((k) => channels.has(k)),
        )
      for (const [kind, fn] of channels) {
        if (request.kinds && !request.kinds.includes(kind)) continue
        try {
          status[kind] = await fn(request)
        } catch (e) {
          status[kind] = { error: failure(e) }
        }
      }
      return status
    }
    ensure(channels.has(request.kind))
    return channels.get(request.kind)(request)
  }
  return async (req, res) => {
    const reply = (code, value) => {
      res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      res.end(JSON.stringify(value))
    }
    if (
      req.method !== 'POST' ||
      req.headers.origin !== 'http://' + req.headers.host ||
      req.headers['content-type'] !== 'application/json' ||
      req.headers['x-xiyu-links'] !== token
    )
      return reply(403, {})
    try {
      let size = 0
      const chunks = []
      for await (const chunk of req) {
        size += chunk.length
        ensure(size <= limit, '请求超过容量限制。')
        chunks.push(chunk)
      }
      const request = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
      )
      const work = tail.then(() => handle(request))
      tail = work.catch(() => {})
      reply(200, await work)
    } catch (e) {
      reply(400, { error: failure(e) })
    }
  }
}
