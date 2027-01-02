# 汐屿桌面 · XiyuDesk

[![检查](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml/badge.svg)](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml)
[![MIT 许可](https://img.shields.io/badge/license-MIT-2c798c)](LICENSE)
![Windows x64](https://img.shields.io/badge/Windows_10_%2F_11-x64-2563eb)

**把 DeepSeek Harness（DSH）的项目进度、待处理事项和 Token 用量放到 Windows 桌面上。** 选中项目就能看到任务卡在哪一步，点进流程节点可以查看对应消息。开启双向交互后，可以直接在桌面上追问、审批或停止本轮执行。

[获取 Windows 构建](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml?query=branch%3Amain) · [使用手册](https://github.com/Y-ian-0729/XiyuDesk/blob/main/docs/guide.md) · [组件市场](docs/component-market.md) · [反馈问题](https://github.com/Y-ian-0729/XiyuDesk/issues)

![Windows 原生项目总览，示例项目按状态展示进度、待办与 Token 分布](docs/native-home.png)

**0.29.0 预览版**　默认使用 Windows 原生控件，无需 WebView2。首次启动展示示例项目，默认不连接 DSH。只想用桌面组件时，可以独立运行汐屿。下方[实测结果](#内存与稳定性)包含 24 小时长测中发现的问题。

## 快速上手

适用于 Windows 10 22H2 / Windows 11 x64。构建包自带 .NET 10 桌面运行时和 Node.js 24，建议用普通用户账户运行。

1. 登录 GitHub，打开 [Checks](https://github.com/Y-ian-0729/XiyuDesk/actions/workflows/check.yml?query=branch%3Amain)，选择目标版本通过检查的记录。在页面底部 **Artifacts** 下载 `XiyuDesk-windows-x64`。仓库的 **Code → Download ZIP** 提供源码。
2. 解压外层文件，用 PowerShell 运行 `Get-FileHash .\*.zip -Algorithm SHA256`，逐个与同名 `.sha256` 核对。请从可信构建获取文件，摘要只能校验文件完整性。
3. 将主程序解压到独立目录，将配套的离线市场解压到它的上一级。**两个 ZIP 请取自同一次构建**，以便主程序验证组件签名。只体验基础工作台可以先跳过市场。

```text
汐屿/
├─ XiyuDesk-0.29.0-win-x64/
│  ├─ XiyuDesk.exe
│  └─ install.cmd
└─ XiyuDesk-Market/
   ├─ catalog.json
   ├─ notes.xiyu
   └─ …
```

双击主程序目录下的 **XiyuDesk.exe** 即可便携运行。也可以运行 `install.cmd` 安装到当前用户的开始菜单。更新或卸载前从托盘退出，卸载使用 `uninstall.cmd`。个人设置、媒体副本与整理记录保留在 `%LOCALAPPDATA%\XiyuDesk`。详见 [Windows 安装与更新](windows/README.md)。

### 放置第一张桌面卡片

点击「系统桌面」→「＋ 组件库」，选择「便签」下载安装并打开，再点「固定到桌面」。拖动标题栏调整位置，拖动下沿改变大小。默认保留 Windows 壁纸和桌面图标，卡片可以直接交互。

全新安装时，可选组件由你逐个添加。**关闭卡片**只将它移出当前布局。**卸载组件**需要在组件市场中确认，保留已保存的布局和资料。安装、更新和卸载均无需重启工作台。

| 想做什么 | 可以用哪些组件或操作 |
| --- | --- |
| 安排一天的工作 | 将日历、待办、便签、倒数日和专注计时放到桌面 |
| 整理应用与文件 | 把常用应用拖进 Dock，用「桌面整理」预览分类后再移动文件 |
| 一台电脑使用多个屏幕 | 用「跨屏工作台」分别保存布局，给不同屏幕安排独立的卡片和场景 |
| 根据工作状态改变布局 | 在[联动工作室](docs/studio.md)配置触发条件，也可以[分享主题](docs/community.md) |
| 监测资源使用 | 查看[系统与应用资源](docs/resource-monitor.md)，了解哪些组件数据可以直接测量 |
| 查看日记与学习卡片 | 连接[墨忆日记](docs/moyi.md)和[哪里不会点哪里（KMP）](docs/kmp.md)，按需开启[同步](docs/links.md)与[独立讲解](docs/tutor.md) |

## 跟随已有 DSH 会话

先从组件市场安装并打开「DSH 会话」。选择**只读同步**，即可查看本机支持的会话。项目总览显示各项目状态和用量，流程图显示当前结论和待处理步骤，切到「消息详情」可以追溯 DSH 公开的过程消息。只读模式不会向原会话发送指令。

![示例项目的流程图，左侧切换项目，右侧查看当前结论、步骤状态和待处理事项](docs/native-graph.png)

截图使用内置示例数据。真实会话可能包含项目路径、工具输出和敏感信息，在录屏、投屏或分享截图前请检查可见内容。每次启动需重新选择连接方式。

## 直接操作 DSH 原会话

需要单独安装并初始化官方 DSH 桌面版。只读查看和使用其他桌面组件都可以跳过这一步。

1. 等当前任务结束，从系统托盘完全退出 DSH。
2. 运行主程序目录里的 [install-bridge.cmd](install-bridge.cmd)。它会备份并修改 DSH 的 `desktop` 插件配置，在本机安装汐屿桥接插件。
3. 重新启动 DSH 并保持后台运行。在汐屿的「DSH 会话」中选择「启用双向」，确认显示「双向在线」。
4. 选中目标会话，核对项目和权限后再发送。运行中提交的追问进入原队列。可按会话状态继续执行、允许或拒绝单次审批，或停止本轮。

**双向操作会影响真实任务，可能调用工具并消耗模型额度。** 首次尝试建议使用独立测试会话。可随时切换只读。要移除桥接插件，请退出 DSH 后运行 `.\install-bridge.cmd --remove`。单独卸载汐屿或会话组件会保留该插件。

## 内存与稳定性

0.29.0 的 Windows 宿主直接处理示例、离线归档和受支持的本地 v4 JSONL 只读同步。双向交互、部分格式兼容、组件签名校验与联网服务仍按需启动 Node.js。

| 测试场景 | 指标 | 目标 | 实测 | 结果 |
| --- | --- | ---: | ---: | --- |
| 基础主页 | 稳态专用工作集 | ≤ 30 MiB | 13.49 MiB | 通过 |
| 7 个常用组件 | 稳态专用工作集 | ≤ 40 MiB | 18.55 MiB | 通过 |
| 5 组短测 | 专用工作集 / 专用提交量峰值 | ≤ 70 / 85 MiB | 54.02 / 64.97 MiB | 通过 |
| 24 小时双窗全组件 | 专用工作集 / 专用提交量峰值 | ≤ 70 / 85 MiB | 56.605 / 117.359 MiB | **未通过** |

**24 小时测试已跑完，专用提交量仍超出预算。** 25 个组件与 12,000 条合成事件同时加载，6 个一分钟采样窗口出现超预算峰值。内存和句柄增长告警仍需排查，现有数据无法定位具体模块。

数据来自 Windows x64 隔离环境，约每 100 毫秒采样一次工作台进程树。稳态取阶段后半段的中位数，常用组合列出两组中的较高值。测试使用离屏窗口，不计入独立 DSH、显存和外部采样器。实际使用会受输入法、媒体播放和外部服务影响，表中目标不构成硬性上限。

[短测明细](https://github.com/Y-ian-0729/XiyuDesk/blob/main/docs/verification-0.29-short.md) · [24 小时报告](https://github.com/Y-ian-0729/XiyuDesk/blob/main/docs/verification-0.29-24h.md) · [性能模式与复测方法](docs/performance.md)

## 从源码运行

Windows 开发建议安装 Git、Node.js 24 和 .NET 10 SDK。在 PowerShell 中运行以下命令。

```powershell
git clone https://github.com/Y-ian-0729/XiyuDesk.git
Set-Location XiyuDesk
npm ci --ignore-scripts
npm run desktop
```

也可以运行 `npm start` 打开网页预览。桌面固定、多屏及系统集成请在 Windows 原生版中验证。

| 任务 | 命令 |
| --- | --- |
| 运行 Node.js 测试 | `npm test` |
| 运行浏览器测试 | 首次执行 `npx playwright install chromium`，然后运行 `npm run test:ui` |
| 验证 Windows 宿主接口 | `dotnet run --project windows/tests/EndpointTests.csproj -c Release` |
| 构建主程序和离线市场 | `.\windows\package.ps1`，产物写入 `artifacts\` |

欢迎提交 Issue 或 Pull Request。反馈问题时请附 Windows、汐屿和 DSH 版本、连接模式与最短复现步骤。请移除密钥、真实会话、私人路径和个人文件。开发组件可参考[扩展接口](docs/extensions.md)和[市场发布说明](docs/component-market.md)。

## 许可与致谢

汐屿由社区独立开发，与 DSH 官方无隶属关系。项目采用 [MIT 许可证](LICENSE)，允许商用、修改与再分发。复制或分发软件及其实质性部分时，请保留版权与许可声明。

插件注册与 Windows 桌面挂载参考了 [wellorbetter/dsh-desktop-mode](https://github.com/wellorbetter/dsh-desktop-mode/tree/af17ee8a7fcf1c45dfdd771cc9eea4edb26bcdf2)，保留[上游 MIT 声明](docs/dsh-desktop-mode.LICENSE)。Windows 媒体会话涉及 [Windows SDK 许可](https://aka.ms/WinSDKLicenseURL)。随包的 Node.js 与 .NET 许可分别位于 `licenses/` 和 `runtime/dotnet/`。DSH、外部应用与第三方组件各自遵循其许可。
