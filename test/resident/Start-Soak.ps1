[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][string]$Report,
    [string]$Probe = (Join-Path $PSScriptRoot 'bin\Release\net10.0-windows10.0.17763.0\ResidentProbe.exe'),
    [ValidateRange(20,86400)][int]$Hold = 86400
)
$ErrorActionPreference = 'Stop'
$packageRoot = (Resolve-Path -LiteralPath $Package).ProviderPath
$probeFile = (Resolve-Path -LiteralPath $Probe).ProviderPath
$node = (Resolve-Path -LiteralPath (Join-Path $packageRoot 'runtime\node.exe')).ProviderPath
$runner = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'check.mjs')).ProviderPath
$reportPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Report).TrimEnd('\', '/')
if (Test-Path -LiteralPath $reportPath) { throw 'Report must be a new directory.' }
$parent = Split-Path -Path $reportPath -Parent
[void][IO.Directory]::CreateDirectory($parent)
$logs = Join-Path $parent ('soak-' + [guid]::NewGuid().ToString('N'))
$arguments = @(
    ('"' + $runner + '"'), '--release', ('"' + $packageRoot + '"'), '--disk',
    '--probe', ('"' + $probeFile + '"'), '--report', ('"' + $reportPath + '"'),
    '--width', '3840', '--height', '2160', '--turns', '2000', '--seconds', '5',
    '--hold', $Hold, '--enforce-commit'
)
# No elevation, power policy changes, scheduling or writes to real profiles.
$child = Start-Process -FilePath $node -ArgumentList $arguments -WindowStyle Hidden -PassThru `
    -WorkingDirectory $PSScriptRoot -RedirectStandardOutput "$logs.out.log" -RedirectStandardError "$logs.err.log"
for ($i = 0; $i -lt 200; $i++) {
    if ($child.HasExited) { throw "Soak failed at startup. Check $logs.err.log" }
    if (Test-Path -LiteralPath (Join-Path $reportPath 'progress.json')) { break }
    Start-Sleep -Milliseconds 100
}
[pscustomobject]@{
    RunnerPid = $child.Id
    Progress = Join-Path $reportPath 'progress.json'
    Result = Join-Path $reportPath 'result.json'
    StopFile = Join-Path $reportPath 'STOP'
    Output = "$logs.out.log"
    Errors = "$logs.err.log"
}
