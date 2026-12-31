# 汐屿桌面 Windows 宿主

宿主使用 .NET 8 WinForms 和 Microsoft Edge WebView2。默认打开可缩放的普通窗口。需要 Windows 10 22H2 或 Windows 11、.NET 8 桌面运行时（源码构建使用 .NET 8 SDK）和 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。使用普通用户账户运行。

## 构建与测试

在仓库根目录执行以下命令。测试覆盖地址规则、桌面消息、应用库、Dock 存储、文件整理和桌面窗口层级。真实的文件操作仅发生在专用测试目录，启动应用使用模拟入口。

```powershell
dotnet restore windows/XiyuDesk.csproj --locked-mode
dotnet build windows/XiyuDesk.csproj -c Release --no-restore
dotnet run --project windows/tests/EndpointTests.csproj -c Release
```

## 启动

按仓库首页的说明启动汐屿本地服务。将下方示例端口替换为本次启动时输出的端口，保留结尾的斜杠。

```powershell
dotnet run --project windows/XiyuDesk.csproj -c Release --no-build -- http://127.0.0.1:51632/
```

- 仅接受一个参数，格式为 `http://127.0.0.1:<端口>/`。请只传入本机汐屿服务的地址。服务更换端口后需要重新启动宿主。
- WebView2 仅允许同源网页导航，禁止新窗口、外部协议、下载和外部拖入。媒体请求可使用同源的本地 Blob。服务停止后，托盘菜单中的「重新加载」可重试原地址。
- WebView2 配置位于 `%LOCALAPPDATA%\XiyuDesk\WebView2`。宿主不管理 Node 进程，退出时不会终止独立启动的服务。

## 应用库和桌面操作

通过 `start.cmd` 或 `start-live.cmd` 启动时，本地服务和宿主使用同一次启动的随机值校验 WebView2 消息，限定在工作台根页面。手工传入一个 URL 启动宿主只提供预览。浏览器和 DSH 静态插件没有原生操作通道。启动应用和移动文件均由宿主处理。

- 工作台从 Windows 应用文件夹读取应用名称和标识，按需提取图标。只接受当前应用列表中已有的标识，启动由 Windows 处理。窗口是否真正打开还取决于目标应用。
- 桌面文件由宿主从当前用户的桌面目录生成清单。页面只回传本次清单的标识和勾选项。移动前核对文件信息，按文件句柄执行同盘重命名，禁止覆盖目标。每次整理前先写入恢复记录。
- 固定后仍可使用启动、整理、撤销等操作。同步 DSH 会话需在应用内单独开启，宿主仅向当前工作台根页面提供本次启动的同步凭据。本机服务校验来源和凭据，只接受临时会话标识，不接受页面指定的文件路径。参见[同步说明](../README.md#跟随已有-dsh-会话)。
- 双向交互需要先运行 `install-bridge.cmd` 并重新启动 DSH。在「同步 DSH」中选择「开启双向交互」，无需配置独立 API 密钥。插件通过 DSH 进程内的会话控制器和事件网关处理追问、重试、单次审批及停止。服务端会核验当前选择、操作授权、宿主实例和有效请求。详见[使用与卸载说明](../README.md#直接操作-dsh-原会话)。
- 从源码构建压缩包可运行 `./windows/package.ps1`。输出位于 `artifacts`，其中的 WebView2 组件附带原始许可和声明。

## 实验性桌面层

1. 把工作台拖到目标显示器，右键单击托盘里的「汐屿桌面」，选择「固定到桌面并交互」并确认。
2. 工作台位于 Explorer 的桌面图标上方、普通窗口下方。可直接点击、拖动和输入，桌面图标的原位置不会改变。宿主会定期检查显示器工作区，尽量跟随屏幕和任务栏布局调整。
3. 选择「暂时显示桌面图标」可隐藏工作台，选择「显示固定工作台」继续操作。双击托盘图标或选择「还原普通窗口」可解除固定。选择「退出汐屿」关闭宿主。
4. 宿主只调整自身窗口，不注册开机启动或全局键盘钩子。桌面视图不可用或 DPI 模式不兼容时会保留普通窗口。若 Explorer 重启后显示异常，可退出后重新启动。

桌面层借鉴 [dsh-desktop-mode 的窗口挂载思路](https://github.com/wellorbetter/dsh-desktop-mode/blob/af17ee8a7fcf1c45dfdd771cc9eea4edb26bcdf2/tools/native/dsh-desktop-input.cs)。宿主独立实现。自动化测试使用独立窗口模拟桌面与图标层，实际体验可能随 Explorer 版本和显示器设置而异。关于跨进程窗口的 DPI 限制和浏览器能力收敛，参见 [SetParent 文档](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-setparent) 与 [WebView2 宿主开发指南](https://learn.microsoft.com/microsoft-edge/webview2/concepts/security)。
