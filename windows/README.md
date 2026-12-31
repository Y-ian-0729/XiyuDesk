# 汐屿桌面 Windows 宿主

宿主使用 .NET 8 WinForms 和 Microsoft Edge WebView2。默认打开可缩放的普通窗口。需要 Windows 10 22H2 或 Windows 11、.NET 8 SDK 和 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。使用普通用户账户运行。

## 构建与测试

在仓库根目录执行以下命令。最后一条命令只测试地址规则，不会打开窗口或挂载桌面。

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

## 实验性桌面层

1. 工作台加载成功后，在通知区域右键单击「汐屿桌面」图标，选择「固定到桌面（实验）」并确认。
2. 该模式用于查看。双击托盘图标或选择「还原普通窗口」后可输入。选择「退出汐屿」关闭宿主。
3. 固定只影响当前汐屿窗口，不操作桌面图标、不注册开机启动、不接管键盘。若桌面视图不可用或 DPI 模式不匹配，保留普通窗口。部分 Explorer 版本的图标层可能会遮挡工作台。更改显示器配置前请先还原窗口。

桌面层借鉴 [dsh-desktop-mode 的窗口挂载思路](https://github.com/wellorbetter/dsh-desktop-mode/blob/af17ee8a7fcf1c45dfdd771cc9eea4edb26bcdf2/tools/native/dsh-desktop-input.cs)。宿主独立实现，固定模式尚需交互式 Windows 桌面验证。关于跨进程窗口的 DPI 限制和浏览器能力收敛，参见 [SetParent 文档](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-setparent) 与 [WebView2 宿主开发指南](https://learn.microsoft.com/microsoft-edge/webview2/concepts/security)。
