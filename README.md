# 汐屿桌面 · XiyuDesk

[![检查](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml/badge.svg)](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-2c798c)](LICENSE)

面向 Windows 的 DeepSeek Harness 项目工作台。左侧选项目，右侧在流程图和会话详情之间切换。点击某一步可以定位对应的执行记录。

**0.2.0 开发版** 新增可选的 Windows 实时模式，支持独立 DSH 项目的多轮追问、执行记录与用量统计。默认启动仍为离线模式，示例和导入记录均不会调用模型。

![实时项目总览，使用本地模拟数据](docs/live.png)

## 启动

需要 Node.js 22.15 或更高版本，建议使用 Node.js 24。浏览器版无需安装依赖。

```powershell
git clone https://github.com/Y-ian-0729/XiyuDesk.git
Set-Location XiyuDesk
npm start
```

打开 [本地工作台](http://127.0.0.1:47185/)。按 Ctrl+C 停止服务。端口冲突时可先设置环境变量 `XIYU_PORT`。

Windows 10/11 另需 .NET 8 SDK 和 WebView2 Runtime。双击根目录的 [`start.cmd`](start.cmd) 或运行 `npm run desktop`，本地服务会分配独立端口，宿主退出时一起关闭。第一次运行需要还原 WebView2 的 NuGet 依赖。

默认打开普通窗口。右键托盘图标可以选择实验性的「固定到桌面」，双击托盘图标恢复窗口。固定模式用于查看，输入前先还原。部分 Explorer 版本可能遮挡固定层。详见 [Windows 宿主](windows/README.md)。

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

- 每个实时项目使用[官方 DSH SDK](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/sdk/client/README.zh.md) 的独立进程和新会话。后续问题沿用项目上下文。不会连接 DSH 窗口中已有的会话，也不会读取个人会话库、复用登录或自动发送导入记录。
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
- 拖拽 Dock 图标可以调整顺序。点击音乐图标选择本地音频，关闭面板后可继续播放。其他应用入口用于演示，暂不启动外部程序或移动桌面文件。
- 真实快照的流程按轮次展示，不能从历史记录可靠还原的并行依赖不会凭空补齐。工具审批回传、桌面文件分类与已有 DSH 会话同步仍在计划中。

| 流程图 | 会话详情 |
| --- | --- |
| ![项目流程](docs/flow.png) | ![会话详情](docs/conversation.png) |

## 实验性 DSH 插件

仓库根目录是 Cordis 插件包 `dsh-plugin-xiyudesk`。按上游 Web profile 的方式注册静态路由 `/xiyudesk/`，请保留末尾的斜杠。已测试注册与卸载的接口约定，尚未在真实 DSH profile 安装验证。若使用独立测试环境，可从仓库根目录执行以下命令。

```powershell
dsh plugin --profile web add "link:$((Get-Location).Path)"
```

插件只提供离线页面资源，不读取宿主的会话库。实时模式需使用独立启动器。也可按上面的独立启动方式使用，无需修改 DSH。

## 本地测试

自动化测试使用合成数据、模拟 SDK 进程与本机临时端口，无需 API 密钥。Windows 实机联调使用已安装的官方 DSH SDK 与只监听本机的模拟模型服务，已验证两轮上下文、事件和用量统计。尚未用付费 API 做公网验证。

```powershell
npm test
npm ci --ignore-scripts
npx playwright install --only-shell chromium
npm run test:ui
dotnet restore windows/XiyuDesk.csproj --locked-mode
dotnet build windows/XiyuDesk.csproj -c Release --no-restore -warnaserror
dotnet run --project windows/tests/EndpointTests.csproj -c Release
```

## 开源许可

本项目由社区独立开发，采用 [MIT 许可证](LICENSE)，允许商业使用、修改和再分发。复制或分发软件及其实质性部分时，请保留版权与许可声明。

插件注册方式和 Windows 桌面挂载思路参考 [wellorbetter/dsh-desktop-mode](https://github.com/wellorbetter/dsh-desktop-mode/tree/af17ee8a7fcf1c45dfdd771cc9eea4edb26bcdf2)，保留了 [上游 MIT 声明](docs/dsh-desktop-mode.LICENSE)。WebView2、DSH 等外部组件遵循各自的许可。
