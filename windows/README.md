# 汐屿桌面 Windows 宿主

宿主面向 Windows 10 1809 及以上版本，使用 .NET 10 WinForms 和 Microsoft Edge WebView2。Windows x64 完整发行包附带 Node.js、.NET 桌面运行时和 Windows Runtime 接口所需的程序集。请使用普通用户账户运行，确保已安装 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。

## 便携使用与安装

- **便携使用**　完整解压可信来源的发行包，双击根目录的 `XiyuDesk.exe`。`windows\XiyuDesk.exe` 是宿主组件，由启动器传入本地服务地址。
- **安装**　双击解压目录内的 `install.cmd`，阅读提示并输入 `Y`。安装程序会按 `SHA256SUMS.txt` 逐个校验文件，将应用安装到 `%LOCALAPPDATA%\Programs\XiyuDesk`，并在当前用户的开始菜单创建「汐屿桌面」及「卸载汐屿桌面」。不需要管理员权限。安装后由你决定何时启动、是否安装 DSH 插件。
- **更新**　先从托盘退出汐屿，备份设置与重要文件，再从解压好的新发行包运行 `install.cmd`。新文件全部通过校验后才会切换版本。若替换应用或创建快捷方式失败，安装程序会尝试回退到原版本。
- **卡片同步**　等待正在运行的任务完成，再退出 DSH。双击发行包中的 `install-kmp.cmd`，重新打开 DSH 选择「汐屿卡片库」，再在汐屿「数据同步」确认工作区。移除卡片连接器用 `install-kmp.cmd --remove`。详见[数据同步](../docs/links.md)。
- **卸载**　从托盘退出汐屿，选择开始菜单里的「卸载汐屿桌面」，也可运行 `uninstall.cmd`。仅移除应用、配套快捷方式及匹配的登录启动项。若需同时移除独立安装的 DSH 插件，请先退出 DSH，再从安装目录执行 `.\install-bridge.cmd --remove`。

本地设置、WebView2 配置和整理记录保存在 `%LOCALAPPDATA%\XiyuDesk`。更新和卸载都会保留这个目录与 DSH 会话。安装目录中额外添加或修改过的文件会保留在 `%LOCALAPPDATA%\Programs\.xiyu-old-<随机标识>` 下，请按提示检查。安装程序遇到未识别的同名目录、目录链接或已更改的管理记录时会停止。包内清单用于核对文件完整性，请另行确认发行包的来源。

### 主题市场

在顶栏「主题市场」收藏、预览和套用主题，或在「分享桌面」保存到本机、导出桌面包和复制分享码。导出时需要你在 Windows 另存为窗口选择本机保存位置。主题文件使用 `.xiyu.json` 后缀，组件文件使用 `.widget.json`。导入后先展示预览，再由你决定是否套用。套用覆盖当前方案和壁纸，本次运行可撤销最近一次套用。

扩展与本机收藏保存在 `%LOCALAPPDATA%\XiyuDesk\market-v1.json`，最多 8 MiB。分享桌面默认不附自选壁纸。请核对扩展定义中的清单文字、时区和作者信息，确认有权分享。社区连接可选，默认关闭。参见 [社区部署](../docs/community.md) 和 [扩展接口](../docs/extensions.md)。

### 本机软件组件与授权

启动 Windows 工作台后，播放器和下载目录组件可独立于 DSH 使用。规则和绑定保存在 `%LOCALAPPDATA%\XiyuDesk\studio-v1.json`，最多 256 KiB。授权目录和本机路径另存于同目录的 `download-folders-v1.json`。这些设置以明文保留在当前用户的电脑上。请勿公开这两个文件。

