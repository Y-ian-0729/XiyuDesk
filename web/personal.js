import { personalStorage } from './desktop.js'
import { optional } from './modules.js'
import { installed, requirePack } from './packs.js'

const loadStore = optional(() => import('./personal-store.js'))
const loadMoyi = optional(() => import('./moyi.js'), 'moyi')
const loadKmp = optional(() => import('./kmp.js'), 'kmp')

// Loading a theme or displaying a catalog entry does not copy any content into that theme.
export function personalTools({ nodes, icon, notify, insertDraft, retryCard }) {
  const groups = {}
  if (installed('moyi'))
    groups.moyi = {
      load: loadMoyi,
      init: 'createMoyi',
      ids: ['moyiWrite', 'moyiMood', 'moyiReview'],
    }
  if (installed('kmp'))
    groups.kmp = { load: loadKmp, init: 'createKmp', ids: ['kmpCards', 'kmpAsk', 'kmpReview'] }
  let enabled = () => false,
    editing = false
  function load(kind) {
    if (!Object.hasOwn(groups, kind)) return null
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
          makeCard: installed('kmp') ? makeCard : undefined,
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
    if (!requirePack('moyi')) return notify('请先在组件中心安装墨忆日记，再将卡片写入日记。')
    const view = await load('moyi')
    if (view && !editing) view.openDiary(text, day)
  }
  async function makeCard(fields = {}) {
    if (!requirePack('kmp')) return
    const view = await load('kmp')
    if (view && !editing) view.openCard(fields)
  }
  async function explain(text = '') {
    if (!requirePack('kmp')) return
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
