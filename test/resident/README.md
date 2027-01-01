# Windows 常驻内存回归

在 Windows x64 交互式会话使用 .NET 10 SDK 和项目要求的 Node 版本。从仓库根目录执行，每次修改宿主或探针后重新编译。测试使用临时目录、离屏窗口与合成历史，不安装到用户环境，也不操作真实 DSH 会话。

```powershell
dotnet build test/resident/Resident.csproj -c Release -warnaserror
$pkg = '..\output\汐屿-0.28.0\XiyuDesk-0.28.0-win-x64'
node test/resident/check.mjs --release $pkg --disk --seconds 8 --enforce-commit
node test/resident/check.mjs --release $pkg --resources --switch --cycles 3 --disk --seconds 4 --enforce-commit
node test/resident/check.mjs --release $pkg --turns 2000 --width 3840 --height 2160 --seconds 5 --enforce-commit
node test/resident/check.mjs --release $pkg --disk --turns 2000 --width 3840 --height 2160 --seconds 6 --enforce-commit
```

- 不传 `--release` 时在临时目录建立独立签名市场，服务使用本地源码。传入 `--release` 后，请将同一版本的可信发行包与配套离线市场并排放置。真实启动器、运行时和同源测试宿主复制到隔离目录。观察器与准备阶段不计入被测进程树。
- `--disk` 用发行包的生产服务入口。设置专用的临时会话目录，生成指定轮数的 v4 JSONL。默认路径用同样的事件驱动模拟桥。未提供轮数时不生成日志。
- `--all` 检查已安装的 25 个入口。加 `--board` 测试组件库的安装与卸载、桌面区域、常用卡片、全部 17 个常驻组件、示例项目、重开、六类高级面板与副屏传送。指定 `--turns 2000` 还会验证 12000 条事件与双屏同时打开 25 个组件。副屏是同一进程内具有独立身份和窗口的离屏模拟，未连接实体副屏。
- `--hold 60` 配合 `--turns 2000` 将双屏全组件阶段延长至 60 秒，结束时重新核对全部组件和记录数量。其他阶段沿用 `--seconds`。
- `--resources` 安装资源监控，检查首轮进程数据、按自身 PID 搜索、暂停、恢复、销毁。只在内存中读取实时进程数据。加 `--cycles 20` 重复开关 20 次。`--switch` 进入示例项目和详情，返回并等待后台服务退出。
- `--shot <新建.png>` 仅截取示例主页或挂载的合成卡片，不捕获屏幕。截图另行测试，位图分配不用于验收。

外部观察器每 100 毫秒读取一次整树 Windows PROCESS_MEMORY_COUNTERS_EX2，先逐进程求和再分别计算两种峰值。输出逐阶段 JSON。稳态取该阶段后半段的中位数。专用工作集与提交量不能相加。采样间隔内的短暂峰值可能未捕获。

`--enforce` 要求基础主页和常用组合的稳态专用工作集分别不超过 50 和 70 MiB，全阶段专用工作集峰值不超过 100 MiB。`--enforce-commit` 额外要求全部提交峰值不超过 100 MiB。缺样、未完成、观察到浏览器子进程或进程组成不符均会导致严格验收失败。
