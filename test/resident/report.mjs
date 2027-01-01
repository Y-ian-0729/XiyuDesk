// Render only *finished* local runs. Never interpret progress as a pass.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import assert from 'node:assert/strict'

const { values, positionals } = parseArgs({
  options: { output: { type: 'string' }, revision: { type: 'string' }, sha256: { type: 'string' } },
  allowPositionals: true,
})
assert(
  values.output && positionals.length,
  'node test/resident/report.mjs --output <new.md> <report dir> ...',
)
const output = resolve(values.output)
const csv = output.replace(/\.md$/i, '.csv')
assert(
  output !== csv && !existsSync(output) && !existsSync(csv),
  'Choose a fresh .md and .csv name',
)
const labels = {
  startup: '启动',
  home: '基础主页',
  activated: '隔离桌面输入焦点',
  focusing: '激活窗口',
  all: '安装 25 个组件的主页',
  mount: '挂载与热安装',
  library: '组件库',
  unloadLibrary: '关闭组件库',
  common: '7 个常用组件',
  desktop: '17 个常驻组件',
  openProject: '打开示例项目',
  flow: '流程图',
  messages: '消息详情',
  sync: '开始同步',
  history: '长会话详情',
  disconnect: '断开同步',
  reopened: '恢复卡片',
  advanced: '六类高级面板',
  screens: '跨屏与恢复',
  openAll: '加载全组件',
  combined: '双窗全组件与长会话',
  unloadAll: '关闭长会话和归档',
  opening: '打开资源监控',
  monitor: '资源监控',
  cycles: '反复开关监控',
  afterCycles: '循环后',
  activate: '进入项目',
  project: '项目详情',
  return: '返回主页',
  restored: '恢复主页',
}
const format = (x) => (x == null ? '—' : x.toFixed(2))
const ws = 'peakPrivateWorkingSetMiB',
  commit = 'peakPrivateCommitMiB'
