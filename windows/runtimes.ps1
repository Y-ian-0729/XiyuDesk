# Only distribute pinned Windows x64 files from verified upstream archives.
function Add-XiyuRuntime([string]$Root, [string]$Stage, [hashtable]$Files) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $cache = [IO.Directory]::CreateDirectory((Join-Path $Root 'artifacts\runtime')).FullName
    $node = 'node-v24.24.0-win-x64'
    $progressPreference = 'SilentlyContinue'
    $archives = @(
        @('node', "https://nodejs.org/dist/v24.24.0/$node.zip", 'SHA256',
          '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'),
        @('core', 'https://builds.dotnet.microsoft.com/dotnet/Runtime/10.0.16/dotnet-runtime-10.0.16-win-x64.zip', 'SHA512',
          '49d59abed15d08c1369a9b8b4441dc472ef95a915d38c0c1090d0b2d6b5fa9e430cf4e6a410629afeab54dac4b3b0d102ebcdc07ae3930f5954dcf8fe0c30858'),
        @('desktop', 'https://builds.dotnet.microsoft.com/dotnet/WindowsDesktop/10.0.16/windowsdesktop-runtime-10.0.16-win-x64.zip', 'SHA512',
          '081637c3a6da892d79d44b7590bbfb5d773788999b91b56dc3a944bc292f5c52a158861b3d71f685037702604aec89e48b2d938407d44b582eb80513de361a76')
    )
    foreach ($bundle in $archives) {
        $name, $url, $algorithm, $digest = $bundle
        $archive = Join-Path $cache "$name.zip"
        if (![IO.File]::Exists($archive)) {
            $download = Join-Path $Stage "$name.download"
            Invoke-WebRequest -Uri $url -OutFile $download -UseBasicParsing
            if ((Get-FileHash -LiteralPath $download -Algorithm $algorithm).Hash -ne $digest) {
                throw "Invalid runtime download: $name"
            }
            [IO.File]::Move($download, $archive)
        }
        if ((Get-FileHash -LiteralPath $archive -Algorithm $algorithm).Hash -ne $digest) {
            throw "Runtime digest mismatch. Remove the corrupt cache file and retry: $archive"
        }
        $dir = Join-Path $Stage $name
        if ($name -eq 'node') {
            $zip = [IO.Compression.ZipFile]::OpenRead($archive)
            try {
                foreach ($leaf in @('node.exe', 'LICENSE')) {
                    $target = Join-Path $Stage "node-$leaf"
                    [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry("$node/$leaf"), $target)
                    if ($leaf -eq 'LICENSE') { $Files['licenses/node/LICENSE'] = $target }
                    else { $Files['runtime/node.exe'] = $target }
                }
            }
            finally { $zip.Dispose() }
        } else {
            [IO.Compression.ZipFile]::ExtractToDirectory($archive, $dir)
            foreach ($source in [IO.Directory]::EnumerateFiles($dir, '*', 'AllDirectories')) {
                $rel = 'runtime/dotnet/' + $source.Substring($dir.Length + 1).Replace('\','/')
                if ($Files.ContainsKey($rel)) { throw "Duplicate runtime entry: $rel" }
                $Files[$rel] = $source
            }
        }
    }
    Assert-XiyuX64Binary $Files['runtime/node.exe']
    Assert-XiyuX64Binary $Files['runtime/dotnet/dotnet.exe']
}

function Add-XiyuLauncher([string]$Root, [string]$Stage, [hashtable]$Files) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    $output = Join-Path $Stage 'Launcher.exe'
    $icon = Join-Path $Root 'windows\XiyuDesk.ico'
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /reference:System.Windows.Forms.dll "/win32icon:$icon" "/out:$output" (Join-Path $Root 'tools\Launcher.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Compiling the Windows launcher failed.' }
    Assert-XiyuX64Binary $output
    $Files['XiyuDesk.exe'] = $output
}

function Add-XiyuHashes([string]$Stage, [hashtable]$Files) {
    $names = [string[]]$Files.Keys
    [array]::Sort($names, [StringComparer]::Ordinal)
    $lines = foreach ($name in $names) {
        (Get-FileHash -LiteralPath $Files[$name] -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + $name
    }
    $manifest = Join-Path $Stage 'SHA256SUMS.txt'
    [IO.File]::WriteAllLines($manifest, [string[]]$lines, [Text.UTF8Encoding]::new($false))
    $Files['SHA256SUMS.txt'] = $manifest
}
