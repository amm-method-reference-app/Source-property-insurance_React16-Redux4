# Starts the demo API on loopback only, in the background, and records its process id.
# It refuses to start if the port is already in use, and it never stops a process it did not start.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\start-demo.ps1 [-Port 3000]
param([int]$Port = 3000)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $root 'logs\demo-server.pid'
$logFile = Join-Path $root 'logs\server.out'
$errFile = Join-Path $root 'logs\server.err'

New-Item -ItemType Directory -Force -Path (Join-Path $root 'logs') | Out-Null

$inUse = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($inUse) {
    Write-Output "Port $Port on 127.0.0.1 is already in use by process $($inUse[0].OwningProcess). Nothing was started."
    exit 1
}

if (-not (Test-Path (Join-Path $root 'dist\index.html'))) {
    Write-Output 'Client build is missing. Run: npm run build'
    exit 1
}
if (-not (Test-Path (Join-Path $root 'data\demo.sqlite'))) {
    Write-Output 'Demo database is missing. Run: npm run db:init, then npm run db:seed'
    exit 1
}

$env:APP_HOST = '127.0.0.1'
$env:APP_PORT = "$Port"
$process = Start-Process -FilePath 'node' -ArgumentList 'server/index.js' -WorkingDirectory $root `
    -RedirectStandardOutput $logFile -RedirectStandardError $errFile -WindowStyle Hidden -PassThru
$process.Id | Set-Content -Path $pidFile -Encoding ASCII
Write-Output "Started demo API (process $($process.Id)) at http://127.0.0.1:$Port"
Write-Output "Process id recorded in logs\demo-server.pid. Stop it with scripts\stop-demo.ps1."
