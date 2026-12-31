# Ship a private .NET runtime and Node alongside the x64 Windows SDK apphost.
# Run from any directory with Windows PowerShell 5.1+ or PowerShell 7+.
[CmdletBinding()]
param(
    [string]$OutputDirectory
)
if (!$OutputDirectory) { $OutputDirectory = Join-Path $PSScriptRoot '..\artifacts' }

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
. (Join-Path $PSScriptRoot 'runtimes.ps1')

$root = Split-Path -Parent $PSScriptRoot
$project = Join-Path $PSScriptRoot 'XiyuDesk.csproj'
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$') { throw 'Invalid package version.' }

function Assert-XiyuX64Binary([string]$Path) {
    $reader = [System.IO.BinaryReader]::new([System.IO.File]::OpenRead($Path))
    try {
        $reader.BaseStream.Position = 0x3c
        $reader.BaseStream.Position = $reader.ReadInt32()
        if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne 0x8664) {
            throw 'Use the x64 .NET SDK on Windows to package XiyuDesk.'
        }
    }
    finally { $reader.Dispose() }
}

# Keep the restore RID-neutral to use the checked-in lock file. Framework-dependent
# publishing uses the installed SDK apphost, whose architecture is verified below.
dotnet restore $project --locked-mode
if ($LASTEXITCODE -ne 0) { throw 'Locked restore failed.' }
$assets = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'obj\project.assets.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$webView = @($assets.libraries.PSObject.Properties | Where-Object { $_.Name -like 'Microsoft.Web.WebView2/*' })
if ($webView.Count -ne 1) { throw 'The resolved WebView2 package is missing or ambiguous.' }
$package = $null
foreach ($directory in $assets.packageFolders.PSObject.Properties.Name) {
    $candidate = Join-Path $directory $webView[0].Value.path
    if (Test-Path -LiteralPath $candidate -PathType Container) { $package = $candidate; break }
}
if (!$package) { throw 'The local WebView2 NuGet package was not found.' }

$outputFolder = [System.IO.Directory]::CreateDirectory(
    $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
)
$filename = "XiyuDesk-$version-win-x64.zip"
$destination = Join-Path $outputFolder.FullName $filename
$output = [System.IO.Path]::GetDirectoryName($destination)
$temporary = Join-Path $output ('.xiyu-build-' + [guid]::NewGuid().ToString('N'))
$stage = (New-Item -ItemType Directory -Path $temporary).FullName
try {
    # Keep packaging independent from incremental builds with debug metadata.
    $intermediate = Join-Path $stage 'obj'
    $binary = Join-Path $stage 'bin'
    dotnet publish $project --no-restore -c Release --self-contained false -p:PlatformTarget=x64 -p:UseAppHost=true -p:DebugType=None "-p:IntermediateOutputPath=$intermediate/" "-p:OutputPath=$binary/" -o $stage
    if ($LASTEXITCODE -ne 0) { throw 'Publishing the Windows host failed.' }
    Assert-XiyuX64Binary (Join-Path $stage 'XiyuDesk.exe')
    Assert-XiyuX64Binary (Join-Path $stage 'runtimes\win-x64\native\WebView2Loader.dll')

    # Explicit allowlist. Never bundle development dependencies, logs, personal
    # settings, user-created files or binaries left in the regular build folders.
    $files = @{}
    foreach ($path in @(
        'package.json', 'cordis.patch.yml', 'README.md', 'LICENSE', 'docs/dsh-desktop-mode.LICENSE',
        'install.cmd', 'uninstall.cmd', 'windows/setup.ps1', 'start.cmd', 'start-live.cmd', 'install-bridge.cmd', 'windows/README.md',
        'bridge/package.json', 'bridge/cordis.patch.yml', 'bridge/LICENSE', 'bridge/index.js',
        'bridge/catalog.js', 'bridge/compatibility.js', 'bridge/public-events.js', 'bridge/channel.js', 'bridge/protocol.js', 'bridge/controller.js',
        'server/control.js', 'server/install-bridge.js',
        'server/assets.js', 'server/dsh-client.js', 'server/http.js', 'server/live.js', 'server/plugin.js',
        'server/profile.js', 'server/public-events.js', 'server/start.js', 'server/session-reader.js', 'server/mirror.js',
        'web/index.html', 'web/app.js', 'web/archive.js', 'web/desktop.js', 'web/desktop.css',
        'web/examples.js', 'web/library.js', 'web/live.js', 'web/live.css', 'web/live-dashboard.js',
        'web/live-dashboard.css', 'web/music.css', 'web/music.js', 'web/organize.css', 'web/organize.js',
        'web/sessions.js', 'web/style.css', 'web/mirror.js', 'web/mirror.css'
    )) { $files[$path] = Join-Path $root $path }
    $readme = Get-Content -LiteralPath $files['README.md'] -Raw -Encoding UTF8
    foreach ($image in [regex]::Matches($readme, 'docs/[\w-]+\.png')) {
        $files[$image.Value] = Join-Path $root $image.Value
    }
    foreach ($path in @(
        'XiyuDesk.exe', 'XiyuDesk.dll', 'XiyuDesk.deps.json', 'XiyuDesk.runtimeconfig.json',
        'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll',
        'runtimes/win-x64/native/WebView2Loader.dll'
    )) { $files["windows/$path"] = Join-Path $stage $path }
    foreach ($name in @('LICENSE.txt', 'NOTICE.txt')) {
        $files["licenses/WebView2/$name"] = Join-Path $package $name
    }

    Add-XiyuRuntime $root $stage $files
    Add-XiyuLauncher $root $stage $files
    Add-XiyuHashes $stage $files

    # Normalize entry order and timestamps, including files extracted by NuGet.
    $partial = Join-Path $stage $filename
    $stream = [System.IO.File]::Open($partial, 'CreateNew', 'Write', 'None')
    try {
        $zip = [System.IO.Compression.ZipArchive]::new($stream, 'Create', $true)
        try {
            $names = [string[]]$files.Keys
            [array]::Sort($names, [StringComparer]::Ordinal)
            foreach ($name in $names) {
                $entry = $zip.CreateEntry($name)
                $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
                $source = [System.IO.File]::OpenRead($files[$name])
                try {
                    $target = $entry.Open()
                    try { $source.CopyTo($target) }
                    finally { $target.Dispose() }
                }
                finally { $source.Dispose() }
            }
        }
        finally { $zip.Dispose() }
    }
    finally { $stream.Dispose() }
    if ([System.IO.File]::Exists($destination)) {
        if ((Get-Item -LiteralPath $destination).Attributes.HasFlag([System.IO.FileAttributes]::ReparsePoint)) {
            throw 'Refusing to replace a linked archive.'
        }
        [System.IO.File]::Replace($partial, $destination, (Join-Path $stage 'prior.zip'))
    }
    else { [System.IO.File]::Move($partial, $destination) }
    $hash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
    $checksum = "$destination.sha256"
    if ((Test-Path -LiteralPath $checksum) -and
        (Get-Item -LiteralPath $checksum -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
        throw 'Refusing to replace a linked checksum.'
    }
    [IO.File]::WriteAllText($checksum, "$hash  $filename" + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
    Write-Output $destination
}
finally {
    # Only the directory created by this run is eligible for cleanup.
    $created = Get-Item -LiteralPath $stage -Force
    if ($created.FullName -ne $temporary -or $created.Parent.FullName -ne $output -or
        $created.Name -notmatch '^\.xiyu-build-[a-f0-9]{32}$' -or
        $created.Attributes.HasFlag([System.IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected staging directory. Cleanup skipped.'
    }
    Remove-Item -LiteralPath $created.FullName -Force -Recurse
}
