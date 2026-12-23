# Checks that the tools this project needs are present. Reads only; changes nothing.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\env-check.ps1
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$failures = 0

function Report($label, $ok, $detail) {
    $status = if ($ok) { 'OK  ' } else { 'FAIL' }
    Write-Output ("[{0}] {1}: {2}" -f $status, $label, $detail)
    if (-not $ok) { $script:failures++ }
}

# Optional: a portable Node 14 folder can be named in NODE_HOME (no default path is assumed).
if ($env:NODE_HOME -and (Test-Path (Join-Path $env:NODE_HOME 'node.exe'))) {
    $env:Path = "$env:NODE_HOME;$env:Path"
}
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
    $version = (& node -v) -replace '^v', ''
    $major = [int]($version.Split('.')[0])
    Report 'Node.js' ($major -ge 14 -and $major -le 14) "v$version (this project was built and tested on 14.15.1)"
} else {
    Report 'Node.js' $false 'not on PATH; install Node.js 14.15.1 (see docs/install.md)'
}

$npm = Get-Command npm -ErrorAction SilentlyContinue
Report 'npm' ([bool]$npm) $(if ($npm) { (& npm -v) } else { 'not on PATH' })

$modules = Test-Path (Join-Path $root 'node_modules\express')
Report 'node_modules' $modules $(if ($modules) { 'present' } else { 'missing; run: npm ci' })

$sqlite = Test-Path (Join-Path $root 'node_modules\sqlite3\lib\binding\napi-v3-win32-x64\node_sqlite3.node')
Report 'sqlite3 native binding' $sqlite $(if ($sqlite) { 'present' } else { 'missing; run: npm rebuild sqlite3 (needs a matching prebuild)' })

$dist = Test-Path (Join-Path $root 'dist\index.html')
Report 'client build (dist)' $dist $(if ($dist) { 'present' } else { 'missing; run: npm run build' })

$edge = Test-Path 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
Report 'Microsoft Edge (acceptance test only)' $edge $(if ($edge) { 'found' } else { 'not found; the browser acceptance script is optional' })

$dataDir = Test-Path (Join-Path $root 'data')
Report 'data folder' $dataDir $(if ($dataDir) { 'present' } else { 'will be created by npm run db:init' })

Write-Output ''
if ($failures -eq 0) { Write-Output 'Environment check passed.'; exit 0 }
Write-Output "Environment check reported $failures problem(s)."
exit 1
