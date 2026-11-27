<#
.SYNOPSIS
    Stops the local Bellnova development services.

.PARAMETER RemoveData
    Also deletes the PostgreSQL and Redis Docker volumes. ALL LOCAL DATA IS LOST.
    The next dev-up.ps1 re-creates empty databases; re-run migrations afterwards.

.EXAMPLE
    .\infrastructure\scripts\dev-down.ps1
    .\infrastructure\scripts\dev-down.ps1 -RemoveData
#>
[CmdletBinding()]
param(
    [switch]$RemoveData
)

# See dev-up.ps1: native commands are checked via $LASTEXITCODE.
$ErrorActionPreference = 'Continue'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$dockerDir = Join-Path $repoRoot 'infrastructure\docker'
$envFile = Join-Path $dockerDir '.env'
$composeFile = Join-Path $dockerDir 'docker-compose.yml'

if (-not (Test-Path $envFile)) {
    $envFile = Join-Path $dockerDir '.env.example'
}

$composeArgs = @('compose', '-f', $composeFile, '--env-file', $envFile, 'down')
if ($RemoveData) {
    $composeArgs += '--volumes'
    Write-Warning 'Removing Bellnova PostgreSQL and Redis volumes. All local data will be deleted.'
}

& docker @composeArgs
if ($LASTEXITCODE -ne 0) {
    Write-Error 'docker compose down failed.'
    exit 1
}
exit 0
