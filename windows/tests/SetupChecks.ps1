# Run with Windows PowerShell 5.1 or PowerShell 7. Neither shortcut COM nor
# the login registry entry is used. Optional -Package points at an extracted ZIP.
[CmdletBinding()]
param([string]$Package)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\setup.ps1')
$base = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$name = 'Xiyu-setup-' + [Guid]::NewGuid().ToString('N')
$work = [IO.Path]::Combine($base, $name)
Assert-XiyuPath $work
if ([IO.Directory]::Exists($work)) { throw 'Test folder already exists' }
[void][IO.Directory]::CreateDirectory($work)
$source = [IO.Path]::Combine($work, '发布 包 [Xiyu]')
$programs = [IO.Path]::Combine($work, '测试 Programs')
$startMenu = [IO.Path]::Combine($work, '模拟菜单')
$installed = [IO.Path]::Combine($programs, 'XiyuDesk')
$menu = [IO.Path]::Combine($startMenu, '汐屿桌面')
$launcher = [IO.Path]::Combine($installed, 'XiyuDesk.exe')
$manifestPath = [IO.Path]::Combine($source, 'SHA256SUMS.txt')
$utf8 = [Text.UTF8Encoding]::new($false)
$checks = 0
$state = @{ LoginCalls = 0; Fail = $false; FailLogin = $false }
$newLink = {
    param($Path, $Target)
    if ($state.Fail -and $Target.EndsWith('uninstall.cmd')) { throw 'Simulated shortcut failure' }
    if (![IO.File]::Exists($Target)) { throw 'Missing shortcut target' }
    [IO.File]::WriteAllText($Path, $Target)
}
$removeLogin = {
    param($Target)
    if ($Target -ne $launcher) { throw 'Unexpected launcher' }
    if ($state.FailLogin) { throw 'Simulated startup cleanup failure' }
    $state.LoginCalls++
}
function Invoke-XiyuTest([string]$Operation) {
    Invoke-XiyuSetup $Operation $source $programs $startMenu $newLink $removeLogin
}
function Assert-XiyuCheck([bool]$Condition, [string]$Description) {
    if (!$Condition) { throw $Description }
    $script:checks++
}
function Assert-XiyuRejected([scriptblock]$Run, [string]$Description) {
    $rejected = $false
    try { & $Run }
    catch { $rejected = $true }
    Assert-XiyuCheck $rejected $Description
}
function New-XiyuFixture([string]$Version) {
    $files = @('README.md','LICENSE','package.json','cordis.patch.yml','start.cmd','start-live.cmd',
        'install-bridge.cmd','install.cmd','uninstall.cmd','XiyuDesk.exe','windows/setup.ps1',
        'windows/XiyuDesk.exe','server/start.js','web/index.html','bridge/package.json','docs/a.png',
        'licenses/NOTICE.txt','runtime/node.exe','runtime/dotnet/dotnet.exe','runtime/dotnet/shared/test.dll')
    $lines = foreach ($file in $files) {
        $path = [IO.Path]::Combine($source, $file)
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
        [IO.File]::WriteAllText($path, $Version, $utf8)
        (Get-XiyuDigest $path) + '  ' + $file
    }
    [IO.File]::WriteAllLines($manifestPath, [string[]]$lines, $utf8)
}
function Test-XiyuJunction([string]$Path, [scriptblock]$Operation) {
    $outside = [IO.Path]::Combine($work, '独立目录')
    [void][IO.Directory]::CreateDirectory($outside)
    $safe = [IO.Path]::Combine($outside, '保留.txt')
    [IO.File]::WriteAllText($safe,'safe')
    [void](New-Item -ItemType Junction -Path $Path -Target $outside)
    try {
        Assert-XiyuRejected $Operation 'Junction accepted'
        Assert-XiyuCheck ([IO.File]::ReadAllText($safe) -eq 'safe') 'Unexpected operation through junction'
    }
    finally {
        if ([IO.File]::GetAttributes($Path).HasFlag([IO.FileAttributes]::ReparsePoint)) {
            [IO.Directory]::Delete($Path, $false)
        }
    }
}

