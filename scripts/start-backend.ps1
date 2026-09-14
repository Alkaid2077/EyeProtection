$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$backendRoot = Join-Path $projectRoot 'backend'
$healthUrl = 'http://127.0.0.1:8000/openapi.json'

try {
    $openApi = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
    if ($openApi.paths.PSObject.Properties.Name -contains '/profiles') {
        Write-Host 'Huyanxia backend is already running at http://127.0.0.1:8000.'
        exit 0
    }
} catch {
    # No compatible backend is listening yet; continue with startup.
}

$candidatePaths = @(
    (Join-Path $backendRoot '.venv\Scripts\python.exe'),
    (Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe')
)

$pythonPath = $null
foreach ($candidate in $candidatePaths) {
    if (-not (Test-Path -LiteralPath $candidate)) { continue }
    & $candidate -c 'import alembic, fastapi, uvicorn' 2>$null
    if ($LASTEXITCODE -eq 0) {
        $pythonPath = $candidate
        break
    }
}

if (-not $pythonPath) {
    $systemPython = Get-Command python -ErrorAction SilentlyContinue
    if ($systemPython) {
        & $systemPython.Source -c 'import alembic, fastapi, uvicorn' 2>$null
        if ($LASTEXITCODE -eq 0) { $pythonPath = $systemPython.Source }
    }
}

if (-not $pythonPath) {
    throw 'No Python with backend dependencies was found. Create backend/.venv and install requirements-dev.txt as described in README.md.'
}

Push-Location $backendRoot
try {
    Write-Host 'Applying database migrations...'
    & $pythonPath -m alembic -c alembic.ini upgrade head
    if ($LASTEXITCODE -ne 0) { throw 'Database migration failed.' }

    Write-Host 'Huyanxia backend is starting at http://127.0.0.1:8000. Keep this window open.'
    & $pythonPath -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
