# Windows PowerShell 5.1 / PowerShell 7. Keep this file UTF-8 with BOM.
[CmdletBinding()]
param([ValidateSet('Install', 'Uninstall')][string]$Action = 'Install')

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-XiyuPath([string]$Path) {
    $item = [IO.Path]::GetFullPath($Path)
    if ($item -notmatch '^[A-Z]:\\') { throw "仅支持本机安装目录。$Path" }
    while ($item) {
        try {
            if ([IO.File]::GetAttributes($item).HasFlag([IO.FileAttributes]::ReparsePoint)) {
                throw "检测到链接或重解析点，操作已取消。$item"
            }
        }
        catch [IO.FileNotFoundException] {}
        catch [IO.DirectoryNotFoundException] {}
        $item = [IO.Path]::GetDirectoryName($item)
    }
}

function Assert-XiyuTree([string]$Path) {
    Assert-XiyuPath $Path
    if (![IO.Directory]::Exists($Path)) { throw "找不到目录。$Path" }
    foreach ($child in [IO.Directory]::EnumerateFileSystemEntries($Path)) {
        $attrs = [IO.File]::GetAttributes($child)
        if ($attrs.HasFlag([IO.FileAttributes]::ReparsePoint)) { throw "不能操作目录链接。$child" }
        if ($attrs.HasFlag([IO.FileAttributes]::Directory)) { Assert-XiyuTree $child }
    }
}

function Get-XiyuDigest([string]$Path) {
    $digest = [Security.Cryptography.SHA256]::Create()
    try {
        $stream = [IO.File]::OpenRead($Path)
        try { return [BitConverter]::ToString($digest.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
        finally { $stream.Dispose() }
    }
    finally { $digest.Dispose() }
}

function Read-XiyuManifest([string]$Root) {
    $manifest = [IO.Path]::Combine($Root, 'SHA256SUMS.txt')
    Assert-XiyuPath $manifest
    if (![IO.File]::Exists($manifest) -or ([IO.FileInfo]$manifest).Length -gt 4194304) {
        throw '缺少有效的 SHA256SUMS.txt。请先完整解压 Windows 发行包。'
    }
    $bytes = [IO.File]::ReadAllBytes($manifest)
    $utf8 = [Text.UTF8Encoding]::new($false, $true)
    $lines = $utf8.GetString($bytes) -split '\r?\n'
    $rootNames = @('README.md','LICENSE','package.json','cordis.patch.yml','start.cmd','start-live.cmd',
        'install-bridge.cmd','install.cmd','uninstall.cmd','XiyuDesk.exe')
    $subdirs = @('web','windows','server','bridge','licenses','docs','runtime')
    # Older installed releases have no KMP connector. Validate them as before during upgrades.
    if ($lines -cmatch '^[a-f0-9]{64}  install-kmp\.cmd$') {
        $rootNames += 'install-kmp.cmd'
        $subdirs += 'adapters'
    }
    $entries = @{}
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($i -eq $lines.Count - 1 -and !$lines[$i]) { break }
        if ($lines[$i] -cnotmatch '^([a-f0-9]{64})  ([a-zA-Z0-9_.+ ()/-]+)$') {
            throw "安装清单第 $($i + 1) 行格式无效。"
        }
        $hash = $Matches[1]
        $name = $Matches[2]
        $segments = $name.Split('/')
        foreach ($part in $segments) {
            if (!$part -or $part.Trim() -cne $part -or $part.EndsWith('.') -or
                $part -match '^(con|prn|aux|nul|com[0-9]|lpt[0-9]) *(\.|$)') { throw "安装路径无效。$name" }
        }
        if (($segments.Length -eq 1 -and $name -cnotin $rootNames) -or
            ($segments.Length -gt 1 -and $segments[0] -cnotin $subdirs) -or $entries.ContainsKey($name)) {
            throw "安装清单路径重复或不受支持。$name"
        }
        $entries[$name] = $hash
    }
    foreach ($required in $rootNames + @('windows/setup.ps1','windows/XiyuDesk.exe',
        'server/start.js','web/index.html','bridge/package.json','runtime/node.exe','runtime/dotnet/dotnet.exe')) {
        if (!$entries.ContainsKey($required)) { throw "安装包缺少必要文件。$required" }
    }
    foreach ($directory in $subdirs) {
        if (!($entries.Keys -clike "$directory/*")) { throw "安装包缺少目录。$directory" }
    }
    return @{ Entries = $entries; Bytes = $bytes }
}

function Copy-XiyuPackage([string]$Source, [string]$Stage, $Manifest) {
    foreach ($name in $Manifest.Entries.Keys) {
        $from = [IO.Path]::Combine($Source, $name)
        $to = [IO.Path]::Combine($Stage, $name)
        Assert-XiyuPath $from
        Assert-XiyuPath $to
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to))
        [IO.File]::Copy($from, $to, $false)
        if ((Get-XiyuDigest $to) -cne $Manifest.Entries[$name]) {
            throw "文件校验失败，未替换已安装版本。$name"
        }
    }
    [IO.File]::WriteAllBytes([IO.Path]::Combine($Stage, 'SHA256SUMS.txt'), $Manifest.Bytes)
}

