import { parseSession } from './sessions.js'
import { readExport } from './archive.js'

export function emptyLibrary() {
  return { projects: [], content: [], sessions: [] }
}
export async function addFiles(library, files, palette) {
  let added = 0
  const errors = []
  for (const file of files) {
    try {
      if (library.projects.length >= 16) throw new Error('每次可查看 16 个会话，请先清空已导入的记录。')
      const session = parseSession(await readExport(file))
      const i = library.projects.length
      const { events, summary, ...data } = session
      library.projects.push({
        ...data,
        imported: true,
        name: session.title,
        ico: 'doc',
        c: palette[i % palette.length],
        draft: '',
        log: [],
        focus: -1,
        mode: '只读',
        view: 'detail',
        category: 0,
        open: new Set(),
        threadTop: null,
        term: '',
        searching: false,
        jump: null,
      })
      library.content.push({ summary, files: [] })
      library.sessions.push(events)
      added++
    } catch (err) {
      errors.push(file.name + ' · ' + err.message)
    }
  }
  return { added, errors }
}

export function archiveDashboard(projects, esc, fmt, icon) {
  const withUsage = projects.filter((p) => p.usage)
  const input = withUsage.reduce((n, p) => n + p.usage.input, 0)
  const output = withUsage.reduce((n, p) => n + p.usage.output, 0)
  const max = Math.max(1, ...withUsage.map((p) => p.usage.input + p.usage.output))
  const cards = [
    ['导入会话', projects.length, '共 ' + projects.reduce((n, p) => n + p.max, 0) + ' 轮'],
    ['输入 Token', withUsage.length ? fmt(input) : '—', '已记录的输入'],
    ['输出 Token', withUsage.length ? fmt(output) : '—', '已记录的输出'],
    ['工具调用', fmt(projects.reduce((n, p) => n + p.calls, 0)), '包含失败的调用'],
  ]
    .map(
      ([name, value, label]) =>
        '<div class="surface panel"><div class="caption">' +
        name +
        '</div><div class="big">' +
        value +
        '</div><div class="muted small">' +
        label +
        '</div></div>',
    )
    .join('')
  const list = projects
    .map((p, i) => {
      const t = p.usage ? p.usage.input + p.usage.output : null
      return (
        '<button class="archive-row" data-proj="' +
        i +
        '"><b>' +
        esc(p.name) +
        '</b><span class="muted">' +
        p.max +
        ' 轮</span><span>' +
        p.calls +
        ' 次调用</span><div class="track"><div class="fill" style="width:' +
        (100 * t) / max +
        '%;background:' +
        p.c +
        '"></div></div><span>' +
        (t === null ? '—' : fmt(t)) +
        '</span>' +
        icon('next', 16) +
        '</button>'
      )
    })
    .join('')
  return (
    '<div class="hdr sb"><div class="heading"><h1>会话总览</h1><span class="muted">本地快照</span></div><button class="textbtn" data-act="forget">清空本次导入</button></div><div class="archive-stats">' +
    cards +
    '</div><section class="surface panel archive-panel"><div class="row sb"><h2>各会话用量</h2><span class="muted">输入与输出 Token</span></div><div class="archive-rows">' +
    list +
    '</div><p class="muted small">按导出记录统计，' +
    withUsage.length +
    ' / ' +
    projects.length +
    ' 个会话含用量信息。缺失值显示为 —，费用不作估算。</p></section>'
  )
}

export function localComposer(icon, compact) {
  return (
    '<section class="entry">' +
    (compact ? '' : '<div class="row ref">' + icon('pen', 16) + '仅在本页保存备注</div>') +
    '<textarea rows="2" maxlength="1800" id="draft" aria-label="本地备注" placeholder="添加本地备注，刷新页面后清除…"></textarea>' +
    '<div class="row"><span class="row muted small">' +
    icon('shield', 18) +
    '离线快照 · 不发送给模型</span><span class="grow"></span><button class="btn cta" id="send" data-act="send">记录备注' +
    icon('pen', 18) +
    '</button></div></section>'
  )
}
