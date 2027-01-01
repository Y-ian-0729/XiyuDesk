import { sessionOverview } from './live-dashboard.js'
import { parseSession } from './sessions.js'
import { readExport } from './archive.js'

export { emptyLibrary } from './sessions.js'
export { overviewOrder } from './live-dashboard.js'
export async function addFiles(library, files, palette) {
  let added = 0
  const errors = []
  for (const file of files) {
    try {
      if (library.projects.length >= 16)
        throw new Error('每次可查看 16 个会话，请先清空已导入的记录。')
      const session = parseSession(await readExport(file))
      const i = library.projects.length
      const { events, summary, ...data } = session
      library.projects.push({
        ...data,
        recorded: true,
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
  return `<div class="hdr sb"><div class="heading"><h1>会话总览</h1><span class="muted">本地快照</span></div>
    <button class="textbtn" data-act="forget">清空本次导入</button></div>
    ${sessionOverview(projects, esc, fmt, icon, 'archive')}`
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