const groups = positionals.map((dir, i) => {
  const file = join(dir, 'result.json')
  assert(existsSync(file), 'No final result in ' + dir + '. Check progress.json first.')
  const result = JSON.parse(readFileSync(file, 'utf8'))
  const rows = readFileSync(join(dir, 'phases.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((row) => JSON.parse(row))
  const phases = new Set(rows.map((r) => r.phase))
  const kind =
    result.holdSeconds >= 86400
      ? '24 小时持续测试'
      : result.turns
        ? result.disk
          ? '原生磁盘同步'
          : '模拟桥接兼容服务'
        : phases.has('monitor')
          ? '监控开关与切页'
          : phases.has('activated')
            ? '隔离输入焦点'
            : phases.has('desktop')
              ? '桌面组件'
              : '基础主页'
  const complete =
    result.status === 'passed' &&
    result.strict === true &&
    !result.browser &&
    !result.incomplete &&
    !result.errors.length &&
    !result.missingPhases.length &&
    rows.length &&
    rows.every(
      (x) =>
        x.within70MiB &&
        x.commitWithin85MiB &&
        x.incomplete === 0 &&
        x.samples > 0 &&
        (x.steadyPrivateWorkingSetMiB == null || x.steadyPrivateWorkingSetMiB <= x.steadyTargetMiB),
    ) &&
    rows.reduce((n, x) => n + x.samples, 0) === result.samples &&
    result[ws] <= 70 &&
    result[commit] <= 85 &&
    (!result.turns || (phases.has('combined') && phases.has('history'))) &&
    (!result.holdSeconds || result.hostCombinedMs >= 1000 * result.holdSeconds) &&
    (result.holdSeconds < 1800 || (result.trend.ready && !result.trend.alarm))
  return { i: i + 1, result, rows, kind, complete }
})
const pass = groups.every((g) => g.complete)
const table = (...cells) => '| ' + cells.join(' | ') + ' |'
const readouts = groups.map((g) => g.result)
const peak = (k) => format(Math.max(...readouts.map((x) => x[k])))
const total = (k) => readouts.reduce((n, x) => n + x[k], 0)
const lines = ['# 汐屿桌面 · Windows x64 内存与稳定性验收', '']
if (values.revision) lines.push('源码版本 ' + values.revision, '')
if (values.sha256) lines.push('主程序 ZIP 的 SHA-256 为 ' + values.sha256, '')
lines.push(
  pass ? '**所列测试全部通过。**' : '**未通过全部严格验收。**',
  '',
  '本报告含 ' +
    groups.length +
    ' 组测试，共 ' +
    total('samples') +
    ' 次完整进程树采样。工作集峰值 ' +
    peak(ws) +
    ' MiB，提交量峰值 ' +
    peak(commit) +
    ' MiB。未完成采样 ' +
    total('incomplete') +
    ' 次，同周期内重试 ' +
    total('retries') +
    ' 次，GUI 计数暂不可用 ' +
    total('guiPendingSamples') +
    ' 次。',
  '',
  '| 组别 | 场景 | 分辨率 | 采样数 | 工作集峰值 | 提交峰值 | 结果 |',
  '|---:|---|---|---:|---:|---:|---|',
  ...groups.map(({ i, result: r, kind, complete }) =>
    table(
      i,
      kind,
      r.width + ' × ' + r.height,
      r.samples,
      format(r[ws]),
      format(r[commit]),
      complete ? '通过' : '未通过',
    ),
  ),
  '',
  '## 验收口径',
  '',
  '单位为 MiB。基础工作台与常用组合分别要求稳态专用工作集不超过 30、40 MiB。所有阶段按 70 MiB 专用工作集和 85 MiB 专用提交量两条峰值线单独验收。稳态为该阶段后半段的中位样本。过渡阶段仅列峰值。',
  '',
  '约每 100 毫秒采样一次，计入启动器、与产品共用 Windows 源码的测试宿主、按需 Node 服务和其他可见后代。替换宿主启动入口，用离屏窗口、临时目录和合成数据驱动测试。外部采样器、准备过程、显存和独立 DSH 不计入。采样间隙内的尖峰可能遗漏。',
  '',
  '常用组合含便签、日历、待办、专注、倒数日、音乐和 Dock。重载流程包括安装卸载、17 张常驻卡片和最后两扇窗口挂载 25 个组件。卡片可重叠，副窗为 1440 × 900。只读组使用临时 JSONL，桥接组通过模拟服务提供相同的公开事件。',
  '',
  '启动和恢复时不主动激活窗口。焦点测试使用独立 Windows 桌面核验输入框获得焦点。用户桌面的第三方输入法或其他加载模块仍可增加占用。未验证真实会话、实体多屏、音频播放、超长附件、联网模型和下载。',
  '',
  '短测只能核对预算和进程组成。持续测试至少 20 个完整分钟后才能判断增长趋势。24 小时结论要求宿主完成至少 86,400,000 毫秒的全组件阶段，且最终判定通过。',
  '',
)
for (const { i, result: r, kind, rows, complete } of groups) {
  lines.push(
    '## ' + i + ' · ' + kind,
    '',
    '开始于 ' +
      r.beganUtc +
      '，结束于 ' +
      r.utc +
      '。最大采样间隔 ' +
      r.maxGapMs +
      ' 毫秒。句柄、GDI 和 USER 对象峰值分别为 ' +
      r.peakHandles +
      '、' +
      r.peakGdi +
      '、' +
      r.peakUser +
      '。',
    '',
  )
  if (r.turns)
    lines.push(
      '合成事件 ' +
        r.turns * 6 +
        ' 条。全组件阶段包含 Node 的样本数为 ' +
        (rows.find((x) => x.phase === 'combined')?.samplesWithNode ?? '未知') +
        '。',
      '',
    )
  if (r.holdSeconds)
    lines.push(
      '宿主计时 ' +
        r.hostCombinedMs +
        ' 毫秒，目标 ' +
        r.holdSeconds +
        ' 秒。界面心跳 ' +
        r.uiPulses +
        ' 次，完整分钟窗口 ' +
        r.trend.fullMinutes +
        ' 个。趋势判定为' +
        (!r.trend.ready ? '样本不足' : r.trend.alarm ? '疑似持续增长' : '未触发持续增长告警') +
        '。',
      '',
    )
  if (!complete)
    lines.push(
      '原始状态 ' + r.status + '。异常项 ' + [...r.errors, ...r.missingPhases].join('、') + '。',
      '',
    )
  lines.push(
    '| 阶段 | 时长（秒） | 工作集稳态 | 提交稳态 | 工作集峰值 | 提交峰值 | 样本数 |',
    '|---|---:|---:|---:|---:|---:|---:|',
  )
  for (const x of rows)
    lines.push(
      table(
        labels[x.phase] ?? x.phase,
        format(x.durationMs / 1000),
        format(x.steadyPrivateWorkingSetMiB),
        format(x.steadyPrivateCommitMiB),
        format(x[ws]),
        format(x[commit]),
        x.samples,
      ),
    )
  lines.push('')
}
const records = groups.flatMap(({ i, result: r, rows }) =>
  rows.map((x) => ({
    run: i,
    width: r.width,
    height: r.height,
    disk: r.disk,
    turns: r.turns,
    hold: r.holdSeconds,
    ...x,
  })),
)
assert(records.length, 'No complete phase records')
const headers = Object.keys(records[0])
const field = (x) =>
  '"' +
  String(x ?? '')
    .replaceAll('"', '""')
    .replace(/^[=+@-]/, "'$&") +
  '"'
writeFileSync(
  csv,
  '\uFEFF' +
    [headers.join(','), ...records.map((x) => headers.map((k) => field(x[k])).join(','))].join(
      '\r\n',
    ) +
    '\r\n',
  { flag: 'wx' },
)
writeFileSync(output, lines.join('\n'), { flag: 'wx' })
console.log(output, csv, pass ? 'PASS' : 'FAIL')
if (!pass) process.exitCode = 1
