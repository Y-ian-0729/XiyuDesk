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

# Locate the x64 compiler and a complete Windows SDK without permanently changing PATH,
# importing a developer shell, or assuming either is installed on drive C.
function Find-XiyuLauncherTools {
    $finder = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (![IO.File]::Exists($finder)) { return }
    $vs = & $finder -products '*' -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if ($LASTEXITCODE -ne 0 -or !$vs) { return }
    $versionFile = Join-Path $vs 'VC\Auxiliary\Build\Microsoft.VCToolsVersion.default.txt'
    if (![IO.File]::Exists($versionFile)) { return }
    $vc = Join-Path $vs ('VC\Tools\MSVC\' + [IO.File]::ReadAllText($versionFile).Trim())
    $bin = Join-Path $vc 'bin\Hostx64\x64'
    foreach ($file in @('bin\Hostx64\x64\cl.exe', 'bin\Hostx64\x64\link.exe', 'include\string', 'lib\x64\libcmt.lib')) {
        if (![IO.File]::Exists((Join-Path $vc $file))) { return }
    }
    $kits = [Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows Kits\Installed Roots', 'KitsRoot10', $null)
    if (!$kits -or ![IO.Directory]::Exists((Join-Path $kits 'bin'))) { return }
    $versions = Get-ChildItem -LiteralPath (Join-Path $kits 'bin') -Directory |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending
    foreach ($item in $versions) {
        $rc = Join-Path $item.FullName 'x64\rc.exe'
        $include = Join-Path $kits ('Include\' + $item.Name)
        $lib = Join-Path $kits ('Lib\' + $item.Name)
        if ([IO.File]::Exists($rc) -and [IO.File]::Exists("$include\um\Windows.h") -and
            [IO.File]::Exists("$include\ucrt\stdlib.h") -and [IO.File]::Exists("$lib\um\x64\user32.lib") -and
            [IO.File]::Exists("$lib\ucrt\x64\libucrt.lib")) {
            return @{ VC = $vc; Bin = $bin; RC = $rc; Include = $include; Lib = $lib }
        }
    }
}

function Add-XiyuLauncher([string]$Root, [string]$Stage, [hashtable]$Files) {
    $output = Join-Path $Stage 'Launcher.exe'
    $icon = Join-Path $Root 'windows\XiyuDesk.ico'
    $managed = Join-Path $Root 'tools\Launcher.cs'
    $tools = Find-XiyuLauncherTools
    if ($tools) {
        # Keep the native version resource in lockstep with the fallback.
        if ([IO.File]::ReadAllText($managed) -notmatch 'AssemblyVersion\("(\d+\.\d+\.\d+\.\d+)"\)') {
            throw 'Missing Windows launcher version.'
        }
        $version = $Matches[1]
        $defines = @(('#define XIYU_VERSION ' + $version.Replace('.', ',')),
            ('#define XIYU_VERSION_STRING "' + $version + '\0"'))
        [IO.File]::WriteAllLines((Join-Path $Stage 'LauncherVersion.h'), [string[]]$defines, [Text.Encoding]::ASCII)
        $obj = Join-Path $Stage 'Launcher.obj'
        $res = Join-Path $Stage 'Launcher.res'
        $vc = $tools.VC
        $include = $tools.Include
        $lib = $tools.Lib
        & $tools.RC /nologo /i $Stage /i (Split-Path -Parent $icon) /fo $res (Join-Path $Root 'tools\Launcher.rc')
        if ($LASTEXITCODE -ne 0) { throw 'Compiling Windows launcher resources failed.' }
        & (Join-Path $tools.Bin 'cl.exe') /nologo /c /W4 /WX /O1 /GS /EHsc /MT /std:c++17 /utf-8 "/Fo$obj" `
            "/I$vc\include" "/I$include\ucrt" "/I$include\shared" "/I$include\um" (Join-Path $Root 'tools\Launcher.cpp')
        if ($LASTEXITCODE -ne 0) { throw 'Compiling the native Windows launcher failed.' }
        # LINK invokes the SDK resource compiler again for the default manifest.
        $previousPath = $env:PATH
        try {
            $env:PATH = (Split-Path -Parent $tools.RC) + ';' + $previousPath
            & (Join-Path $tools.Bin 'link.exe') /NOLOGO /MACHINE:X64 /SUBSYSTEM:WINDOWS /INCREMENTAL:NO /MANIFEST:EMBED `
                /DYNAMICBASE /NXCOMPAT /HIGHENTROPYVA /OPT:REF /OPT:ICF "/OUT:$output" "/LIBPATH:$vc\lib\x64" `
                "/LIBPATH:$lib\um\x64" "/LIBPATH:$lib\ucrt\x64" $obj $res kernel32.lib user32.lib
            if ($LASTEXITCODE -ne 0) { throw 'Linking the native Windows launcher failed.' }
        } finally { $env:PATH = $previousPath }
    } else {
        Write-Warning 'MSVC x64 or the Windows SDK was not found. Using the .NET Framework launcher.'
        $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
        & $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /reference:System.Windows.Forms.dll "/win32icon:$icon" "/out:$output" $managed
        if ($LASTEXITCODE -ne 0) { throw 'Compiling the Windows launcher failed.' }
    }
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
