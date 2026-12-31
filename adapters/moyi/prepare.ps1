# PowerShell 7. Run against an authorized local copy of the original Flutter app.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Source,
  [Parameter(Mandatory)][string]$Stage
)
$ErrorActionPreference = 'Stop'
$Source = (Resolve-Path -LiteralPath $Source).Path
$Stage = [IO.Path]::GetFullPath($Stage)
$packages = (Resolve-Path -LiteralPath (Join-Path $Source '..\..\packages')).Path
if ((Test-Path -LiteralPath $Stage) -or
    $Stage.StartsWith($Source, [StringComparison]::OrdinalIgnoreCase) -or
    $Stage.StartsWith($packages, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Choose a new empty build path outside the source directories.'
}
$App = Join-Path $Stage 'apps\moyi_diary'
New-Item -ItemType Directory -Path $App | Out-Null
function Copy-MoyiSource([string]$From,[string]$To) {
  & robocopy $From $To /E /XJ /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /XD build .dart_tool .git .vscode .idea ephemeral .plugin_symlinks example test logs backups /XF .env* *.log *.hive *.db *.sqlite* *.pfx *.p12 *.keystore *.pem *.key
  if ($LASTEXITCODE -ge 8) {throw "Unable to stage $From"}
}
foreach ($name in 'lib','assets','windows','third_party') {
  Copy-MoyiSource (Join-Path $Source $name) (Join-Path $App $name)
}
foreach ($name in 'core','auth','sync','ui_kit') {
  Copy-MoyiSource (Join-Path $packages $name) (Join-Path $Stage "packages\$name")
}
foreach ($name in 'pubspec.yaml','pubspec.lock','pubspec_overrides.yaml','analysis_options.yaml') {
  Copy-Item -LiteralPath (Join-Path $Source $name) -Destination $App
}
Push-Location $App
try {
  $env:FLUTTER_SUPPRESS_ANALYTICS = 'true'
  & flutter pub get --offline
  if ($LASTEXITCODE -ne 0) {throw 'Check Flutter SDK and pub cache.'}
} finally {Pop-Location}
New-Item -ItemType File -Path (Join-Path $Stage '.xiyu-moyi-stage') | Out-Null
