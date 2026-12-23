# Stops only the demo API process that scripts\start-demo.ps1 recorded. Any other process is left alone.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $root 'logs\demo-server.pid'

if (-not (Test-Path $pidFile)) {
    Write-Output 'No recorded demo process (logs\demo-server.pid not found). Nothing was stopped.'
    exit 0
}

$recorded = [int](Get-Content $pidFile -TotalCount 1)
$process = Get-Process -Id $recorded -ErrorAction SilentlyContinue
if (-not $process -or $process.ProcessName -ne 'node') {
    Write-Output "Recorded process $recorded is not running as node. Nothing was stopped."
    Remove-Item $pidFile -ErrorAction SilentlyContinue
    exit 0
}

Stop-Process -Id $recorded
Remove-Item $pidFile -ErrorAction SilentlyContinue
Write-Output "Stopped demo API process $recorded."
