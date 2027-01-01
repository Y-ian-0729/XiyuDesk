# Windows 常驻内存回归测试

在 Windows x64 的交互式会话使用 .NET 10 SDK、WebView2 和项目要求的 Node 版本。从仓库根目录执行，每次修改 `windows/*.cs` 后重新编译。

```powershell
dotnet build test/resident/Resident.csproj -c Release
node test/resident/check.mjs --seconds 15 --enforce
node test/resident/check.mjs --width 3840 --height 2160 --resources --seconds 30 --enforce-commit
node test/resident/check.mjs --resources --switch --seconds 10
node test/resident/check.mjs --all --seconds 10
```

- 默认先隔离构建签名市场，再启动独立 Node 服务及由实际 `windows/*.cs` 与测试入口编译的 WinForms 宿主。检查示例总览、趋势切换、星标和偏好保存。默认客户区 1440×900，每个稳态阶段 10 秒，可设 3 至 180 秒。
- `--resources` 从临时市场安装资源监控。检查首轮进程数据、按自身 PID 搜索、暂停、恢复、返回。离屏绘制时每两秒主动重绘监控。仅在内存中读取实时进程数据，不保存进程列表、窗口内容或截图。
- `--resources --cycles 20` 在常规检查后连续 20 次打开监控，每轮等待读取到进程统计并完成重绘，再关闭面板并确认控件已销毁。观察 cycles 阶段的瞬态峰值以及 afterCycles 阶段的稳态读数。
- `--switch` 从示例项目打开完整版，验证四档切换和持久化、项目页和总览中的未发送草稿均能阻止释放、清空合成草稿后安全返回。检查浏览器释放和原生页交互。
- `--all` 安装目录中的全部组件，核对 WebView2 主页已识别全部组件 ID 和 4 个示例项目。此场景测量全部安装后的默认主页，不代表同时使用每项功能。与 `--resources`、`--switch`、`--shot` 互斥。
- `--release <目录>` 使用可信解压包的真实启动器、运行时、脚本和本地离线市场。请使用对应版本源码编译测试宿主。`--runtime <目录>` 只使用可信解压包的启动器和运行时，其余使用当前源码。两者互斥。启动器和 Node 复制到临时目录，临时启动脚本指向隔离服务。
- `--shot <新建.png>` 只能截取未安装任何组件的示例总览控件。截图会额外分配全屏位图，请单独运行，不用这次结果判断内存达标。
- `--enforce` 要求所有阶段专用工作集采样峰值不超过 100 MiB 且无缺样。`--enforce-commit` 还要求私有提交量采样峰值不超过 100 MiB。超标返回非零。无这些选项时仍会验证交互、预期进程构成和稳态采样完整性。

## 读数与局限

外部观察进程按 100 ms 目标间隔，从启动开始读取整棵进程树的 Windows `PROCESS_MEMORY_COUNTERS_EX2`，先逐进程求和再计算峰值。输出为逐阶段 JSON。专用工作集是当前物理驻留的私有页，私有提交量还包含未驻留的已提交私有内存。稳态取该阶段后半段采样的中位读数，分项对应工作集中位样本。采样间隙的短峰值可能未捕获。观察进程、生成市场和安装组件的准备进程不计入结果。

客户区位于屏幕外，遇到 Windows 裁剪时，通过原控件的客户区 DC 执行完整绘制。该测试不覆盖实际固定桌面、多屏显示合成、独立显存或真实 DSH 会话。高对比度、读屏器等导致回退到完整版时，要求原生主页的用例会直接报错。

桌面路径、应用目录、播放器、偏好、组件、浏览器资料均隔离。服务仅绑定本机回环地址，不注册 DSH、会话镜像、外部模型或内容同步连接器。
