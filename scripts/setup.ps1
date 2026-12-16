# One-time setup on Windows. Run from the repo root:
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# $ErrorActionPreference does not apply to programs such as npm, pip or node: a failed install only
# sets $LASTEXITCODE. Check it after each one, or the script carries on and prints "Done" anyway.
function Assert-Success([string]$step) {
  if ($LASTEXITCODE -ne 0) { throw "$step failed (exit code $LASTEXITCODE). Fix the error above, then run scripts\setup.ps1 again." }
}

Write-Host '== Checking Node.js (22+) =='
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js is not installed (or not on PATH). Install Node.js 22+ from https://nodejs.org and open a new terminal.' }
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if ($LASTEXITCODE -ne 0) { throw "Node.js 22+ is needed (found $(node --version))." }

Write-Host '== AI service (Python 3.11+) =='
Set-Location -LiteralPath (Join-Path $root 'ai-service')
if (-not (Test-Path -LiteralPath '.venv\Scripts\python.exe')) {
  if (Get-Command py -ErrorAction SilentlyContinue) { py -3 -m venv .venv }
  elseif (Get-Command python -ErrorAction SilentlyContinue) { python -m venv .venv }
  else { throw 'Python is not installed (or not on PATH). Install Python 3.11+ from https://www.python.org and open a new terminal.' }
  Assert-Success 'Creating the Python virtual environment'
}
.\.venv\Scripts\python.exe -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)"
if ($LASTEXITCODE -ne 0) { throw 'Python 3.11+ is needed. Install it, delete ai-service\.venv and run scripts\setup.ps1 again.' }
.\.venv\Scripts\python.exe -m pip install --upgrade pip
Assert-Success 'Upgrading pip'
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Assert-Success 'Installing the AI service packages'
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }

Write-Host '== Backend (NestJS) =='
Set-Location -LiteralPath (Join-Path $root 'backend')
npm install
Assert-Success 'npm install (backend)'
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }

Write-Host '== Frontend (React) =='
Set-Location -LiteralPath (Join-Path $root 'frontend')
npm install
Assert-Success 'npm install (frontend)'
if (-not (Test-Path -LiteralPath .env)) { Copy-Item -LiteralPath .env.example -Destination .env }

Set-Location -LiteralPath $root
Write-Host 'Done. Optional: put the same AI_SERVICE_KEY in backend\.env and ai-service\.env and add an AI key if you have one. Then run scripts\dev.ps1'
