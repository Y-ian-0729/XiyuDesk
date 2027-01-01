# Windows 常驻内存和稳定性回归

在 Windows x64 交互式会话中使用项目要求的 Node 和 .NET 10。从仓库根目录执行。测试创建临时目录、两扇离屏窗口和合成历史，不安装到用户环境，不连接或修改真实 DSH 会话。普通测试中的工作台主窗沿用生产代码。仅用于模拟 Explorer 的辅助窗口不激活，避免测试装置抢占焦点。

## 构建与短测

```powershell
dotnet build test/resident/Resident.csproj -c Release -warnaserror
$pkg = '..\output\汐屿-0.29.0\XiyuDesk-0.29.0-win-x64'
$probe = 'test\resident\bin\Release\net10.0-windows10.0.17763.0\ResidentProbe.exe'
& $probe --check-trends
node test/resident/check.mjs --release $pkg --disk --seconds 8 --enforce-commit
node test/resident/check.mjs --release $pkg --disk --activate --seconds 6 --enforce-commit
node test/resident/check.mjs --release $pkg --resources --switch --cycles 3 --disk --seconds 4 --enforce-commit
node test/resident/check.mjs --release $pkg --turns 2000 --width 3840 --height 2160 --seconds 5 --enforce-commit
node test/resident/check.mjs --release $pkg --disk --turns 2000 --width 3840 --height 2160 --seconds 6 --enforce-commit
```

- 未传 `--release` 时，脚本在临时目录创建独立签名市场并使用本地服务源码。传入后，需将可信发行包与同版离线市场 `XiyuDesk-Market` 放在同一父目录。脚本复制实际启动器和运行时，替换入口为同源测试宿主。可通过 `--probe <ResidentProbe.exe>` 指向独立编译产物。
- `--activate` 单独测试首页输入。观察器建立一个不会切换显示的 Win32 桌面，验证桌面身份后才在其中激活窗口、让临时原生文本框获得真实键盘焦点，记录焦点前后工作集、提交量和输入框架模块。不发送按键。隔离失败或丢失焦点即失败。隔离桌面的语言环境和第三方输入法可能与用户桌面不同，模块加载只说明 DLL 在场。
- `--disk` 只使用发行模式。提供 `--turns` 时，以临时会话根目录中生成的 v4 JSONL 验证原生读取。省略 `--disk` 时保留空数据目录，使用模拟桥，验证兼容服务。两个路径都要求选中项目后读到准确的事件数，并核对进程组成。
- `--all` 验证已安装的 25 个入口。`--board` 增加组件库安装和卸载、桌面区域、常用组合、全部 17 个常驻组件、示例项目、重开、六类高级面板、跨屏传送及位置恢复。常用组合包含便签、日历、待办、专注、倒数日、音乐与 Dock。
- `--turns 2000` 增加 12,000 条短文本事件，最后同时挂载 25 个组件。主窗和 1440 × 900 副窗是具有独立身份的离屏窗口，卡片可以重叠。没有真实第二块显示器、媒体播放、公网下载、模型调用或用户桌面文件移动。
- `--resources` 检查本机监控首轮进程数据、按自身 PID 搜索、暂停、恢复、释放。进程信息只在内存内使用。`--cycles 20` 重复开关 20 次。`--switch` 进入示例项目和详情，再返回主页。
- `--shot <新建.png>` 仅截取合成卡片或示例主页，避免将位图开销混入内存验收。每次修改代码之后需重新编译探针。
- `--check-trends` 使用 1,440 个合成时间窗检查冷热缓存、临时尖峰、持续增长、后期增长及两列独立中位数，数秒即可结束。该命令不计入实机稳定性结果。

## 24 小时运行

```powershell
$report = Join-Path 'artifacts' ('soak-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$job = & test/resident/Start-Soak.ps1 -Package $pkg -Report $report -Probe $probe
$job
Get-Content -LiteralPath $job.Progress -Raw | ConvertFrom-Json
```

脚本在后台使用发行包内的 Node、4K 主窗、模拟副窗、全部组件和 2,000 轮合成历史，开启严格预算。报告必须写到新目录。脚本不修改电源计划或自动启动项。运行时请保留发行目录和测试环境，系统休眠、关机或更新引起的长时间采样中断无法视为连续通过。可在命令中加 `-Hold 60` 调试短测。

直接运行也可以使用以下命令。全开阶段持续 86,400 秒，进入和退出阶段另外计时。

