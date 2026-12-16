# One-time setup on Windows. Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

Write-Host '== AI service (Python) =='
Set-Location "$root\ai-service"
if (-not (Test-Path .venv)) { py -m venv .venv }
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }

Write-Host '== Backend (NestJS) =='
Set-Location "$root\backend"
npm install
if (-not (Test-Path .env)) { Copy-Item .env.example .env }

Write-Host '== Frontend (React) =='
Set-Location "$root\frontend"
npm install
if (-not (Test-Path .env)) { Copy-Item .env.example .env }

Set-Location $root
Write-Host 'Done. Put the same AI_SERVICE_KEY in backend\.env and ai-service\.env, add an AI key if you have one, then run scripts\dev.ps1'
