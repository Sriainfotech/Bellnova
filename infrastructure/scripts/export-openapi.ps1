<#
.SYNOPSIS
    Saves the running backend's OpenAPI contract to docs/api/openapi.json and regenerates the web
    client types.

.DESCRIPTION
    Start the backend first (npm run start:dev, with SWAGGER enabled in development). Web and mobile
    clients are generated from docs/api/openapi.json; never edit generated types by hand.

.EXAMPLE
    .\infrastructure\scripts\export-openapi.ps1
#>
[CmdletBinding()]
param(
    [string]$BackendUrl = 'http://localhost:3000'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$target = Join-Path $repoRoot 'docs\api\openapi.json'

Invoke-WebRequest -UseBasicParsing "$BackendUrl/api/docs/openapi.json" -OutFile $target
Write-Host "Saved $target"

Push-Location (Join-Path $repoRoot 'bellnova-web\command-centre')
npm run api:generate
Pop-Location
Write-Host 'Regenerated bellnova-web/command-centre/src/api/schema.d.ts'

Push-Location (Join-Path $repoRoot 'bellnova-web\admin-finance')
npm run api:generate
Pop-Location
Write-Host 'Regenerated bellnova-web/admin-finance/src/api/schema.d.ts'
