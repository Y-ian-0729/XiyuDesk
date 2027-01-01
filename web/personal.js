import { personalStorage } from './desktop.js'
import { optional } from './modules.js'

const loadStore = optional(() => import('./personal-store.js'))
const loadMoyi = optional(() => import('./moyi.js'), 'moyi')
const loadKmp = optional(() => import('./kmp.js'), 'kmp')

export function retryCard(node, retry) {
  const button = document.createElement('button')
  button.type = 'button'
  button.style.cssText = 'width:100%;height:100%;padding:8px'
  button.textContent = '组件加载失败，点击重试'
  const hint = document.createElement('small')
  hint.textContent = '如仍无法加载，请先保存工作，再重新加载工作台。'
  button.append(document.createElement('br'), hint)
  button.onclick = retry
  node.replaceChildren(button)
}

// Loading a theme or displaying a catalog entry does not copy any content into that theme.
export function personalTools({ nodes, icon, notify, insertDraft }) {
  const groups = {
    moyi: { load: loadMoyi, init: 'createMoyi', ids: ['moyiWrite', 'moyiMood', 'moyiReview'] },
    kmp: { load: loadKmp, init: 'createKmp', ids: ['kmpCards', 'kmpAsk', 'kmpReview'] },
  }
  let enabled = () => false,
    editing = false
  function load(kind) {
    const group = groups[kind]
    group.loading ??= Promise.all([group.load(), loadStore()])
      .then(async ([api, { openPersonalStore, exportPersonal }]) => {
        const store = await openPersonalStore(personalStorage, kind, notify)
        group.store = store
        for (const id of group.ids) nodes[id].replaceChildren()
        group.view = api[group.init]({
          nodes,
          icon,
          notify,
          store,
          insertDraft,
          writeDiary,
          makeCard,
          exportText: (type, text) => exportPersonal(personalStorage, type, text, notify),
        })
        group.view.setActive(enabled)
        return group.view
      })
      .catch(() => {
        group.loading = null
        for (const id of group.ids) retryCard(nodes[id], () => load(kind))
        notify('组件加载失败。若重试无效，请先保存工作，再重新加载工作台。')
        return null
      })
    return group.loading
  }
  async function writeDiary(text = '', day) {
    const view = await load('moyi')
    if (view && !editing) view.openDiary(text, day)
  }
  async function makeCard(fields = {}) {
    const view = await load('kmp')
    if (view && !editing) view.openCard(fields)
  }
  async function explain(text = '') {
    const view = await load('kmp')
    if (view && !editing) view.openAsk(text)
  }
  const actions = { writeDiary, makeCard, explain }
  return {
    ...actions,
    async access(kind) {
      if (!(await load(kind))) throw new Error('组件读取失败')
      return groups[kind]
    },
    sync(on, edit) {
      editing = edit
      enabled = (id) => !edit && on(id)
      for (const [kind, group] of Object.entries(groups)) {
        if (group.view) group.view.setActive(enabled)
        else if (group.ids.some(on)) void load(kind)
      }
    },
  }
}