```powershell
node test/resident/check.mjs --release $pkg --probe $probe --report $report --disk --turns 2000 --width 3840 --height 2160 --seconds 5 --hold 86400 --enforce-commit
```

`--hold` 配合 `--turns` 只延长全开阶段。满 20 秒的测试每约 15 秒在原生流程与详情之间切换，检查同步新鲜度、两窗状态、25 个组件和完整事件数。45 秒没有 UI 响应将中止测试。全程不会触发追问、审批或停止真实任务。超过一小时且没有指定报告目录时，脚本在 `artifacts` 下自动新建报告。

| 文件 | 用途 |
| --- | --- |
| `progress.json` | 阶段切换时及每约 5 秒更新，包含 UTC 起止、累计毫秒、全开毫秒、样本数、峰值、心跳及异常。 |
| `phases.jsonl` | 每个完成阶段一行，包含进程组成、内存、句柄、完整性与预算。 |
| `windows.jsonl` | 全开期间每分钟一行，末尾保留未满一分钟的余段。 |
| `result.json` | 最终判定，只有 `status=passed` 且 `strict=true` 才通过双项预算。24 小时还需确认 `holdSeconds=86400`、宿主计时 `hostCombinedMs` 至少为 86,400,000 以及完整阶段。观察器的 `combinedMs` 受采样间隔影响，可能与宿主计时相差数十毫秒。缺失结果或只有进度文件时仍未通过验收。 |

如需提前停止，只在该次报告目录新建空文件。

```powershell
New-Item -ItemType File -Path $job.StopFile
```

观察器停止自己的测试进程树并写入 `stopped`，不计作完成。无需按进程名称关闭其他程序。正常结束后通过 `Get-Content -LiteralPath $job.Result -Raw | ConvertFrom-Json` 读取结果。

## 导出报告

测试完成后，从仓库根目录对一个或多个报告目录运行以下命令。输出 Markdown 摘要及同名 CSV，每阶段保留独立的计数和采样状态。请选择新的输出文件名。

```powershell
node test/resident/report.mjs --output '.\artifacts\长测摘要.md' $report
```

工具只接受已生成 result.json 的目录。缺少严格验收、长测时长不足或中止均不能判定为通过。短测试通过也不能代替长测。运行期间直接检查 progress.json 与 windows.jsonl。

## 如何判定

外部观察器每约 100 毫秒读取 Windows PROCESS_MEMORY_COUNTERS_EX2、进程句柄及 GDI 和 USER 对象。启动器、宿主及所有被观测到的后代先按同一轮汇总，再分别计算工作集与提交量峰值。准备阶段、外部观察器、系统合成器、外部 DSH 进程和显存不计入。采样间隔内的尖峰可能遗漏。

- 每个稳态阶段的后半段样本分别按工作集和提交量排序，独立取中位样本。长测用临时计数文件保存每个完整样本的两列字节数，24 小时约 13 MiB，退出自动清理。内存仅保留每分钟统计和有限的样本索引。
- `--enforce` 要求基础主页与激活输入时稳态专用工作集各不超过 30 MiB，常用组合不超过 40 MiB，整树全部阶段峰值不超过 70 MiB。`--enforce-commit` 同时要求全部专用提交量峰值不超过 85 MiB。两列不可相加。
- 新进程启动最初 250 毫秒内，若 Windows 暂未建立 GUI 计数并返回错误 87，`guiPendingSamples` 会单独标记，同时保留实际取得的内存与句柄数据。全开期完整分钟如果含有这类待就绪样本，也会判为覆盖不足。
- 瞬时进程可能在枚举中退出，观察器在同一采样周期内重新枚举，记录重试次数。仍然无法取得完整样本、连续采样间隔超过 5 秒、样本覆盖不足、观察到浏览器进程、进程组成异常、预期阶段缺失和宿主异常退出均会导致失败。
- 对工作集、提交量、句柄、GDI 和 USER 的每分钟中位数做趋势检测。跳过最初 5 个完整分钟，至少满 20 个完整分钟才开始判定。比较早、中、末三段各 5 分钟的中位数，同时检查最近 15 分钟的三段。
- 内存增长阈值分别为 4 MiB，进程句柄为 64，GDI 和 USER 各 16。任一指标前后增长达到阈值、两段增量各至少达到四分之一阈值，且连续 3 次成立，记录 `leak-trend` 并保留检测结果直到结束。检测是提示排查的启发式证据，不足以证明泄漏的具体原因。短测时 `trend.ready=false` 不能解读为已排除泄漏。