function Assert-XiyuTemporary([string]$Path, [string]$Parent) {
    $actual = [IO.Path]::GetFullPath($Path)
    if ([IO.Path]::GetDirectoryName($actual) -ne [IO.Path]::GetFullPath($Parent) -or
        [IO.Path]::GetFileName($actual) -cnotmatch '^\.xiyu-(new|old|links|previous)-[a-f0-9]{32}$') {
        throw "临时目录不在预期位置。$actual"
    }
    Assert-XiyuTree $actual
}

function Remove-XiyuTemporary([string]$Path, [string]$Parent) {
    if (![IO.Directory]::Exists($Path)) { return }
    Assert-XiyuTemporary $Path $Parent
    Remove-Item -LiteralPath $Path -Force -Recurse
}

# Remove only unchanged package files from the retired tree. Unknown files
# and edited copies stay in a separate directory and cannot affect the new app.
function Remove-XiyuRetired([string]$Old, [string]$Programs, $Hashes) {
    Assert-XiyuTemporary $Old $Programs
    $folders = @{}
    foreach ($name in $Hashes.Keys) {
        $file = [IO.Path]::GetFullPath([IO.Path]::Combine($Old, $name))
        if (![IO.File]::Exists($file)) { continue }
        Assert-XiyuPath $file
        if ((Get-XiyuDigest $file) -cne $Hashes[$name]) { continue }
        [IO.File]::Delete($file)
        $parent = [IO.Path]::GetDirectoryName($file)
        while ($parent -and $parent -ne $Old) {
            $folders[$parent] = $true
            $parent = [IO.Path]::GetDirectoryName($parent)
        }
    }
    foreach ($dir in ($folders.Keys | Sort-Object -Descending)) {
        if ([IO.Directory]::GetFileSystemEntries($dir).Length -eq 0) { [IO.Directory]::Delete($dir) }
    }
    if ([IO.Directory]::GetFileSystemEntries($Old).Length -eq 0) { [IO.Directory]::Delete($Old) }
    else { Write-Warning "另外添加或修改的文件已保留，请检查目录 $Old" }
}

