<#
.SYNOPSIS
    Runs the same Command Centre checks as CI, locally on Windows.

.DESCRIPTION
    format:check -> lint -> typecheck -> API contract check -> component tests -> build.
    With -E2E it also starts Docker services, applies migrations, seeds demo staff, starts the
    backend and runs the Playwright tests
    in a browser against that real backend, then stops the backend again.

.EXAMPLE
    .\infrastructure\scripts\web-verify.ps1
    .\infrastructure\scripts\web-verify.ps1 -E2E
#>
[CmdletBinding()]
param(
    [switch]$E2E
)

$ErrorActionPreference = 'Continue'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$webDir = Join-Path $repoRoot 'bellnova-web\command-centre'
$uiDir = Join-Path $repoRoot 'bellnova-web\packages\ui'
$backendDir = Join-Path $repoRoot 'bellnova-backend'
$backendProcess = $null

function Stop-Backend {
    if ($script:backendProcess -and -not $script:backendProcess.HasExited) {
        Stop-Process -Id $script:backendProcess.Id -Force
    }
}

function Invoke-Step([string]$Name, [scriptblock]$Command) {
    Write-Host "`n=== $Name ===" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Step failed: $Name" -ForegroundColor Red
        Stop-Backend
        Pop-Location
        exit 1
    }
}

Push-Location $uiDir
Invoke-Step 'Shared UI: format check' { npm run format:check }
Invoke-Step 'Shared UI: lint' { npm run lint }
Invoke-Step 'Shared UI: type check' { npm run typecheck }
Invoke-Step 'Shared UI: component tests' { npm test }
Invoke-Step 'Shared UI: Storybook build' { npm run build-storybook }
Pop-Location

Push-Location $webDir
Invoke-Step 'Format check' { npm run format:check }
Invoke-Step 'Lint' { npm run lint }
Invoke-Step 'Type check' { npm run typecheck }
Invoke-Step 'API types match the backend contract' { npm run api:check }
Invoke-Step 'Every endpoint the app calls has a response schema' { npm run api:coverage }
Invoke-Step 'Component tests' { npm test }
Invoke-Step 'Build' { npm run build }

if ($E2E) {
    Invoke-Step 'Start Docker services' { & (Join-Path $PSScriptRoot 'dev-up.ps1') }
    Invoke-Step 'Build, migrate and seed the backend' {
        Push-Location $backendDir
        npm run build
        if ($LASTEXITCODE -eq 0) { npm run migration:run }
        if ($LASTEXITCODE -eq 0) { npm run seed:demo-staff }
        $code = $LASTEXITCODE
        Pop-Location
        $global:LASTEXITCODE = $code
    }

    # The backend keeps its REAL sign-in limits. The browser tests clear the per-number counters in the
    # local Redis before every test (bellnova-backend: npm run test-support:reset-otp).
    # A short access-token lifetime (the minimum, 60 s) so the browser tests can run past one lifetime.
    $env:AUTH_ACCESS_TOKEN_TTL_SECONDS = '60'
    $backendProcess = Start-Process -FilePath node -ArgumentList 'dist/main.js' `
        -WorkingDirectory $backendDir -PassThru -WindowStyle Hidden
    Write-Host 'Waiting for the backend...'
    $ready = $false
    for ($i = 0; $i -lt 30 -and -not $ready; $i++) {
        Start-Sleep -Seconds 2
        try { $ready = (Invoke-WebRequest -UseBasicParsing http://localhost:3000/api/health/ready).StatusCode -eq 200 } catch { }
    }
    if (-not $ready) {
        Write-Host 'Backend did not become ready.' -ForegroundColor Red
        Stop-Backend
        Pop-Location
        exit 1
    }

    Invoke-Step 'Browser tests (Playwright)' { npm run test:e2e }
    Stop-Backend
}

Pop-Location
Write-Host "`nAll Command Centre checks passed." -ForegroundColor Green
exit 0
