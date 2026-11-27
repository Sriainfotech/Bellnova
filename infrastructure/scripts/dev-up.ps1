<#
.SYNOPSIS
    Starts the local Bellnova development services (PostgreSQL/PostGIS + Redis).

.DESCRIPTION
    Creates infrastructure/docker/.env from .env.example on first run, then
    starts the containers and waits until their health checks pass.

.EXAMPLE
    .\infrastructure\scripts\dev-up.ps1
#>
[CmdletBinding()]
param()

# Native tools (docker) write progress to stderr even on success. Windows
# PowerShell 5.1 turns that into errors when ErrorActionPreference is 'Stop',
# so native commands are checked through $LASTEXITCODE instead.
$ErrorActionPreference = 'Continue'

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$dockerDir = Join-Path $repoRoot 'infrastructure\docker'
$envFile = Join-Path $dockerDir '.env'
$composeFile = Join-Path $dockerDir 'docker-compose.yml'

if (-not (Test-Path $envFile)) {
    Copy-Item (Join-Path $dockerDir '.env.example') $envFile -ErrorAction Stop
    Write-Host "Created $envFile from .env.example (development-only credentials)."
}

docker info *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Error 'Docker is not running. Start Docker Desktop and try again.'
    exit 1
}

docker compose -f $composeFile --env-file $envFile up -d --wait
if ($LASTEXITCODE -ne 0) {
    Write-Error 'docker compose up failed. Inspect with: docker compose -f infrastructure/docker/docker-compose.yml --env-file infrastructure/docker/.env logs'
    exit 1
}

docker compose -f $composeFile --env-file $envFile ps
Write-Host 'Bellnova development services are running and healthy.'
exit 0