try {
    New-XiyuFixture 'v1'
    $original = [IO.File]::ReadAllText($manifestPath)
    foreach ($bad in @('../outside','web/../x','windows\host.exe','/server/start.js',
        'web/file:ads','docs/aux.log','web//nested','runtime/bad.','web/INDEX.html','extra.txt')) {
        [IO.File]::WriteAllText($manifestPath, $original + ('a' * 64) + "  $bad", $utf8)
        Assert-XiyuRejected { Invoke-XiyuTest Install } "Accepted path $bad"
    }
    foreach ($runtime in @('runtime/node.exe','runtime/dotnet/dotnet.exe')) {
        $incomplete = @($original -split '\r?\n' | Where-Object { $_ -and !$_.EndsWith($runtime) })
        [IO.File]::WriteAllLines($manifestPath, [string[]]$incomplete, $utf8)
        Assert-XiyuRejected { Invoke-XiyuTest Install } "Missing runtime $runtime"
    }
    [IO.File]::WriteAllText($manifestPath, $original, $utf8)
    [IO.File]::WriteAllText([IO.Path]::Combine($source, 'user.txt'), 'never ship')
    [IO.File]::WriteAllText([IO.Path]::Combine($source, 'server', 'start.js'), 'damaged')
    Assert-XiyuRejected { Invoke-XiyuTest Install } 'Accepted damaged file'
    Assert-XiyuCheck (![IO.Directory]::Exists($installed)) 'Created incomplete application'
    New-XiyuFixture 'v1'
    [void][IO.Directory]::CreateDirectory($programs)
    Test-XiyuJunction $installed { Invoke-XiyuTest Install }
    [void][IO.Directory]::CreateDirectory($installed)
    Assert-XiyuRejected { Invoke-XiyuTest Install } 'Overwrote unrelated folder'
    Assert-XiyuRejected { Invoke-XiyuTest Uninstall } 'Removed unrelated folder'
    [IO.Directory]::Delete($installed)

    Invoke-XiyuTest Install
    Assert-XiyuCheck ([IO.File]::ReadAllText($launcher) -eq 'v1') 'Initial install'
    Assert-XiyuCheck (![IO.File]::Exists([IO.Path]::Combine($installed, 'user.txt'))) 'Copied unlisted source'
    Assert-XiyuCheck ([IO.Directory]::GetFiles($menu).Length -eq 2) 'Launcher and uninstaller shortcuts'
    Assert-XiyuCheck ($state.LoginCalls -eq 0) 'Startup modified during install'
    Test-XiyuJunction ([IO.Path]::Combine($installed, 'junction')) { Invoke-XiyuTest Uninstall }
    $extraLink = [IO.Path]::Combine($menu, '另一个软件.lnk')
    [IO.File]::WriteAllText($extraLink, 'foreign')
    Assert-XiyuRejected { Invoke-XiyuTest Uninstall } 'Removed unrelated shortcut'
    Assert-XiyuCheck ([IO.File]::ReadAllText($extraLink) -eq 'foreign') 'Changed unrelated shortcut'
    [IO.File]::Delete($extraLink)
    $originalList = [IO.Path]::Combine($installed, 'SHA256SUMS.txt')
    [IO.File]::AppendAllText($originalList, 'tampered')
    Assert-XiyuRejected { Invoke-XiyuTest Uninstall } 'Accepted changed installed manifest'
    [IO.File]::WriteAllText($originalList, $original, $utf8)

    $personal = [IO.Path]::Combine($installed, '个人文件.txt')
    [IO.File]::WriteAllText($personal, 'private')
    [IO.File]::WriteAllText([IO.Path]::Combine($installed, 'README.md'), 'edited')
    New-XiyuFixture 'v2'
    $state.Fail = $true
    Assert-XiyuRejected { Invoke-XiyuTest Install } 'Shortcut failure ignored'
    $state.Fail = $false
    Assert-XiyuCheck ([IO.File]::ReadAllText($launcher) -eq 'v1' -and [IO.File]::Exists($personal)) 'Rollback'
    Assert-XiyuCheck ([IO.Directory]::GetFiles($menu).Length -eq 2) 'Shortcut rollback'
    Invoke-XiyuTest Install
    Assert-XiyuCheck ([IO.File]::ReadAllText($launcher) -eq 'v2') 'Update failed'
    $backups = [IO.Directory]::GetDirectories($programs, '.xiyu-old-*')
    Assert-XiyuCheck ($backups.Length -eq 1) 'Missing saved user files'
    Assert-XiyuCheck ([IO.File]::ReadAllText([IO.Path]::Combine($backups[0], '个人文件.txt')) -eq 'private') 'Lost user file'
    Assert-XiyuCheck ([IO.File]::ReadAllText([IO.Path]::Combine($backups[0], 'README.md')) -eq 'edited') 'Lost edits'
    $state.FailLogin = $true
    Assert-XiyuRejected { Invoke-XiyuTest Uninstall } 'Failed login change ignored'
    $state.FailLogin = $false
    Assert-XiyuCheck ([IO.File]::ReadAllText($launcher) -eq 'v2' -and [IO.Directory]::Exists($menu)) 'Uninstall rollback'
    Invoke-XiyuTest Uninstall
    Assert-XiyuCheck (![IO.Directory]::Exists($installed) -and ![IO.Directory]::Exists($menu)) 'Uninstall failed'
    Assert-XiyuCheck ($state.LoginCalls -eq 1 -and [IO.Directory]::Exists($backups[0])) 'Backup or cleanup failed'
    if ($Package) {
        $source = (Resolve-Path -LiteralPath $Package).Path
        Invoke-XiyuTest Install
        Assert-XiyuCheck ([IO.File]::Exists($launcher)) 'Package install'
        Invoke-XiyuTest Uninstall
        Assert-XiyuCheck (![IO.Directory]::Exists($installed)) 'Package uninstall'
    }
    Write-Output "Passed $checks setup checks."
}
finally {
    if ([IO.Path]::GetDirectoryName($work) -ne $base -or [IO.Path]::GetFileName($work) -cne $name) {
        throw 'Unexpected test folder'
    }
    Assert-XiyuTree $work
    Remove-Item -LiteralPath $work -Recurse -Force
}
