# 汐屿桌面 · XiyuDesk

[![检查](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml/badge.svg)](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-2c798c)](LICENSE)

面向 Windows 的 DeepSeek Harness 项目工作台。左侧选项目，右侧在流程图和会话详情之间切换。点击某一步可以定位对应的执行记录。

**0.1.0 开发版** 支持离线读取 DSH 导出记录。可以在浏览器里使用，也可以通过 Windows 宿主打开。当前没有连接模型，输入框不会调用 DSH 或产生模型费用。

![项目总览，使用示例数据](docs/overview.png)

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

## 查看真实会话

1. 在 DSH 中使用 `/export` 导出会话。
2. 在「我的项目」旁点击「导入」，选择导出的 ZIP 或其中的 `session.v4.jsonl`。支持多选。
3. 从「会话总览」选择记录。详情按时间排列用户与助手的文本、工具参数与结果、步骤和轮次事件。点「全部展开」或按 Ctrl+F 查找。
4. 切到「流程图」查看最近四轮。点击节点后选「查看过程消息」定位到该轮。可添加临时备注，原文件保持不变。

**数据范围** 按会话快照统计用量。每个导出文件算一份快照，同一文件重复导入也会重复计数。输入、输出 Token 仅汇总导出文件中已报告的值，缺失时显示横线。不会从耗时推算进度或费用。

**隐私** 文件选择和解析都在当前页面完成。只读取 ZIP 根目录的会话记录，忽略附件。工具记录可能包含路径、参数和敏感输出，分享屏幕前请先检查。导入、备注、播放列表均保存在页面内存中，刷新后清除。请勿将个人导出包提交到仓库或问题区。

当前按 DSH v4 结构开发。仅查看可显示的文本和支持的事件类型。系统、开发者、推理块和二进制内容不展示。单个 ZIP 最大 64 MiB，JSONL 最大 8 MiB，每份最多 20,000 行、5,000 条可见记录，每次最多 16 份。压缩包读取失败可解压后选择 JSONL。

## 示例与功能边界

- 初始四个项目是合成示例，可试用流程分支、筛选、统计、模拟追问与视图联动。导入后可从左下角在示例和快照之间切换。
- 拖拽 Dock 图标可以调整顺序。点击音乐图标选择本地音频，关闭面板后可继续播放。其他应用入口用于演示，暂不启动外部程序或移动桌面文件。
- 真实快照的流程按轮次展示，不能从历史记录可靠还原的并行依赖不会凭空补齐。实时会话收发、授权回传与桌面文件分类仍在计划中。

| 流程图 | 会话详情 |
| --- | --- |
| ![项目流程](docs/flow.png) | ![会话详情](docs/conversation.png) |

## 实验性 DSH 插件

仓库根目录是 Cordis 插件包 `dsh-plugin-xiyudesk`。按上游 Web profile 的方式注册静态路由 `/xiyudesk/`，请保留末尾的斜杠。已测试注册与卸载的接口约定，尚未在真实 DSH profile 安装验证。若使用独立测试环境，可从仓库根目录执行以下命令。

```powershell
dsh plugin --profile web add "link:$((Get-Location).Path)"
```

插件只提供页面资源，不读取宿主的会话库。也可按上面的独立启动方式使用，无需修改 DSH。

## 本地测试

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
