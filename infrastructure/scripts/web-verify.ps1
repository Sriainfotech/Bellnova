<#
.SYNOPSIS
    Runs the same Command Centre checks as CI, locally on Windows.

.DESCRIPTION
    format:check -> lint -> typecheck -> API contract check -> component tests -> build.
    With -E2E it also starts Docker services, applies migrations, seeds demo staff, starts the
    backend (with relaxed one-time-code limits, for the tests only) and runs the Playwright tests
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

Push-Location $webDir
Invoke-Step 'Format check' { npm run format:check }
Invoke-Step 'Lint' { npm run lint }
Invoke-Step 'Type check' { npm run typecheck }
Invoke-Step 'API types match the backend contract' { npm run api:check }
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

    # Tests only: sign-in limits are relaxed because the browser tests sign in many times.
    $env:OTP_RESEND_COOLDOWN_SECONDS = '0'
    $env:OTP_MAX_REQUESTS_PER_HOUR = '50'
    $env:OTP_MAX_VERIFY_ATTEMPTS = '10'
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
