# 汐屿桌面 · XiyuDesk

[![检查](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml/badge.svg)](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-2c798c)](LICENSE)

面向 Windows 的 DeepSeek Harness 项目工作台。左侧选项目，右侧在流程图和会话详情之间切换。点击某一步可以定位对应的执行记录。

**0.5.0 开发版** 固定到 Windows 桌面后，可向 DSH 已有会话追问、继续任务、处理工具审批和停止本轮。双向交互需安装随附的本机插件并在工作台内开启，原有只读同步仍可单独使用。

![实时项目总览，使用本地模拟数据](docs/live.png)

## 启动

### Windows x64 免编译版

从 [GitHub Actions](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml) 中选择该版本成功的运行记录，在页面下方下载 `XiyuDesk-windows-x64` 构建产物。解压到能看到 `start.cmd` 的目录。需要 Windows 10 22H2 或 Windows 11、[Node.js](https://nodejs.org/) 22.15 或更高版本、[.NET 8 Desktop Runtime x64](https://dotnet.microsoft.com/download/dotnet/8.0) 和 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。

双击 [`start.cmd`](start.cmd) 即可使用应用库、桌面整理和离线工作台。首次使用无需提供 API 密钥。双击 [`start-live.cmd`](start-live.cmd) 可另外启用 DSH 实时对话。请使用启动脚本打开工作台，`windows/XiyuDesk.exe` 需要启动脚本提供本地服务。

### 从源码启动

需要 Node.js 22.15 或更高版本，建议使用 Node.js 24。浏览器预览无需安装项目依赖。

```powershell
git clone https://github.com/Y-ian-0729/XiyuDesk.git
Set-Location XiyuDesk
npm start
```

打开 [本地工作台](http://127.0.0.1:47185/)。按 Ctrl+C 停止服务。端口冲突时可先设置环境变量 `XIYU_PORT`。

Windows 10/11 另需 .NET 8 SDK 和 WebView2 Runtime。双击根目录的 [`start.cmd`](start.cmd) 或运行 `npm run desktop`，本地服务会分配独立端口，宿主退出时一起关闭。第一次运行需要还原 WebView2 的 NuGet 依赖。

## 固定到桌面并交互

1. 将工作台放到目标显示器。右键系统托盘里的「汐屿桌面」，选择「固定到桌面并交互」，确认后工作台会铺满该屏幕的工作区，普通应用窗口仍可覆盖它。
2. 直接在桌面点击项目、切换流程图和详情、输入草稿、使用音乐播放器、拖动 Dock 或打开应用库。文件整理仍需预览和确认。
3. 要使用被遮住的 Windows 桌面图标，在托盘菜单选择「暂时显示桌面图标」，用完选「显示固定工作台」。双击托盘图标可退出固定模式。

固定层仍属实验功能。若无法找到 Explorer 桌面视图或 DPI 模式不兼容，会保留普通窗口。详见 [Windows 宿主](windows/README.md)。

## 直接操作 DSH 原会话

1. 在官方 DeepSeek Harness 桌面版完成初始化，等任务结束后从系统托盘完全退出 DSH。
2. 将解压目录放在固定位置，双击 [install-bridge.cmd](install-bridge.cmd)。脚本调用 DSH 自带的插件管理器，离线安装 [dsh-plugin-xiyudesk-bridge](bridge) 到 `desktop` 配置。只在首次安装或更新时需要这一步。自定义 DSH 安装位置可用 `XIYU_DSH_DIR` 指定包含 `DeepSeek Harness.exe` 的目录。
3. 重新启动 DSH，在后台保持运行。双击 [start.cmd](start.cmd)，左下角选择「同步 DSH」→「开启双向交互」，确认首页显示「双向在线」。可以先固定到桌面，再直接操作。
4. 在左侧点选会话。下方输入框和操作按钮在流程图、详情及放大详情中均可使用。

| 操作 | 效果 |
| --- | --- |
| 发送追问 | 按 Ctrl + Enter 或点击「发送」。使用原会话的模型、工具和权限。历史会话由 DSH 恢复。选中流程节点时会带上轮次引用。 |
| 加入队列 | 执行中提交的文字进入 DSH 原队列。收到提交回执只表示 DSH 已受理。 |
| 继续执行 | DSH 确认最近失败可续跑时，确认后调用原生重试。其他空闲会话会填入一条可编辑的继续指令，已有草稿会保留，由你确认发送。 |
| 审批 | 主页和项目栏提示待审批会话。点击「待审批」，检查工具、申请理由和完整参数，选择「仅允许本次」或「拒绝」。多个请求逐项处理。 |
| 停止本轮 | 确认后请求 DSH 取消当前轮次。已完成的文件操作不会回滚。排队消息仍然保留，继续或发送新消息时可能一并执行。 |

![在桌面审核 DSH 工具请求，使用合成数据](docs/control.png)

- 双向操作经过 DSH 的[会话控制器](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/session-controller/README.zh.md)，由 DSH 负责会话持久化。沿用原会话的计费与工具权限，发送后可能产生费用和实际文件变更。安装插件无需向汐屿提供 DSH 登录凭据。
- 只有当前选中的会话可以提交操作。历史审批只在消息流中展示。实时审批需能关联工具调用，详情上限为 4,096 个字符。含疑似敏感参数、缺少完整信息或无法验证的请求请到 DSH 处理。汐屿不会自动同意请求，也不修改长期权限。
- 切换项目、宿主重启或请求失效时，先前的确认会过期。若超时后结果未知，请先检查原会话的最新记录，避免重复发送。工作台不会自动重发。
- 显示「交互离线」时，确认 DSH 已运行、已重新启动以载入插件，且两端使用同一会话目录。可点「重试」或「切回只读」。断开同步只停止本页跟随，不会取消已交给 DSH 的任务。
- 插件随 DSH 启动，仅监听本机回环地址。每次启动生成新的本地凭据，保存在 `%LOCALAPPDATA%\XiyuDesk\dsh-bridge-v1.json`。不要共享该文件、本机端口或把它们提交到仓库。当前 Windows 用户下能够读取该文件的其他进程也具有相应的本地访问能力。
- 要卸载，请完全退出 DSH，在解压目录中运行 `.\install-bridge.cmd --remove`，然后重新启动 DSH。

## 跟随已有 DSH 会话

![同步会话的流程图、最近回复与草稿，使用合成数据](docs/sync.png)

1. 用 `start.cmd` 或 `start-live.cmd` 启动 Windows 桌面版。在左下角点「同步 DSH」，阅读隐私提示后选择「开启只读同步」。浏览器预览和静态插件没有这个入口。
2. 首页显示未归档的本机会话、已完成轮次、输入和输出 Token。已置顶会话优先，其余按最近写入时间排列。缺少用量时显示横线。「近期未结束」指最近十分钟内写入过且未记录结束的会话，无法据此确认模型仍在运行。
3. 点击左侧会话查看详情，可搜索对话、展开工具输出。流程图展示最近四轮和最近的助手回复。选中节点可查看该轮记录或起草追问。点「复制草稿」后到 DSH 原会话粘贴发送。汐屿不会代发消息、审批工具或改写原会话。
4. 工作台通常每 1.5 秒检查一次文件变化。DSH 写入完整记录后才会显示，未写入磁盘的流式文本不会出现。首次加载按批次进行。可以手动刷新，目录暂时不可用时会自动重试。
5. 切换工作区后仍会跟随更新。点「断开同步」并确认可清空本页同步记录和草稿。重新加载或退出后也会清空，下一次打开需要重新开启。

**数据位置和兼容性**

- 默认使用 `%USERPROFILE%\.dsh\sessions`。若已设置 `DSH_HOME`，则使用它下面的 `sessions` 目录。自定义位置可在启动前设置 `XIYU_DSH_SESSIONS`，值为会话根目录的绝对路径。
- 支持 [DSH 本地持久化](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/persistence.md) 中的 v4 文件 `session.v4.jsonl` 和 `session.v4.jsonl.zstd`。还会读取同一配置下的 `storages\workspace.json` 判断归档和置顶状态。跳过子任务、空记录、链接和无法核验的文件。单份文件及解压后的内容各限 32 MiB，最多 20,000 个事件。
- 仅在本机处理。服务只保留会话目录摘要，按需返回当前会话的可见消息。系统消息、隐藏推理和请求上下文不会作为消息展示，单条文本最多约 8,000 个字符。用户文本和工具输出仍可能含路径或敏感内容，固定到桌面或共享屏幕前请留意。

## 应用库与 Dock

![应用库、分类与 Dock，图中为模拟应用及图标](docs/library.png)

1. 点击 Dock 上的四格图标，打开「应用库」。Windows 桌面版读取系统应用文件夹中已注册的传统桌面应用和商店应用。安装新应用后可点「刷新应用」。未注册的便携程序不会自动收录。
2. 输入名称或选择分类查找应用。默认分类根据应用名称判断。点击应用名下方的分类可调整分组、新建分类或恢复自动分类。修改仅影响汐屿中的分组。
3. 点击应用图标启动它。点击右上角的加号或将图标拖到「我的 Dock」即可固定。点击移除按钮只会取消固定，应用仍保留在 Windows 中。
4. 在底部或应用库中拖动已固定的图标可调整顺序。也可用 Tab 选中后按 Alt + ← 或 Alt + → 移动。Dock 最多放置 13 个图标，应用库入口始终保留。「恢复默认」只重置 Dock。

Windows 桌面版将图标顺序、固定应用的标识和分类调整保存在 `%LOCALAPPDATA%\XiyuDesk\dock-v1.json`。应用清单和图标只在内存中使用。独立浏览器版和 DSH 静态插件只提供汐屿内置工具，使用当前站点的本地存储记住 Dock 布局。

## 桌面文件整理

![桌面整理预览，图中为测试文件](docs/organizer.png)

- 从 Dock 或应用库打开「整理桌面」。预览仅列出当前用户桌面顶层可处理的文件。可按分类或单个文件勾选，点击「移动 N 个文件」后才会真正移动。默认全选，操作前请核对清单。
- 文件保留原名，移动到 `桌面\汐屿整理\分类名`。按扩展名归入文档、表格、演示、图片、音频、视频、压缩包、设计和代码。预览有效期 15 分钟，单次最多列出 1,000 个文件。
- 只支持本地固定磁盘上的普通目录。跳过文件夹、快捷方式、可执行文件、隐藏或系统文件、只读文件、链接、离线文件和未知格式。遇到目标重名、文件被占用或与预览时不一致时会跳过。使用云同步桌面时，文件移动可能由同步软件同步到其他设备。
- 点击「撤销上次整理」可按批次依次还原，重启后仍可用。已改动、移走或出现同名冲突的文件会保留待处理记录，解决冲突后可重试。撤销不会删除空目录。
- 整理日志位于 `%LOCALAPPDATA%\XiyuDesk\Organizer`，含文件名、文件标识和时间等元数据，供撤销与中断恢复使用。日志不包含文件内容。请勿将个人整理日志或应用列表提交到仓库。

## 实时对话（Windows）

1. 安装官方 DeepSeek Harness 桌面版。此版本在 Windows 的 `0.3.0-rc.4` 上做了本地联调。默认安装目录为 `%LOCALAPPDATA%\Programs\DeepSeek Harness`。如有不同，可通过 `XIYU_DSH_DIR` 指定包含 `DeepSeek Harness.exe` 的官方安装目录绝对路径。
2. 双击 [`start-live.cmd`](start-live.cmd)。若当前环境没有 `DEEPSEEK_API_KEY`，请在本机 PowerShell 窗口按提示输入自己的 API 密钥。输入会隐藏，启动器不会把它写进项目或配置文件。请勿将密钥粘贴到聊天框或问题区。
3. 点击「新建实时项目」，输入名称，选择 DeepSeek Flash 或 DeepSeek V4 Pro。选择「发送」或按 Ctrl+Enter 提交消息。**发送会使用 DeepSeek 官方 API，可能产生费用。** 新建项目和查看统计不会提交消息。
4. 在「流程图」中查看最近四轮的任务摘要、状态和用量。选中节点后，可以针对该轮提问，或跳转查看过程。在「详情」中可以按对话、过程、回复筛选，搜索和展开可见事件。首页汇总当前页面各实时项目的输入与输出 Token。截图均使用本地模拟回复与合成数据。

| [新建项目](docs/live-welcome.png) | [流程图](docs/live-flow.png) | [会话详情](docs/live-detail.png) |
| --- | --- | --- |
| ![新建项目入口](docs/live-welcome.png) | ![按轮次追问](docs/live-flow.png) | ![实际界面与模拟对话](docs/live-detail.png) |

已在当前进程环境配置 `DEEPSEEK_API_KEY` 时，可以运行 `npm run live` 使用浏览器，或运行 `npm run desktop:live` 打开 Windows 宿主。浏览器模式只需 Node.js 和 DSH 桌面版。独立服务只监听 `127.0.0.1`，请在可信的个人电脑上使用，勿转发端口。本机其他程序也可能访问这个端口。用完后关闭宿主，浏览器模式按 Ctrl+C 停止服务。

### 会话与权限

- 每个实时项目使用[官方 DSH SDK](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/client/README.zh.md) 的独立进程和新会话。后续问题沿用项目上下文。实时项目不会复用 DSH 的登录或已有上下文，也不会自动发送导入记录。「同步 DSH」是单独开启的原会话工作区，可以选择只读或双向交互。
- 启动前用无密钥进程检查隔离配置。关闭终端、文件工具和会话上报等组件，拒绝工具授权和交互式提问。只向通过检查的 SDK 进程传入密钥。若 DSH 更新导致配置不同，会停止启动并提示检查版本。请勿为排错关闭检查。
- 工作台按事件更新，助手文本在收到完整消息后显示。只传递支持的公开事件，不显示推理内容。单条消息最多展示约 8,000 个字符，超长文本会标记截断。最多每页 16 个项目，服务同时维持 4 个会话，每个会话同时执行一轮。单轮等待上限 10 分钟。停止会结束当前项目的会话，已有消息仍可查看。
- 刷新或离开页面会清除本页记录。SDK 运行时会在系统临时目录 `xiyu-dsh-*` 中保存会话数据，正常结束或空闲 30 分钟后回收，异常退出可能留下临时文件。重要结论请提前复制保存。

## 导入历史会话（离线）

1. 在 DSH 中使用 `/export` 导出会话。
2. 在「我的项目」旁点击「导入」，选择导出的 ZIP 或其中的 `session.v4.jsonl`。支持多选。
3. 从「会话总览」选择记录。详情按时间排列用户与助手的文本、工具参数与结果、步骤和轮次事件。点「全部展开」或按 Ctrl+F 查找。
4. 切到「流程图」查看最近四轮。点击节点后选「查看过程消息」定位到该轮。可添加临时备注，原文件保持不变。

**数据范围** 按会话快照统计用量。每个导出文件算一份快照，同一文件重复导入也会重复计数。输入、输出 Token 仅汇总导出文件中已报告的值，缺失时显示横线。不会从耗时推算进度或费用。

**隐私** 文件选择和解析都在当前页面完成。只读取 ZIP 根目录的会话记录，忽略附件。工具记录可能包含路径、参数和敏感输出，分享屏幕前请先检查。导入、备注、播放列表均保存在页面内存中，刷新后清除。请勿将个人导出包提交到仓库或问题区。

当前按 DSH v4 结构开发。仅查看可显示的文本和支持的事件类型。系统、开发者、推理块和二进制内容不展示。单个 ZIP 最大 64 MiB，JSONL 最大 8 MiB，每份最多 20,000 行、5,000 条可见记录，每次最多 16 份。压缩包读取失败可解压后选择 JSONL。

## 示例与功能边界

- 离线模式的[初始四个项目](docs/overview.png)是合成示例，可试用流程分支、筛选、统计、模拟追问与视图联动。导入后可从左下角在示例和快照之间切换。
- 点击音乐图标选择本地音频，关闭面板后可继续播放。桌面版各工作区中都能启动应用和整理真实文件。
- 真实快照的流程按轮次展示，不能从历史记录可靠还原的并行依赖不会凭空补齐。只读、导入和示例模式均不会向 DSH 原会话发消息或提交审批。

| 流程图 | 会话详情 |
| --- | --- |
| ![项目流程](docs/flow.png) | ![会话详情](docs/conversation.png) |

## 实验性 DSH Web 静态插件

仓库根目录是 Cordis 插件包 `dsh-plugin-xiyudesk`。按上游 Web profile 的方式注册静态路由 `/xiyudesk/`，请保留末尾的斜杠。已测试注册与卸载的接口约定，尚未在真实 DSH profile 安装验证。若使用独立测试环境，可从仓库根目录执行以下命令。

```powershell
dsh plugin --profile web add "link:$((Get-Location).Path)"
```

此静态插件只提供离线页面资源，不读取宿主的会话库。Windows 原会话交互插件位于 `bridge/`，安装与启用方式见上文。也可按上面的独立启动方式使用，无需修改 DSH。

## 本地测试

自动化测试使用合成数据、模拟 SDK 进程与本机临时端口，无需 API 密钥。Windows 联调使用官方 DSH 0.3.0-rc.4 的 SDK 和独立宿主配置，模型服务只监听本机。在模拟桌面层中用 WebView2 验证了原会话追问、工具审批与停止。测试还覆盖宿主重启后恢复历史、排队、失败续跑和用量统计。尚未用付费 API 做公网验证。

```powershell
npm test
npm ci --ignore-scripts
npx playwright install --only-shell chromium
npm run test:ui
dotnet restore windows/XiyuDesk.csproj --locked-mode
dotnet build windows/XiyuDesk.csproj -c Release --no-restore -warnaserror
dotnet run --project windows/tests/EndpointTests.csproj -c Release
./windows/package.ps1
```

Windows 测试用独立临时目录验证预览、移动与恢复，应用启动使用模拟入口。打包脚本在 x64 Windows 和 .NET 8 SDK 环境下生成 `artifacts/XiyuDesk-0.5.0-win-x64.zip`。

## 开源许可

本项目由社区独立开发，采用 [MIT 许可证](LICENSE)，允许商业使用、修改和再分发。复制或分发软件及其实质性部分时，请保留版权与许可声明。

插件注册方式和 Windows 桌面挂载思路参考 [wellorbetter/dsh-desktop-mode](https://github.com/wellorbetter/dsh-desktop-mode/tree/af17ee8a7fcf1c45dfdd771cc9eea4edb26bcdf2)，保留了 [上游 MIT 声明](docs/dsh-desktop-mode.LICENSE)。WebView2、DSH 等外部组件遵循各自的许可。
