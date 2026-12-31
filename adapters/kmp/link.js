import { ensure, uuid, pauses, maxBytes, validateDesk } from './protocol.js'
import { snapshot, unchanged, decode, replaceCards } from './cards.js'

const activeKey = 'xiyu-kmp:v1:active'
const stateKey = (workspace) => 'xiyu-kmp:v1:scope:' + workspace
const token = () => crypto.randomUUID()
const pointer = ({ scope, rev }) => ({ scope, rev })
const utf8 = new TextEncoder()

async function fingerprint(cards, blocked) {
  const bytes = utf8.encode(JSON.stringify([cards, blocked]))
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (value) => value.toString(16).padStart(2, '0')).join('')
}

export function createConnector({ storage, call, update = () => {} }) {
  let last,
    busy,
    stopped = false,
    rejected
  const active = () => storage.getItem(activeKey)
  const get = (workspace) => {
    const saved = JSON.parse(storage.getItem(stateKey(workspace)))
    ensure(uuid(saved?.scope))
    return saved
  }
  const set = (workspace, data) => storage.setItem(stateKey(workspace), JSON.stringify(data))
  const current = (before) =>
    !stopped && active() === before.workspace && unchanged(storage, before)

  async function publish(before, ackOverride) {
    const { workspace } = before
    const previous = get(workspace)
    let cards = [],
      blocked
    if (previous.seen && before.raw === null) blocked = pauses[1]
    else if (rejected && rejected.workspace === workspace && unchanged(storage, rejected))
      blocked = pauses[2]
    else {
      try {
        cards = decode(before)
        if (utf8.encode(JSON.stringify(cards)).length > maxBytes - 256) throw Error()
      } catch {
        cards = []
        blocked = pauses[0]
      }
    }
    const hash = await fingerprint(cards, blocked)
    if (!current(before)) return
    const { scope } = previous
    const rev = previous.hash === hash && uuid(previous.rev) ? previous.rev : token()
    const ack = ackOverride ?? previous.ack ?? ''
    const peer = { version: 1, scope, rev, ack, cards, ...(blocked ? { blocked } : {}) }
    set(workspace, { scope, rev, ack, hash, seen: previous.seen || before.raw !== null })
    // Remember a revision only after its atomic publication succeeds.
    last = undefined
    const result = await call('sync', peer)
    if (!current(before)) return
    last = { before, peer }
    update(blocked ?? '已连接 · ' + cards.length + ' 张卡片')
    return result
  }

  async function cycle() {
    const workspace = active()
    if (stopped || !workspace) {
      last = undefined
      return
    }
    const before = snapshot(storage, workspace)
    const same = last && workspace === last.before.workspace && unchanged(storage, last.before)
    let reply = same ? await call('check', pointer(last.peer)) : await publish(before)
    if (!reply || !current(before)) return
    if (reply.changed) {
      storage.removeItem(activeKey)
      last = undefined
      update('连接已被其他窗口接管，请重新连接')
      return
    }
    if (reply.missing) reply = await publish(before)
    if (!last || !reply?.desk || !current(before) || last.peer.blocked) return
    const { peer } = last
    const desk = validateDesk(reply.desk)
    if (desk.scope !== peer.scope || desk.base !== peer.rev || desk.op === peer.ack) return
    try {
      replaceCards(storage, before, desk.cards)
    } catch {
      // Never acknowledge a failed or incomplete write.
      if (current(before)) {
        rejected = before
        await publish(before)
      }
      return
    }
    await publish(snapshot(storage, workspace), desk.op)
  }

  function step() {
    if (!busy) {
      busy = cycle()
        .catch(() => {
          last = undefined
          update('连接暂不可用，正在重试')
        })
        .finally(() => {
          busy = undefined
        })
    }
    return busy
  }
  function connect(workspace) {
    ensure(typeof workspace === 'string' && workspace.length && !active() && !stopped)
    if (!storage.getItem(stateKey(workspace))) set(workspace, { scope: token() })
    else get(workspace)
    rejected = last = undefined
    storage.setItem(activeKey, workspace)
    update('连接中…')
    return step()
  }
  async function disconnect() {
    const workspace = active()
    if (!workspace) return
    storage.removeItem(activeKey)
    await busy
    last = undefined
    const saved = get(workspace)
    if (uuid(saved.rev)) await call('close', pointer(saved))
    update('已断开')
  }
  async function restore() {
    await step()
    const saved = last
    ensure(saved && !saved.peer.blocked && current(saved.before))
    const result = await call('restore', pointer(saved.peer))
    if (!result.cards) return false
    ensure(saved === last && current(saved.before))
    replaceCards(storage, saved.before, result.cards)
    await step()
    return true
  }
  return {
    active,
    connect,
    disconnect,
    step,
    restore,
    dispose() {
      stopped = true
    },
  }
}
