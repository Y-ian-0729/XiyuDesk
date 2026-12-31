# PowerShell 7. Package a tested, locally authorized Flutter release only.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Stage,
  [Parameter(Mandatory)][string]$OutputZip
)
$ErrorActionPreference = 'Stop'
$Stage = (Resolve-Path -LiteralPath $Stage).Path
if (-not (Test-Path -LiteralPath (Join-Path $Stage '.xiyu-moyi-stage'))) {
  throw 'Not an isolated build stage.'
}
$Release = Join-Path $Stage 'apps\moyi_diary\build\windows\x64\runner\Release'
$OutputZip = [IO.Path]::GetFullPath($OutputZip)
if ((Test-Path -LiteralPath $OutputZip) -or
    $OutputZip.StartsWith($Release,[StringComparison]::OrdinalIgnoreCase)) {
  throw 'Choose a fresh zip path outside the release directory.'
}
$version = (Get-Item -LiteralPath (Join-Path $Release 'moyi_diary.exe')).VersionInfo.ProductVersion
if ($version -ne '0.5.1+5') {throw "Unexpected Moyi version $version"}
foreach ($name in 'data\app.so','data\flutter_assets\NOTICES.Z','flutter_windows.dll') {
  if (-not (Test-Path -LiteralPath (Join-Path $Release $name) -PathType Leaf)) {
    throw "Incomplete build, missing $name"
  }
}
$files = Get-ChildItem -LiteralPath $Release -Recurse -Force
foreach ($item in $files) {
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {throw 'Unexpected link in release'}
  if ($item.PSIsContainer) {continue}
  $relative = [IO.Path]::GetRelativePath($Release,$item.FullName).Replace('\','/')
  if ($relative -notmatch '^(moyi_diary\.exe|native_assets\.json|[\w.-]+\.dll|data/(app\.so|icudtl\.dat)|data/flutter_assets/(AssetManifest\.bin|FontManifest\.json|NativeAssetsManifest\.json|NOTICES\.Z|[\w./-]+\.(ico|ttf|otf|frag|js)))$') {
    throw "Unexpected file in release, review before packaging: $relative"
  }
}
$zip = [IO.Compression.ZipFile]::Open($OutputZip,[IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($item in $files) {
    if ($item.PSIsContainer) {continue}
    $relative = [IO.Path]::GetRelativePath($Release,$item.FullName).Replace('\','/')
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$item.FullName,$relative) | Out-Null
  }
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $PSScriptRoot 'Windows-guide.txt'),'Windows-guide.txt') | Out-Null
} finally {$zip.Dispose()}
Get-FileHash -LiteralPath $OutputZip -Algorithm SHA256