- **播放器**　先在网易云音乐、QQ 音乐或其他播放器中启用系统媒体控制并开始播放，再从组件设置选择媒体源。Windows 提供[媒体会话列表](https://learn.microsoft.com/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager)和[各会话的播放能力](https://learn.microsoft.com/uwp/api/windows.media.control.globalsystemmediatransportcontrolssession)。如果自动识别失败，手动选择对应的源。程序显示该源报告的曲目、艺人和可用按键。目标离线或同源会话重名时停止控制，请关闭多余的播放窗口再试。播放器未接入系统媒体会话时，可以使用应用快捷入口。
- **下载文件夹**　在选择窗口授权百度网盘等下载工具的本机保存目录。最多授权 16 个目录，支持本机固定盘和可移动盘的普通文件夹。只枚举第一层的前 2048 项，跳过隐藏、系统、离线和链接文件，按修改时间显示其中最新的 12 个文件。组件读取名称、大小和修改时间，不打开文件内容。临时文件标记来自常见下载后缀，体积增量是两次采样之间的差值，无法据此确认网盘服务器上的任务进度。更换目录或移动磁盘后如遇读取失败，请重新选择。取消访问时请在组件设置中撤销目录授权。

### 墨忆日记与知识卡片

Windows 版将日记和学习卡片分别以明文保存在本机设置目录的 `moyi-v1.json` 和 `kmp-v1.json`。两个文件各限 2 MiB，移除组件和卸载工作台都会保留。主题分享不包含这些内容。遇到无法解析的文件或不支持的版本时，宿主会保留原文件并拒绝覆盖。请在关闭工作台后备份重要数据。

工作台只导入你选择的文档，不扫描墨忆应用目录或 DSH 客户端的卡片库。导出使用 Windows「另存为」对话框。墨忆文本副本为 v2 JSON 文件，知识卡片为 Markdown 文件。每次导出上限为 2 MiB。请保管好导出的明文文件。

### 个性化与媒体

在工作台中按 Ctrl + Shift + L 编辑当前页面的组件位置与大小。按 P 或双击组件打开属性面板，按住 Shift 拖动可临时等比调整。旧布局保存在 `workspace-v1.json`，首次保存新样式后改用 `workspace-v2.json`。旧版程序仍读取升级前的快照。自选图片和音乐副本保存在同一用户目录下的 `media-v1`，随用户设置一同保留。媒体走受信 WebView 与本机服务的专用接口，不需要开启 DSH 同步。原文件移动后仍可使用已保存的副本。若不希望保留副本，请在工作台内分别移除各方案的图片并清空播放列表，等保存完成后再退出。

在顶栏「组件库」添加或移除面板，点「保存布局」应用到当前方案的当前页面。日历和待办联动，便签自动保存，倒数日按本地日期计算。移除组件会保留内容。各页面共用的待办、便签、目标与天气设置以明文保存在 `widgets-v1.json`，不随布局分享。系统资源监控只在本机采样，不保存历史记录。

天气默认关闭，不读取定位。选择城市或手动输入坐标，确认 [MET Norway 条款](https://api.met.no/doc/TermsOfService) 后才会联网。服务方会记录 IP 和所选坐标。可在天气面板中关闭联网，移除面板仅暂停刷新。预报缓存保存在 `weather-v1` 中。数据来自 MET Norway，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用，已翻译、取整。

## 登录与重复启动

安装版可在系统托盘菜单选择「登录时启动汐屿」，确认后仅为当前用户启用，默认关闭。它以普通桌面模式启动，可随时取消勾选。启动项位于 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 的 `XiyuDesk` 值。其他命令占用同名启动项时不会覆盖。

同一用户的同一 Windows 登录会话只运行一个工作台。再次手动启动会唤起原有窗口，保留当前内容和模式。若要切换预览、普通桌面或实时模式，请先退出原工作台再启动。登录启动遇到已有窗口时会静默退出。

## 构建与测试

从源码构建宿主需要 .NET 10 SDK。首次还原会获取指定版本的 [Windows SDK for .NET 引用包](https://learn.microsoft.com/windows/apps/desktop/modernize/winrt-apis-desktop-apps)。发布时请同时保留 `Microsoft.Windows.SDK.NET.dll` 和 `WinRT.Runtime.dll`。请在仓库根目录执行以下命令。测试使用独立目录、模拟媒体会话、模拟窗口和虚拟快捷方式，覆盖消息校验、播放器选择、下载授权、自动化配置、应用库、Dock、文件整理、固定与还原、跨进程唤起、偏好、安装更新与卸载回退。测试不会播放音乐、挂载真实桌面或写入真实的登录启动项。

```powershell
dotnet restore windows/XiyuDesk.csproj --locked-mode
dotnet build windows/XiyuDesk.csproj -c Release --no-restore
dotnet run --project windows/tests/EndpointTests.csproj -c Release
powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows/tests/SetupChecks.ps1
```

安装测试可选传入 `-Package <已解压的发行包目录>`，使用隔离目录额外演练一次完整安装和卸载。

## 源码预览

按仓库首页的说明启动汐屿本地服务。将下方示例端口替换为本次启动时输出的端口，保留结尾的斜杠。

```powershell
dotnet run --project windows/XiyuDesk.csproj -c Release --no-build -- http://127.0.0.1:51632/
```

- 预览时传入一个参数，格式为 `http://127.0.0.1:<端口>/`。请只传入本机汐屿服务的地址。服务更换端口后需要重新启动宿主。单独传入 `--check` 可检查宿主是否找到 WebView2 运行时和媒体组件所需的程序集，此时不会打开窗口或读取媒体会话。
- WebView2 仅允许同源网页导航，禁止新窗口、外部协议、下载和外部拖入。媒体请求可使用同源的本地 Blob。服务停止后，托盘菜单中的「重新加载」可重试原地址。
- WebView2 配置位于 `%LOCALAPPDATA%\XiyuDesk\WebView2`。宿主不管理 Node 进程，退出时不会终止独立启动的服务。

## 应用库和桌面操作

通过根目录的 `XiyuDesk.exe`、`start.cmd` 或 `start-live.cmd` 启动时，本地服务和宿主使用同一次启动的随机值校验 WebView2 消息，限定在工作台根页面。手工传入一个 URL 启动宿主只提供预览。浏览器和 DSH 静态插件没有原生操作通道。启动应用和移动文件均由宿主处理。

- 工作台从 Windows 应用文件夹读取应用名称和标识，按需提取图标。只接受当前应用列表中已有的标识，启动由 Windows 处理。窗口是否真正打开还取决于目标应用。
- 桌面文件由宿主从当前用户的桌面目录生成清单。页面只回传本次清单的标识和勾选项。移动前核对文件信息，按文件句柄执行同盘重命名，禁止覆盖目标。每次整理前先写入恢复记录。
- 固定后仍可使用启动、整理、撤销等操作。同步 DSH 会话需在应用内单独开启，宿主仅向当前工作台根页面提供本次启动的同步凭据。本机服务校验来源和凭据，只接受临时会话标识，不接受页面指定的文件路径。参见[同步说明](../README.md#跟随已有-dsh-会话)。
- 双向交互需要先运行 `install-bridge.cmd` 并重新启动 DSH。在「同步 DSH」中选择「开启双向交互」，无需配置独立 API 密钥。插件通过 DSH 进程内的会话控制器和事件网关处理追问、重试、单次审批及停止。服务端会核验当前选择、操作授权、宿主实例和有效请求。详见[使用与卸载说明](../README.md#直接操作-dsh-原会话)。
- 从源码构建压缩包可运行 `./windows/package.ps1`。输出位于 `artifacts`，其中的 WebView2 组件附带原始许可和声明。

## 实验性桌面层

1. 把工作台拖到目标显示器，右键单击托盘里的「汐屿桌面」，选择「固定到桌面并交互」并确认。
2. 工作台位于 Explorer 的桌面图标上方、普通窗口下方。可直接点击、拖动和输入，桌面图标的原位置不会改变。宿主会定期检查显示器工作区，尽量跟随屏幕和任务栏布局调整。
3. 选择「暂时显示桌面图标」可隐藏工作台，选择「显示固定工作台」继续操作。双击托盘图标或选择「还原普通窗口」可解除固定。选择「退出汐屿」关闭宿主。
4. 可在托盘选择「记住固定状态」并确认。下次启动只尝试一次，在原显示器上恢复固定。暂时显示图标不会清除这一偏好。若要取消自动固定，取消勾选或手动还原普通窗口。宿主只把偏好和显示器标识的摘要写入 `%LOCALAPPDATA%\XiyuDesk\window-v1.json`。固定偏好不会开启会话同步或双向交互。

## 异常恢复

- 显示器断开、桌面视图变化或 DPI 模式不兼容时，工作台会尝试保留当前网页并还原至可见窗口。若 Explorer 重启时销毁了窗口，宿主会尝试打开一次普通恢复窗口。宿主只调整自身窗口，不使用全局键盘钩子。
- 暂时无响应时请先等待。如果需要，可在托盘选择「重新加载」。手动重新加载会清除当前页面的临时草稿。
- 若 WebView2 进程退出、初始化超时或本地服务连接失败，可在恢复窗口选择「重新打开工作台」。恢复只打开首页，不会自动重发消息、重复审批或重新执行文件操作。未保存的草稿可能丢失。已提交的任务可能仍在执行，请先核对 DSH 会话或文件状态。
- 如果本地服务已停止，请从托盘退出后重新启动汐屿。若仍无法打开，请检查 WebView2 运行时以及当前用户对本地配置目录的写入权限。

桌面层借鉴 [dsh-desktop-mode 的窗口挂载思路](https://github.com/wellorbetter/dsh-desktop-mode/blob/af17ee8a7fcf1c45dfdd771cc9eea4edb26bcdf2/tools/native/dsh-desktop-input.cs)。宿主独立实现。自动化测试使用独立窗口模拟桌面与图标层，实际体验可能随 Explorer 版本和显示器设置而异。关于跨进程窗口的 DPI 限制和浏览器能力收敛，参见 [SetParent 文档](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-setparent) 与 [WebView2 宿主开发指南](https://learn.microsoft.com/microsoft-edge/webview2/concepts/security)。
