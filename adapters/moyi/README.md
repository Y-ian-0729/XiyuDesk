# 墨忆日记 · 汐屿本机双向连接

这个目录只包含汐屿适配器、接线脚本、合成数据测试和说明。构建需要自行提供已获授权的墨忆日记 0.5.1+5 Flutter 源码，并保留原工程的 packages 目录。本目录的开源许可不授予墨忆日记应用、品牌、字体或第三方依赖的再分发权。生成的 Windows 包供本机验证，未公开发布。

## 使用

完整步骤见 [Windows-guide.txt](Windows-guide.txt)。备份后彻底退出旧版，解压连接版并运行 `moyi_diary.exe`。核实墨忆里显示的是预期账号和数据，在「设置」中打开「汐屿工作台 · 双向同步」，随后在汐屿确认连接。标准版仍使用原应用的本机数据库。便携版按原应用的便携升级流程保留 `portable` 标记和数据，建议先在完整副本中验证。

开关默认关闭。首次确认只授权当前账号，切换账号即停止。双方同时运行时，墨忆通过 Hive 变更通知和每秒一次的文件检查更新内容，托盘运行也有效。完全退出时撤销当前发布，保留上次的授权和账号绑定，下次启动继续。停用开关可取消自动恢复。

| 内容 | 行为 |
| --- | --- |
| 普通文字日记 | 双向新增、更新和删除，保留标题、正文、时间、心情、天气与标签 |
| 带格式、附件、装饰或媒体的文字日记 | 只读文字投影，不发送媒体路径或格式数据 |
| 锁定、非文字日记 | 不投影。曾经同步过的记录保留保护标识，防止工作台将旧副本写回 |
| 简单计划 | 双向同步标题、日期、优先级和完成状态 |
| 有成本、闹钟、部分完成或关联项目的计划 | 只读投影 |

启用后，同一 Windows 用户下的程序可以读取本机明文副本。锁定原文、停用连接或切换账号不会自动删除此前已传播的内容。发现误操作时应先暂停两边同步，再核对原始资料与本机备份。

## 协议和边界

- 墨忆只在自己的进程内通过 Hive 读写，不直接打开另一个运行中实例的数据库。汐屿进程只读写 `%LOCALAPPDATA%\XiyuDesk\links-v1` 中的交换文件。没有额外监听端口或模型请求。
- `moyi.peer.json` 发布无账号信息的随机作用域、版本、最后确认的操作、文字与计划，以及保护标识。`moyi.desk.json` 是汐屿完整的合并目标。写入临时文件并刷新后替换目标文件。账号、作用域、版本、待确认操作、保护集合与本机内容均需吻合，才会应用差异。新增记录若与其他账号或类型的主键冲突，会暂停。
- 单个交换文件上限 6 MiB。汐屿的日记集合上限 2 MiB，最多 1000 篇，单篇正文上限 20000 个 UTF-16 代码单元。计划最多 60 条，标题上限 100 个，日期范围为 1900 年至 2099 年。超限或格式损坏时发布暂停状态，保留原库，不截断。Hive 日期按本机时间和毫秒精度回读。
- 每次工作台需要改写或删除墨忆记录时，先将受影响的旧记录保存到 `<墨忆数据库目录>\xiyu_recovery\<随机作用域>\<操作号>.json`。仅备份普通记录，文件为本机明文，未自动清理。旧日记的匹配 JSON 镜像改名为 `*.removed`，不递归删除文件夹。完整数据备份仍需使用墨忆原有功能。
- Hive 两个数据盒及磁盘镜像之间没有跨文件事务。写入前备份并重新验证版本，Hive 刷盘成功后才会确认。原应用的文件镜像属于尽力更新，镜像写入失败时以 Hive 为准。请勿并行启动两个版本指向同一数据库。

## 隔离构建

验证环境为 Windows x64、PowerShell 7、Flutter 3.44.1、Dart 3.12.1、Visual Studio C++ 桌面工具链及 Node.js。需要预先缓存 Flutter 依赖，首次 CMake 构建可能需要访问 NuGet。以下命令从汐屿仓库根目录运行。将 `$Source` 替换为自己的应用目录，`$Stage` 和输出压缩包路径必须尚未存在。

```powershell
$Source = 'D:\my-toolkit\apps\moyi_diary'
$Stage = Join-Path $PWD 'artifacts\moyi-local-build'
$OutputZip = Join-Path $PWD 'artifacts\MoyiDiary-0.5.1-XiyuLink-windows-x64.zip'
$Adapter = Join-Path $PWD 'adapters\moyi'
& "$Adapter\prepare.ps1" -Source $Source -Stage $Stage
& "$Adapter\wire.ps1" -Stage $Stage
Push-Location "$Stage\apps\moyi_diary"
try {
  $env:XIYU_INTEROP_SCRIPT = Join-Path $Adapter 'interop.mjs'
  dart analyze lib/src/xiyu_link.dart test/xiyu_link_test.dart
  if ($LASTEXITCODE) { throw 'Dart analysis failed' }
  flutter test --no-pub test/xiyu_link_test.dart -r expanded
  if ($LASTEXITCODE) { throw 'Adapter tests failed' }
  flutter build windows --release --no-pub --dart-define=MOYI_OFFLINE=true
  if ($LASTEXITCODE) { throw 'Build failed' }
} finally {
  Pop-Location
}
& "$Adapter\package.ps1" -Stage $Stage -OutputZip $OutputZip
```

`prepare.ps1` 只复制构建所需目录，排除环境文件、数据库和日志。`wire.ps1` 仅在隔离目录添加三个入口，分别为应用启动、设置开关和桌面退出。`package.ps1` 只收集已审核的运行时文件类型及用户说明。不要将构建暂存目录推送至代码仓库。

## 测试

测试始终在随机临时目录内初始化 Hive、镜像和交换目录，不启动应用主入口。覆盖显式授权、双向增删改、富文本与复杂任务保护、过期命令、账号切换、意外退出后的清理、格式损坏、回收备份、关闭重开 Hive 和真实定时轮询。设置 `XIYU_INTEROP_SCRIPT` 后还会让 Node 调用汐屿实际的 `server/links.js`，与 Flutter 进行双向交接，不启动网络服务。

联调时可将 `XIYU_FIXTURE_DIR` 指向单独的空测试目录，首个测试会生成 `moyi.peer.json`。只应在该测试目录放入约定的合成样本请求进行回放。建议日常测试只启用上述 Node 互操作用例。
