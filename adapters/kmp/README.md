# 汐屿卡片 · DSH 连接器 0.15.0

让同一台 Windows 电脑上的「哪里不会点哪里」学习卡片和汐屿桌面双向同步。支持新建、编辑、删除、复习分档及下次复习日期。独立安装，不需要修改原插件，也不使用 DSH 的模型、任务、审批或会话消息接口。原版 KMP 的临时自测草稿仍只留在原插件。连接器的复习进度由汐屿卡片库和汐屿桌面共享。

## 安装到 Windows 版 DSH

1. 首次使用先打开一次 DeepSeek Harness 桌面版完成初始化。等正在执行的任务结束后，通过托盘完全退出 DSH。
2. 在存放 `dsh-plugin-xiyu-kmp-link-0.15.0.tgz` 的文件夹里打开 PowerShell，运行以下命令。安装包会复制到固定位置，便于以后更新 DSH。自定义安装位置时，请相应修改第一行。

```powershell
$cli = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
if (-not (Test-Path -LiteralPath $cli)) { throw '未找到 DeepSeek Harness 桌面版 CLI' }
$file = 'dsh-plugin-xiyu-kmp-link-0.15.0.tgz'
$dir = Join-Path $env:LOCALAPPDATA 'XiyuDesk\plugins\kmp\0.15.0'
New-Item -Path $dir -ItemType Directory -Force | Out-Null
$archive = Join-Path $dir $file
Copy-Item -LiteralPath (Join-Path $PWD $file) -Destination $archive -Force -ErrorAction Stop
$spec = 'dsh-plugin-xiyu-kmp-link@file:' + $archive.Replace('\', '/')
& $cli plugin --profile desktop add $spec --config.package-import-method=copy --config.offline=true --config.ignore-scripts=true
if ($LASTEXITCODE -ne 0) { throw '安装失败，请查看上方 DSH 的诊断信息' }
```

3. 重新打开 DSH。左侧栏底部选择「汐屿卡片库」，选中有 KMP 卡片的工作区，核对卡片后点击「连接此工作区」。已有会话也可以从会话顶栏「汐屿卡片」进入。若原插件早期仅保存到了会话，请在该会话顶栏改选「当前会话卡片（兼容早期记录）」。
4. 在汐屿桌面打开「哪里不会点哪里」的同步设置，确认绑定这个来源。首次连接请核对两端卡片，发生冲突时在汐屿桌面选择保留的版本。后续无需手动导入导出。

只安装此连接器也能在 DSH 内使用卡片库。使用原版 KMP 时，请按该项目自己的许可与 DSH 版本要求另行安装。此包采用 MIT 许可，不包含原版 KMP 的源码、图标或其他素材。

## 使用与隐私

- 一次连接一个工作区或会话。首次手动启用，重开 DSH 后自动恢复。同步期间 DSH 客户端和汐屿桌面需要同时运行。前台通常每 1.2 秒检查一次，后台节流、睡眠和重连可能延长等待时间。
- 在卡片库点击「查看答案」，可选「再学」「熟悉」或「掌握」更新复习日期。同步只包含问题、答案、来源、卡片标识、复习日期和间隔。工作区或会话的实际路径和标识不会写入同步文件。
- 只建议在同机私有环境使用。数据及恢复副本是当前 Windows 用户下的明文文件，位于 `%LOCALAPPDATA%\XiyuDesk\links-v1\`。开启同步前请确认卡片正文和来源不含不应共享的信息。
- 单个来源最多 240 张卡片，问题、答案、来源分别最多 512、32000、4000 个字符，单份 JSON 最多 6 MiB。原始卡片存储缺失、格式异常或容量不足时会暂停。请先检查原插件和存储空间，不会截断卡片。
- 桌面回写前保存最近一次卡片和复习进度快照。可在 DSH「汐屿卡片库」点击「恢复上次同步前」。恢复会同步到桌面，恢复前的当前卡片也会另存。恢复范围为同步字段，原插件独有字段（例如已删除卡片的原始创建时间）不在恢复范围内。
- 如需更换工作区或卸载，先在汐屿桌面关闭该连接，再在 DSH 卡片库「断开连接」。断开会尝试清理本连接的 `kmp.peer.json`，不会清空卡片、桌面副本、浏览器中的复习进度或本地恢复文件。若要移除恢复文件，请先确认两个应用都已断开，再按需清理同目录下的 `kmp.recovery-*.json` 和 `kmp.before-restore-*.json`。

## 卸载

完全退出 DSH 后在 PowerShell 运行以下命令。

```powershell
$cli = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
& $cli plugin --profile desktop remove dsh-plugin-xiyu-kmp-link --config.offline=true --config.ignore-scripts=true
```

## 开发与兼容性

源码目录用 Node.js 22.15 以上运行 `npm test`，用 `npm pack` 生成独立安装包，无需安装生产依赖。DSH 通过公开客户端插槽、Typert 服务及本机文件交换数据。KMP 兼容层使用 v0.1.1 的本地卡片格式，若原插件改变存储结构或桌面版更改客户端接口，需要重新验证。未支持自动绕过 DSH 的版本检查。
