# Fog Crash Shield: one-command local demo on Windows (no AWS).
# From the repo folder in PowerShell:
#   powershell -ExecutionPolicy Bypass -File scripts\windows-setup.ps1
# First run installs what is missing (Python 3.12, Node 20 LTS) with winget, sets up the
# backend and web app, then starts the simulator and the web app in two windows and opens the
# browser. Later runs skip the installs and just start everything.
#
# Local AWS mode: run the real Lambdas against Moto, a free open-source AWS emulator (no account,
# no Docker): DynamoDB, Kinesis, S3, Polly and AppSync in Moto on port 4566, the Lambda event
# wiring, AppSync Events publish and Location geofences in backend/localaws/stack.py on port 8787.
#   powershell -ExecutionPolicy Bypass -File scripts\windows-setup.ps1 -LocalAws
#   (or double-click scripts\windows-local-aws.cmd)
param([switch]$LocalAws)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Have($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Install-IfMissing($check, $wingetId, $name) {
  if (& $check) { Write-Host "OK  $name" -ForegroundColor Green; return }
  if (-not (Have winget)) { throw "$name is missing and winget is not available. Install $name by hand, then run this again." }
  Write-Host "Installing $name ..." -ForegroundColor Yellow
  winget install --id $wingetId -e --accept-source-agreements --accept-package-agreements
  Refresh-Path
  if (-not (& $check)) { throw "$name installed but not on PATH yet. Close PowerShell, open a new one, and run this again." }
}

# Any Python 3.12 or newer is fine locally (Lambda runs 3.12; the backend uses only the stdlib
# plus boto3). Prefer 3.12, then the newest installed. Returns the py launcher tag, e.g. '3.13'.
function Find-Py {
  if (-not (Have py)) { return $null }
  foreach ($v in @('3.12', '3.13', '3.14', '3.15')) {
    try { $out = & py "-$v" --version 2>$null } catch { continue }   # PS 5.1 can throw on stderr
    if ($LASTEXITCODE -eq 0 -and "$out" -match '^Python 3\.') { return $v }
  }
  return $null
}
function Py312 { [bool](Find-Py) }
function Node20 { (Have node) -and ([int]((& node --version) -replace '^v(\d+).*', '$1') -ge 20) }

Write-Host "`n== Fog Crash Shield setup ==" -ForegroundColor Cyan
Install-IfMissing { Py312 } 'Python.Python.3.12' 'Python 3.12+'
Install-IfMissing { Node20 } 'OpenJS.NodeJS.LTS' 'Node.js 20+'
$PyVer = Find-Py
Write-Host "Using Python $PyVer"

# Backend
if (-not (Test-Path '.venv\Scripts\python.exe')) {
  Write-Host 'Creating Python environment ...'
  py "-$PyVer" -m venv .venv
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the Python environment.' }
}
& .venv\Scripts\python.exe -m pip install -q --upgrade pip
& .venv\Scripts\python.exe -m pip install -q -r backend\requirements-dev.txt
if ($LocalAws) {
  Write-Host 'Installing the local AWS emulator (Moto) ...'
  & .venv\Scripts\python.exe -m pip install -q -r backend\requirements-local-aws.txt
  if ($LASTEXITCODE -ne 0) { throw 'Could not install Moto.' }
}
Write-Host 'Running backend tests ...'
& .venv\Scripts\python.exe -m pytest backend\tests -q
if ($LASTEXITCODE -ne 0) { throw 'Backend tests failed; see above.' }

# Web
Push-Location web
if (-not (Test-Path 'node_modules')) { Write-Host 'Installing web packages ...'; npm.cmd install; if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' } }
if (-not (Test-Path '.env.local')) { Copy-Item .env.example .env.local }
Pop-Location

# Start both servers in their own windows (close a window to stop it)
$py = Join-Path $Root '.venv\Scripts\python.exe'
if ($LocalAws) {
  $moto = Join-Path $Root '.venv\Scripts\moto_server.exe'
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "`$host.UI.RawUI.WindowTitle='FCS AWS emulator'; & '$moto' -H 127.0.0.1 -p 4566"
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$Root\backend'; `$host.UI.RawUI.WindowTitle='FCS Lambdas (local AWS)'; & '$py' -m localaws.stack"
} else {
  Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$Root\backend'; `$host.UI.RawUI.WindowTitle='FCS simulator'; & '$py' -m functions.simulator.serve --port 8787 --paused"
}
Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$Root\web'; `$host.UI.RawUI.WindowTitle='FCS web'; npm.cmd run dev -- --port 5173 --strictPort"

Write-Host 'Waiting for the web app ...'
for ($i = 0; $i -lt 60; $i++) {
  try { Invoke-WebRequest -UseBasicParsing http://localhost:5173 -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep 1 }
}
Start-Process 'http://localhost:5173'
Start-Process 'http://localhost:5173/drive'
Write-Host "`nReady. Control room: http://localhost:5173 (press Start). Driver screen: http://localhost:5173/drive (tap Start drive)." -ForegroundColor Green
if ($LocalAws) {
  Write-Host 'Running on the local AWS emulator. To stop: close the windows named FCS AWS emulator, FCS Lambdas (local AWS) and FCS web.'
} else {
  Write-Host 'To stop: close the two windows named FCS simulator and FCS web.'
}
