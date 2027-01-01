# Ship a private .NET runtime and Node alongside the x64 Windows SDK apphost.
# Run from any directory with Windows PowerShell 5.1+ or PowerShell 7+.
[CmdletBinding()]
param(
    [string]$OutputDirectory,
    [string]$StillImage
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
    & node (Join-Path $root 'adapters/kmp/build.js')
    if ($LASTEXITCODE) { throw 'KMP connector build failed.' }
    $files = @{}
    foreach ($path in @(
        'install-kmp.cmd', 'adapters/kmp/package.json', 'adapters/kmp/host.js', 'adapters/kmp/protocol.js',
        'adapters/kmp/cordis.patch.yml', 'adapters/kmp/dist/client.js', 'adapters/kmp/LICENSE', 'adapters/kmp/README.md',
        'docs/studio.md', 'docs/examples/widget-port-demo.mjs', 'docs/examples/tide-studio.xiyu.json', 'docs/examples/tidal-layers.xiyu.json', 'docs/examples/tidal-matrix.xiyu.json',
        'docs/moyi.md', 'docs/kmp.md', 'docs/links.md', 'docs/tutor.md',
        'docs/extensions.md','docs/community.md','docs/examples/studio-clocks.widget.json',
        'docs/examples/studio-sprint.widget.json','docs/examples/studio-checklist.widget.json',
        'package.json', 'cordis.patch.yml', 'README.md', 'LICENSE', 'docs/dsh-desktop-mode.LICENSE',
        'install.cmd', 'uninstall.cmd', 'windows/setup.ps1', 'start.cmd', 'start-live.cmd', 'install-bridge.cmd', 'windows/README.md',
        'bridge/package.json', 'bridge/cordis.patch.yml', 'bridge/LICENSE', 'bridge/index.js',
        'bridge/catalog.js', 'bridge/compatibility.js', 'bridge/public-events.js', 'bridge/channel.js', 'bridge/protocol.js', 'bridge/controller.js',
        'server/control.js', 'server/install-bridge.js',
        'server/tutor.js', 'server/links.js', 'server/community.js', 'server/weather.js', 'server/media.js', 'server/assets.js', 'server/dsh-client.js', 'server/http.js', 'server/live.js', 'server/plugin.js',
        'server/profile.js', 'server/public-events.js', 'server/start.js', 'server/session-reader.js', 'server/mirror.js',
        'web/index.html', 'web/app.js', 'web/archive.js', 'web/desktop.js', 'web/desktop.css',
        'web/ambient.js', 'web/ambient.css', 'web/overview.js', 'web/project-polish.css',
        'web/orbit.css', 'web/horizon.css', 'web/project-view.js',
        'web/workspace.js', 'web/focus.js', 'web/focus.css', 'web/personalize.js', 'web/personalize.css',
        'web/media.js', 'web/media-schema.js', 'web/canvas.js', 'web/canvas.css', 'web/toolbar.css',
        'web/frame-geometry.js', 'web/frame-inspector.js', 'web/frame-inspector.css', 'web/widget-flow.css',
        'web/multi-geometry.js', 'web/layers.js', 'web/layers.css', 'web/display-layout.js',
        'web/conditions.js', 'web/scenes.js', 'web/scene-panel.js', 'web/scenes.css',
        'web/dates.js', 'web/layer-panel.js', 'web/designer.css', 'web/packs.js', 'web/pack-center.js',
        'web/pack-center.css', 'web/applications.js', 'web/session-pack.js',
        'web/modules.js', 'web/selection.js', 'web/components.js', 'web/components.css', 'web/transfer-component.js',
        'web/transfer-component.css', 'web/shared-cards.js', 'web/scene-link.js', 'web/screen-bundle.js', 'web/screen-bundle.css',
        'web/widget-sizes.js', 'web/extensions.js', 'web/extensions.css', 'web/extension-view.js',
        'web/market.js', 'web/market.css', 'web/themes.js', 'web/market-store.js',
        'web/theme-cards.js', 'web/personal.js', 'web/personal-store.js', 'web/personal.css',
        'web/moyi.js', 'web/moyi-data.js', 'web/moyi.css', 'web/task-import.js',
        'web/kmp.js', 'web/kmp-data.js', 'web/kmp.css',
        'web/links.js', 'web/links.css', 'web/tutor.js', 'web/tutor-text.js', 'web/tutor.css',
        'web/studio-host.js', 'web/studio-rules.js', 'web/software.css',
        'web/calendar.js', 'web/countdown.js', 'web/explain.js', 'web/ask-prompt.js',
        'web/studio.js', 'web/studio.css', 'web/studio-state.js', 'web/software.js', 'web/studio-apps.js', 'web/automation.js', 'web/automation-language.js', 'web/work-events.js',
        'web/desk-tools.js', 'web/peek.js', 'web/peek.css', 'web/widgets.js', 'web/widgets.css', 'web/widget-layout.js', 'web/widget-store.js',
        'web/planner.js', 'web/planner.css', 'web/weather.js', 'web/weather.css', 'web/resources.js', 'web/resources.css',
        'web/commands.js', 'web/commands.css',
        'web/examples.js', 'web/library.js', 'web/live.js', 'web/live.css', 'web/live-dashboard.js',
        'web/live-dashboard.css', 'web/music.css', 'web/music.js', 'web/organize.css', 'web/organize.js',
        'web/sessions.js', 'web/style.css', 'web/mirror.js', 'web/mirror.css'
    )) { $files[$path] = Join-Path $root $path }
    # Private builds can include one explicitly supplied still. The public build
    # never searches user files or expands the loopback server's route list.
    if ($StillImage) {
        $picture = Get-Item -LiteralPath $StillImage
        if ($picture.PSIsContainer -or $picture.Length -gt 6MB -or $picture.Length -lt 45) {
            throw 'Expected a PNG file up to 6 MiB.'
        }
        $bytes = [IO.File]::ReadAllBytes($picture.FullName)
        if ([BitConverter]::ToString($bytes, 0, 8) -ne '89-50-4E-47-0D-0A-1A-0A') { throw 'Expected PNG.' }
        $pos = 8
        $complete = $false
        while ($pos + 12 -le $bytes.Length) {
            $length = [Net.IPAddress]::NetworkToHostOrder([BitConverter]::ToInt32($bytes, $pos))
            $kind = [Text.Encoding]::ASCII.GetString($bytes, ($pos + 4), 4)
            if ($length -lt 0 -or $length -gt $bytes.Length - $pos - 12 -or
                $kind -in @('acTL','fcTL','fdAT')) { throw 'Expected a valid static PNG.' }
            if ($pos -eq 8) {
                if ($kind -cne 'IHDR' -or $length -ne 13) { throw 'Expected PNG header.' }
                $width = [Net.IPAddress]::NetworkToHostOrder([BitConverter]::ToInt32($bytes, 16))
                $height = [Net.IPAddress]::NetworkToHostOrder([BitConverter]::ToInt32($bytes, 20))
                if ($width -lt 1 -or $height -lt 1 -or $width -gt 4096 -or $height -gt 4096 -or
                    $width * $height -gt 9000000) { throw 'Image too large or invalid.' }
            }
            $pos += 12 + $length
            if ($kind -ceq 'IEND') { $complete = ($pos -eq $bytes.Length -and $length -eq 0); break }
        }
        if (!$complete) { throw 'Incomplete PNG.' }
        $page = [IO.File]::ReadAllText($files['web/index.html'])
        $art = '<img id="mo-art" alt="" hidden src="data:image/png;base64,' + [Convert]::ToBase64String($bytes) + '">'
        $files['web/index.html'] = Join-Path $stage 'index.html'
        [IO.File]::WriteAllText($files['web/index.html'], $page.Replace('<body>', '<body>' + $art), [Text.UTF8Encoding]::new($false))
    }
    $readme = Get-Content -LiteralPath $files['README.md'] -Raw -Encoding UTF8
    foreach ($image in [regex]::Matches($readme, 'docs/[\w-]+\.png')) {
        $files[$image.Value] = Join-Path $root $image.Value
    }
    foreach ($path in @(
        'XiyuDesk.exe', 'XiyuDesk.dll', 'XiyuDesk.deps.json', 'XiyuDesk.runtimeconfig.json',
        'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll',
        'Microsoft.Windows.SDK.NET.dll', 'WinRT.Runtime.dll',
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
