# PowerShell 7. Apply only inside a newly prepared, disposable stage.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Stage)
$ErrorActionPreference = 'Stop'
$Stage = (Resolve-Path -LiteralPath $Stage).Path
$App = Join-Path $Stage 'apps\moyi_diary'
if (-not (Test-Path -LiteralPath (Join-Path $Stage '.xiyu-moyi-stage'))) {
  throw 'Use prepare.ps1 first. Never patch the original project.'
}
function Add-MoyiLink([string]$File,[string]$Import,[string]$Before,[string]$Added) {
  $path = Join-Path $App "lib\src\$File"
  $code = [IO.File]::ReadAllText($path).Replace("`r`n","`n")
  if ($code.Contains("import '$Import';")) {return}
  if ([regex]::Matches($code,[regex]::Escape($Before)).Count -ne 1) {
    throw "Expected one insertion point in $File. Check the upstream version."
  }
  $code = "import '$Import';`n" + $code.Replace($Before,$Added + "`n" + $Before)
  [IO.File]::WriteAllText($path,$code)
}
Add-MoyiLink 'app.dart' 'xiyu_link.dart' '    final appearance = ref.watch(appearanceProvider);' '    ref.watch(xiyuLinkProvider);'
Add-MoyiLink 'features\settings\settings_page.dart' '../../xiyu_link.dart' "            ListTile(`n              leading: const Icon(Icons.upload_file)," '            const XiyuLinkTile(),'
Add-MoyiLink 'shared\widgets\desktop_window_manager.dart' '../../xiyu_link.dart' '    await windowManager.destroy();' '    await closeXiyuLink();'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'xiyu_link.dart') -Destination "$App\lib\src"
New-Item -ItemType Directory -Path "$App\test" -Force | Out-Null
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'xiyu_link_test.dart')) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'xiyu_link_test.dart') -Destination "$App\test"
}
