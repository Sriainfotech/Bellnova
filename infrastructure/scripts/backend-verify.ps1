<#
.SYNOPSIS
    Runs the same backend checks as CI, locally on Windows.

.DESCRIPTION
    format:check -> lint -> typecheck -> unit tests -> build.
    With -E2E, also starts the Docker services and runs the end-to-end tests
    (which apply migrations to the separate bellnova_test database).

.EXAMPLE
    .\infrastructure\scripts\backend-verify.ps1
    .\infrastructure\scripts\backend-verify.ps1 -E2E
#>
[CmdletBinding()]
param(
    [switch]$E2E
)

# See dev-up.ps1: native commands are checked via $LASTEXITCODE.
$ErrorActionPreference = 'Continue'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$backendDir = Join-Path $repoRoot 'bellnova-backend'

function Invoke-Step([string]$Name, [scriptblock]$Command) {
    Write-Host "`n=== $Name ===" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Step failed: $Name" -ForegroundColor Red
        Pop-Location
        exit 1
    }
}

Push-Location $backendDir
Invoke-Step 'Format check' { npm run format:check }
Invoke-Step 'Lint' { npm run lint }
Invoke-Step 'Type check' { npm run typecheck }
Invoke-Step 'Unit tests' { npm test }
Invoke-Step 'Build' { npm run build }

if ($E2E) {
    Invoke-Step 'Start Docker services' { & (Join-Path $PSScriptRoot 'dev-up.ps1') }
    Invoke-Step 'End-to-end tests' { npm run test:e2e }
}

Pop-Location
Write-Host "`nAll backend checks passed." -ForegroundColor Green
exit 0
