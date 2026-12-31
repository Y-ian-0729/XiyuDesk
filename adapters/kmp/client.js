import { contract, namespace } from './protocol.js'
import { snapshot, decode, replaceCards, gradeCard } from './cards.js'
import { createConnector } from './link.js'

export const inject = ['slots', 'remote']
function lookup(ctx, key) {
  try {
    return ctx.get(key)
  } catch {
    return undefined
  }
}
function node(tag, text, cls) {
  const item = document.createElement(tag)
  if (text !== undefined) item.textContent = text
  if (cls) item.className = cls
  return item
}
function button(label, action, cls) {
  const b = node('button', label, cls)
  b.type = 'button'
  b.addEventListener('click', action)
  return b
}
function openPanel(choices, sessionKey, connector, report) {
  const panel = node('dialog', undefined, 'xiyu-cards')
  const close = button('关闭', () => panel.close())
  const head = node('header')
  head.append(node('h2', '汐屿卡片'), close)
  const selector = node('select')
  selector.setAttribute('aria-label', '卡片位置')
  for (const { title, workspaceId } of choices) selector.append(new Option(title, workspaceId))
  const selected = connector.active()
  if (choices.some((item) => item.workspaceId === selected)) selector.value = selected
  selector.onchange = () => {
    draft = null
    render()
  }
  const status = node('p', '', 'xiyu-state')
  status.setAttribute('role', 'status')
  const actions = node('div', undefined, 'xiyu-controls')
  const editor = node('form')
  const deck = node('section')
  const note = node(
    'p',
    '连接后，当前选中的卡片及复习进度会与同机汐屿桌面双向同步，包括修改和删除。数据和恢复副本以明文保存在本机。一次只连接一个位置。',
    'xiyu-note',
  )
  panel.append(head, note, selector, status, actions, editor, deck)
  let draft = null
  const showing = new Set()
  function fail(message) {
    status.textContent = message
  }
  function guard(action) {
    return async () => {
      try {
        await action()
        render()
      } catch {
        fail('操作未完成。请检查连接、卡片格式和本机剩余空间。')
      }
    }
  }
  function change(original, items) {
    replaceCards(localStorage, original, items)
    void connector.step()
  }
  function edit(before, items, card) {
    draft = card ?? {}
    editor.replaceChildren()
    const inputs = {}
    for (const [field, label, max] of [
      ['question', '问题', 512],
      ['answer', '答案', 32000],
      ['source', '来源（可选）', 4000],
    ]) {
      const input = node(field === 'answer' ? 'textarea' : 'input')
      input.setAttribute('aria-label', label)
      input.placeholder = label
      input.maxLength = max
      input.required = field !== 'source'
      input.value = card?.[field] ?? ''
      inputs[field] = input
      editor.append(input)
    }
    const submit = node('button', '保存卡片', 'xiyu-main')
    submit.type = 'submit'
    editor.append(
      submit,
      button('取消', () => {
        draft = null
        render()
      }),
    )
    editor.onsubmit = (event) => {
      event.preventDefault()
      const next = card ? { ...card } : { id: crypto.randomUUID(), due: '', last: '', interval: 0 }
      for (const [field, input] of Object.entries(inputs)) next[field] = input.value.trim()
      if (!next.question || !next.answer) return fail('请填写问题与答案')
      try {
        change(before, [next, ...items.filter((item) => item.id !== next.id)])
        draft = null
        render()
      } catch {
        fail('保存失败。请检查容量或卡片是否已在另一端更新。草稿已保留。')
      }
    }
    inputs.question.focus()
  }
  function render() {
    const selected = selector.value
    const connected = connector.active()
    const here = connected === selected
    let before, items
    try {
      before = snapshot(localStorage, selected)
      items = decode(before)
    } catch {
      items = null
    }
    status.textContent = here
      ? report()
      : connected
        ? '已连接到其他位置，切换前请先断开'
        : '未连接 · 仅在此处查看和编辑'
    actions.replaceChildren()
    if (!draft) editor.replaceChildren()
    deck.replaceChildren()
    if (connected) actions.append(button('断开连接', guard(connector.disconnect)))
    else if (items && selected)
      actions.append(
        button(
          sessionKey === selected ? '连接此会话' : '连接此工作区',
          guard(() => connector.connect(selected)),
          'xiyu-main',
        ),
      )
    if (here)
      actions.append(
        button('恢复上次同步前', async () => {
          if (!confirm('恢复桌面上一次回写前的卡片和复习进度？此操作会同步至桌面。')) return
          try {
            if (await connector.restore()) render()
            else fail('尚无桌面回写前的恢复副本')
          } catch {
            fail('恢复未完成，请确认连接正常且没有正在更新的卡片。')
          }
        }),
      )
    if (!selected) return fail('工作区尚未加载，请稍后重试。')
    if (!items) return fail('卡片数据异常或超出同步限制，请先在原插件中检查。')
    actions.append(button('新建卡片', () => edit(before, items)))
    if (!items.length)
      deck.append(node('p', '这里还没有卡片。可以在 KMP 收藏问答，或从汐屿桌面创建。', 'xiyu-note'))
    for (const card of items) {
      const item = node('article')
      item.append(node('strong', card.question))
      if (card.due) item.append(node('small', '下次复习 · ' + card.due))
      const visible = showing.has(card.id)
      if (visible) {
        item.append(node('p', card.answer))
        if (card.source) item.append(node('small', card.source))
      }
      const controls = node('div', undefined, 'xiyu-controls')
      controls.append(
        button(visible ? '收起' : '查看答案', () => {
          if (visible) showing.delete(card.id)
          else showing.add(card.id)
          render()
        }),
      )
      if (visible) {
        for (const [label, grade] of [
          ['再学', 1],
          ['熟悉', 3],
          ['掌握', 7],
        ]) {
          controls.append(
            button(
              label,
              guard(() => {
                change(
                  before,
                  items.map((item) => (item === card ? gradeCard(item, grade) : item)),
                )
                showing.delete(card.id)
              }),
            ),
          )
        }
      }
      controls.append(
        button('编辑', () => edit(before, items, card)),
        button(
          '删除',
          guard(() => {
            if (confirm('删除这张卡片？已连接时也会从汐屿桌面删除。'))
              change(
                before,
                items.filter((item) => item !== card),
              )
          }),
        ),
      )
      item.append(controls)
      deck.append(item)
    }
  }
  document.body.append(panel)
  panel.addEventListener('close', () => panel.remove(), { once: true })
  render()
  panel.showModal()
  return {
    refresh: () => {
      if (!draft && panel.open) render()
    },
    close: () => panel.close(),
  }
}

