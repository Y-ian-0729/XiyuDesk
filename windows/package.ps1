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
        'server/tutor.js', 'server/links.js', 'server/community.js', 'server/weather.js', 'server/media.js', 'server/assets.js', 'server/dsh-client.js', 'server/http.js', 'server/native-archive.js', 'server/live.js', 'server/plugin.js',
        'server/profile.js', 'server/public-events.js', 'server/start.js', 'server/session-reader.js', 'server/mirror.js',
        'server/component-store.js', 'server/component-traffic.js', 'server/component-files.js', 'server/component-host.js', 'server/component-api.js',
        'docs/component-market.md', 'docs/resource-monitor.md', 'docs/performance.md'
    )) { $files[$path] = Join-Path $root $path }
    # The component market is distributed separately. Pin only its public key
    # and the optional HTTPS source. Never put signing material in the archive.
    $catalog = Join-Path $stage 'XiyuDesk-Market'
    & node (Join-Path $root 'tools/build-market.js') $catalog $stage
    if ($LASTEXITCODE) { throw 'Component market build failed.' }
    foreach ($name in (Get-Content -LiteralPath (Join-Path $stage 'base-files.txt') -Encoding UTF8)) {
        if ($name -cnotmatch '^[a-z0-9-]+\.(js|html|css)$') { throw "Invalid core asset $name" }
        $files["web/$name"] = Join-Path $root "web/$name"
    }
    foreach ($name in @('component-key.pem','component-url.txt')) {
        $files["server/$name"] = Join-Path $stage $name
    }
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
    # Screenshots stay with the source manual, not in the portable host.
    $manual = [IO.File]::ReadAllText($files['README.md'])
    $files['README.md'] = Join-Path $stage 'README.md'
    [IO.File]::WriteAllText($files['README.md'], [regex]::Replace($manual,'!\[[^\]]*\]\(docs/[\w-]+\.png\)',''), [Text.UTF8Encoding]::new($false))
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
    $marketName = "XiyuDesk-Market-$version.zip"
    $marketZip = Join-Path $output $marketName
    $marketTemp = Join-Path $stage $marketName
    $delivery = [System.IO.File]::Open($marketTemp, 'CreateNew', 'Write', 'None')
    try {
        $archive = [System.IO.Compression.ZipArchive]::new($delivery, 'Create', $true)
        try {
            foreach ($file in (Get-ChildItem -LiteralPath $catalog -File | Sort-Object Name)) {
                $entry = $archive.CreateEntry("XiyuDesk-Market/$($file.Name)")
                $entry.LastWriteTime = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
                $part = $entry.Open()
                try {
                    $bytes = [IO.File]::ReadAllBytes($file.FullName)
                    $part.Write($bytes,0,$bytes.Length)
                } finally { $part.Dispose() }
            }
        } finally { $archive.Dispose() }
    } finally { $delivery.Dispose() }
    foreach ($target in @($marketZip,"$marketZip.sha256")) {
        if ((Test-Path -LiteralPath $target) -and
            (Get-Item -LiteralPath $target -Force).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
            throw 'Refusing to replace a linked market.'
        }
    }
    if ([IO.File]::Exists($marketZip)) {
        [IO.File]::Replace($marketTemp,$marketZip,(Join-Path $stage 'prior-market.zip'))
    } else { [IO.File]::Move($marketTemp,$marketZip) }
    $hash = (Get-FileHash -LiteralPath $marketZip -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText("$marketZip.sha256","$hash  $marketName" + [Environment]::NewLine,[Text.UTF8Encoding]::new($false))
    Write-Output $marketZip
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
