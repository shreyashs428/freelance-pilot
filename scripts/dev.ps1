# Starts the AI service, the backend and the frontend in three new PowerShell windows.
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts\dev.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$missing = @()
if (-not (Test-Path -LiteralPath (Join-Path $root 'ai-service\.venv\Scripts\python.exe'))) { $missing += 'ai-service\.venv' }
if (-not (Test-Path -LiteralPath (Join-Path $root 'backend\node_modules'))) { $missing += 'backend\node_modules' }
if (-not (Test-Path -LiteralPath (Join-Path $root 'frontend\node_modules'))) { $missing += 'frontend\node_modules' }
if ($missing.Count -gt 0) {
  throw "Not set up yet (missing: $($missing -join ', ')). Run: powershell -ExecutionPolicy Bypass -File scripts\setup.ps1"
}

# Each window starts in its service folder (-WorkingDirectory) with its own execution policy, so the
# commands hold no path (a folder name with an apostrophe used to break the quoted "cd '...'") and
# nothing depends on scripts being allowed system-wide (npm.ps1; the venv is used without Activate.ps1).
function Start-DevWindow([string]$folder, [string]$command) {
  Start-Process powershell -WorkingDirectory (Join-Path $root $folder) -ArgumentList '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', $command
}

Start-DevWindow 'ai-service' '.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000'
Start-DevWindow 'backend' 'npm run start:dev'
Start-DevWindow 'frontend' 'npm run dev'

Write-Host 'Starting... open http://localhost:5173 once the three windows are ready.'