function Invoke-XiyuSetup {
    param(
        [ValidateSet('Install','Uninstall')][string]$Operation,
        [string]$Source, [string]$Programs, [string]$Shortcuts,
        [scriptblock]$CreateLink, [scriptblock]$RemoveLogin
    )

    $install = $Operation -eq 'Install'
    $target = [IO.Path]::Combine($Programs, 'XiyuDesk')
    $menu = [IO.Path]::Combine($Shortcuts, '汐屿桌面')
    $marker = '.xiyudesk-install-v1'
    $linkNames = @('汐屿桌面.lnk', '卸载汐屿桌面.lnk')
    $launchers = @('XiyuDesk.exe', 'uninstall.cmd')
    Assert-XiyuPath $target
    Assert-XiyuPath $menu
    $installed = [IO.Directory]::Exists($target)
    $hasMenu = [IO.Directory]::Exists($menu)
    $managed = @{}
    $ownedLinks = @{}
    if ($installed) {
        Assert-XiyuTree $target
        $receipt = [IO.Path]::Combine($target, $marker)
        if (![IO.File]::Exists($receipt) -or ([IO.FileInfo]$receipt).Length -gt 512) {
            throw "该目录不属于汐屿安装程序，没有修改。$target"
        }
        $record = [IO.File]::ReadAllLines($receipt)
        if ($record.Length -ne 3 -or ($record -cnotmatch '^[a-f0-9]{64}$') -or
            (Get-XiyuDigest ([IO.Path]::Combine($target, 'SHA256SUMS.txt'))) -cne $record[0]) {
            throw '已安装版本的校验清单或安装记录发生变化。请备份后手动检查。'
        }
        $managed = (Read-XiyuManifest $target).Entries
        $managed['SHA256SUMS.txt'] = $record[0]
        $managed[$marker] = Get-XiyuDigest $receipt
        $ownedLinks[$linkNames[0]] = $record[1]
        $ownedLinks[$linkNames[1]] = $record[2]
    }
    elseif (!$install) { throw '未找到当前用户使用本安装程序安装的汐屿桌面。' }

    if ($hasMenu) {
        Assert-XiyuTree $menu
        foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($menu)) {
            $name = [IO.Path]::GetFileName($entry)
            if (!$ownedLinks.ContainsKey($name) -or ![IO.File]::Exists($entry) -or
                (Get-XiyuDigest $entry) -cne $ownedLinks[$name]) {
                throw "开始菜单中有额外或更改过的项目，请先将它移出后重试。$entry"
            }
        }
    }
    if ($install) {
        if ([IO.Path]::GetFullPath($Source).TrimEnd('\') -eq $target) {
            throw '请从新解压的发行包运行 install.cmd。'
        }
        $manifest = Read-XiyuManifest $Source
        [void][IO.Directory]::CreateDirectory($Programs)
        [void][IO.Directory]::CreateDirectory($Shortcuts)
    }

    $id = [Guid]::NewGuid().ToString('N')
    $stage = [IO.Path]::Combine($Programs, ".xiyu-new-$id")
    $old = [IO.Path]::Combine($Programs, ".xiyu-old-$id")
    $links = [IO.Path]::Combine($Shortcuts, ".xiyu-links-$id")
    $previous = [IO.Path]::Combine($Shortcuts, ".xiyu-previous-$id")
    foreach ($scratch in @($stage, $old, $links, $previous)) {
        Assert-XiyuPath $scratch
        if ([IO.Directory]::Exists($scratch) -or [IO.File]::Exists($scratch)) { throw '临时目录冲突。' }
    }
    $retired = $retiredLinks = $published = $publishedLinks = $false
    try {
        if ($install) {
            [void][IO.Directory]::CreateDirectory($stage)
            Write-Host '正在校验并复制发行包…'
            Copy-XiyuPackage $Source $stage $manifest
            [void][IO.Directory]::CreateDirectory($links)
        }
        if ($hasMenu) {
            [IO.Directory]::Move($menu, $previous)
            $retiredLinks = $true
        }
        if ($installed) {
            [IO.Directory]::Move($target, $old)
            $retired = $true
        }
        if ($install) {
            [IO.Directory]::Move($stage, $target)
            $published = $true
            $hashes = @((Get-XiyuDigest ([IO.Path]::Combine($target,'SHA256SUMS.txt'))))
            for ($i = 0; $i -lt $linkNames.Length; $i++) {
                $path = [IO.Path]::Combine($links, $linkNames[$i])
                & $CreateLink $path ([IO.Path]::Combine($target, $launchers[$i]))
                Assert-XiyuPath $path
                $hashes += Get-XiyuDigest $path
            }
            [IO.File]::WriteAllLines([IO.Path]::Combine($target, $marker), [string[]]$hashes, [Text.Encoding]::ASCII)
            [IO.Directory]::Move($links, $menu)
            $publishedLinks = $true
        }
        else { & $RemoveLogin ([IO.Path]::Combine($target, 'XiyuDesk.exe')) }
    }
    catch {
        $reason = $_
        try {
            if ($publishedLinks) { [IO.Directory]::Move($menu, $links) }
            if ($published) { [IO.Directory]::Move($target, $stage) }
            if ($retired) { [IO.Directory]::Move($old, $target) }
            if ($retiredLinks) { [IO.Directory]::Move($previous, $menu) }
        }
        catch { throw "回退未完成，请保留并检查原目录 $old 和 $previous。$($_.Exception.Message)" }
        throw $reason
    }
    finally {
        if ($install) {
            Remove-XiyuTemporary $links $Shortcuts
            Remove-XiyuTemporary $stage $Programs
        }
    }
    # Committed. Cleanup failure is recoverable and must not undo a working install.
    if ($retired) {
        try { Remove-XiyuRetired $old $Programs $managed }
        catch { Write-Warning "原文件尚未完全清理，请检查 $old。$($_.Exception.Message)" }
    }
    if ($retiredLinks) {
        try { Remove-XiyuRetired $previous $Shortcuts $ownedLinks }
        catch { Write-Warning "原快捷方式尚未完全清理，请检查 $previous。" }
    }
    if ($install) { Write-Host "已安装到 $target。可从开始菜单打开汐屿桌面。" }
    else { Write-Host '已卸载桌面应用。用户设置、整理记录、DSH 会话和独立插件未删除。' }
}