export async function apply(ctx) {
  const React = require('react')
  const release = await ctx.remote.$mount(contract)
  let panel,
    status = '正在连接…'
  const connector = createConnector({
    storage: localStorage,
    async call(method, payload) {
      const remote =
        lookup(ctx, 'remote:' + namespace) ??
        lookup(ctx, 'remote.' + namespace) ??
        ctx.remote[namespace]
      const result = await remote[method](JSON.stringify(payload))
      return JSON.parse(typeof result === 'string' ? result : result.value)
    },
    update(message) {
      status = message
      panel?.refresh()
    },
  })
  const abort = new AbortController()
  let interval
  function run() {
    void connector.step()
    interval = setInterval(() => {
      if (connector.active()) void connector.step()
    }, 1200)
    return new Promise((resolve) =>
      abort.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
  }
  if (navigator.locks)
    navigator.locks.request('xiyu-kmp:v1:leader', { signal: abort.signal }, run).catch(() => {})
  else void run()
  function launch(sessionId) {
    const list = lookup(ctx, 'workspaces')?.list?.getSnapshot()?.items ?? []
    const sessionKey = sessionId ? 'session-' + sessionId : null
    const choices = []
    if (sessionId) {
      const current = list.find((item) => item.sessionIds?.includes(sessionId))
      if (current?.workspaceId)
        choices.push({ title: '当前工作区', workspaceId: current.workspaceId })
      choices.push({
        title: current ? '当前会话卡片（兼容早期记录）' : '当前会话卡片',
        workspaceId: sessionKey,
      })
    } else {
      for (const { title, workspaceId } of list)
        if (workspaceId) {
          choices.push({
            title: (title || '默认工作区') + ' · ' + workspaceId.slice(0, 6),
            workspaceId,
          })
        }
    }
    panel?.close()
    panel = openPanel(choices, sessionKey, connector, () => status)
  }
  function entry(label, onClick) {
    return React.createElement(
      'button',
      {
        type: 'button',
        onClick,
        title: '连接同机汐屿桌面并复习知识卡片',
        style: { cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap', padding: '4px 8px' },
      },
      label,
    )
  }
  const slots = [
    [
      'conversation.session.header.actions',
      ({ sessionId }) => entry('汐屿卡片', () => launch(sessionId)),
    ],
    ['sidebar.footer.action', ({ wide }) => entry(wide ? '汐屿卡片库' : '卡片', () => launch())],
  ]
  for (const [name, component] of slots) {
    ctx.slots.inject(name, () =>
      ctx.slots.register({ name, id: 'xiyu-kmp-link', order: 2 }, component),
    )
  }
  return async () => {
    abort.abort()
    clearInterval(interval)
    connector.dispose()
    panel?.close()
    if (typeof release === 'function') await release()
  }
}