function New-XiyuShortcut([string]$Path, [string]$Target) {
    $shell = New-Object -ComObject WScript.Shell
    try {
        $link = $shell.CreateShortcut($Path)
        try {
            $link.TargetPath = $Target
            $link.WorkingDirectory = $env:SystemRoot
            $link.Save()
        }
        finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($link) }
    }
    finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell) }
}

function Remove-XiyuLogin([string]$Launcher) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Run', $true)
    if (!$key) { return }
    try {
        $existing = $key.GetValue('XiyuDesk', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if ($existing -is [string] -and $existing -eq ('"' + $Launcher + '" --autostart') -and
            $key.GetValueKind('XiyuDesk') -eq [Microsoft.Win32.RegistryValueKind]::String) {
            $key.DeleteValue('XiyuDesk', $false)
        }
    }
    finally { $key.Dispose() }
}

# Tests dot-source the functions and supply private folders and in-memory substitutes.
if ($MyInvocation.InvocationName -eq '.') { return }

try {
    $local = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
    $shortcuts = [Environment]::GetFolderPath([Environment+SpecialFolder]::Programs)
    if (!$local -or !$shortcuts) { throw '无法获取当前用户的本地安装目录或开始菜单。' }
    $programs = [IO.Path]::Combine($local, 'Programs')
    $source = [IO.Path]::GetDirectoryName($PSScriptRoot)
    $market = $null
    if ($Action -eq 'Install') {
        foreach ($folder in @($source, [IO.Path]::GetDirectoryName($source))) {
            if (!$folder) { continue }
            $candidate = [IO.Path]::Combine($folder, 'XiyuDesk-Market')
            if ([IO.File]::Exists([IO.Path]::Combine($candidate, 'catalog.json'))) {
                $market = $candidate
                break
            }
        }
    }
    $label = if ($Action -eq 'Install') { '安装或更新' } else { '卸载' }
    Write-Host "汐屿桌面 · $label"
    Write-Host "仅操作当前用户的 $programs\XiyuDesk 及其快捷方式。请先从托盘退出汐屿。"
    Write-Host "建议备份 $local\XiyuDesk 中的设置与整理记录。此目录和 DSH 会话会保留。"
    if ($Action -eq 'Install') {
        Write-Host '安装后从开始菜单启动。不会自动启用登录启动或安装 DSH 插件。'
        if ($market) { Write-Host "将记住离线组件市场的位置。请保留此目录 $market" }
    }
    else {
        Write-Host '卸载仅移除桌面应用、快捷方式和匹配的登录启动项。'
        Write-Host '如需移除 DSH 插件，退出 DSH 后运行 install-bridge.cmd --remove 或 install-kmp.cmd --remove。'
    }
    if ((Read-Host "确认$label 请输入 Y，其他输入取消") -ne 'Y') { Write-Host '已取消。'; exit 0 }

    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    try { $sid = $identity.User.Value }
    finally { $identity.Dispose() }
    $created = $false
    $lock = [Threading.Mutex]::new($true, "Local\XiyuDesk.$sid.Setup", [ref]$created)
    try {
        if (!$created) { throw '已有安装程序在运行，请稍后重试。' }
        try {
            $running = [Threading.EventWaitHandle]::OpenExisting("Local\XiyuDesk.$sid.Workbench")
            $running.Dispose()
            throw '请先从托盘退出汐屿，再重新操作。'
        }
        catch [Threading.WaitHandleCannotBeOpenedException] {}
        Invoke-XiyuSetup $Action $source $programs $shortcuts ${function:New-XiyuShortcut} ${function:Remove-XiyuLogin}
        if ($market) {
            try {
                Assert-XiyuPath $market
                $data = [IO.Path]::Combine($local, 'XiyuDesk')
                $pointer = [IO.Path]::Combine($data, 'component-folder.txt')
                Assert-XiyuPath $pointer
                [void][IO.Directory]::CreateDirectory($data)
                $draft = [IO.Path]::Combine($data, ([guid]::NewGuid().ToString('N') + '.tmp'))
                [IO.File]::WriteAllText($draft, $market, [Text.UTF8Encoding]::new($false))
                if ([IO.File]::Exists($pointer)) { [IO.File]::Replace($draft, $pointer, $null) }
                else { [IO.File]::Move($draft, $pointer) }
            } catch { Write-Warning '已安装工作台。离线市场位置未保存，可将 XiyuDesk-Market 放在程序目录旁。' }
        }
    }
    finally {
        if ($created) { $lock.ReleaseMutex() }
        $lock.Dispose()
    }
}
catch {
    Write-Host "操作失败。$($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
