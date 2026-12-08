<#
.SYNOPSIS
    Proves a backup can be restored: dumps a LOCAL database, restores it into a separate "<name>_drill" database,
    and checks the copy (row counts, migrations, audit hash chain, a signed-in analytics call).

.DESCRIPTION
    Phase 6 release gate (P6-11). Runs entirely against the local Docker Postgres. It only READS the source
    database (pg_dump) and only WRITES the *_drill database it creates, which is dropped first if it exists.
    It refuses any source that is not a local database in the bellnova-postgres container.

    Steps: dump (custom format, inside the container) -> create the drill database with PostGIS -> restore ->
    compare row counts of the tables that matter -> `migration:check` on the copy -> start the built backend on the
    copy -> /api/health/ready -> sign in as the fictitious demo Super Admin -> GET /audit-logs/integrity (the hash
    chain must be intact) -> GET /analytics/overview. Prints the elapsed time of the dump and the restore, which is the
    figure to put in the runbook as "how long a restore takes at this size".

    With -GoldenPath it then restarts the backend on the copy with the settings the browser tests need (two-step and
    maker-checker on, mock payout), builds and serves the Admin / Finance console for it, and runs the whole Playwright
    suite (golden paths GP-1 to GP-10 and the accessibility sweep) against the RESTORED data. Those specs consume
    seeded scenarios, so the source must be a freshly seeded database that no browser run has used yet.

    Needs: Docker Desktop running, `npm run build` done in bellnova-backend, the demo staff (npm run seed:admin-demo)
    in the source, and the backend .env for the database password (it is read, never printed).

.EXAMPLE
    .\infrastructure\scripts\backup-restore-drill.ps1 -Source bellnova_p6seed2_test
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Source,
    [string]$Container = 'bellnova-postgres',
    [string]$DbUser = 'bellnova',
    [int]$Port = 3201,
    [string]$OtpCode = '246810',
    [switch]$GoldenPath,
    [int]$WebPort = 3203
)

$ErrorActionPreference = 'Stop'
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$backendDir = Join-Path $repoRoot 'bellnova-backend'
$drill = "${Source}_drill"
$dump = "/tmp/$Source.drill.dump"
$results = [ordered]@{}
$backend = $null
$web = $null

function Invoke-Psql([string]$Database, [string]$Sql) {
    $out = docker exec $Container psql -U $DbUser -d $Database -At -c $Sql
    if ($LASTEXITCODE -ne 0) { throw "psql failed on $Database : $Sql" }
    return ($out -join "`n").Trim()
}

function Step([string]$Name, [scriptblock]$Body) {
    Write-Host "`n=== $Name ===" -ForegroundColor Cyan
    & $Body
}

if ($Source -notmatch '^[a-z0-9_]+$') { throw "Source '$Source' is not a plain database name." }
if ($Source -match '_drill$') { throw 'Choose the source database, not a drill copy.' }
if (-not (docker ps --format '{{.Names}}' | Select-String -SimpleMatch $Container)) {
    throw "Container $Container is not running. Start Docker Desktop and the local services first."
}
if ((Invoke-Psql 'postgres' "SELECT count(*) FROM pg_database WHERE datname = '$Source'") -ne '1') {
    throw "Source database $Source does not exist in $Container."
}

try {
    Step 'Dump the source (read only)' {
        $t = [Diagnostics.Stopwatch]::StartNew()
        docker exec $Container pg_dump -U $DbUser -Fc -f $dump $Source
        if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }
        $t.Stop()
        $size = (docker exec $Container sh -c "stat -c %s $dump").Trim()
        $results['dump seconds'] = [math]::Round($t.Elapsed.TotalSeconds, 1)
        $results['dump bytes'] = $size
        Write-Host "Dumped $size bytes in $($results['dump seconds']) s"
    }

    Step "Create $drill and restore into it" {
        Invoke-Psql 'postgres' "DROP DATABASE IF EXISTS $drill" | Out-Null
        Invoke-Psql 'postgres' "CREATE DATABASE $drill" | Out-Null
        Invoke-Psql $drill 'CREATE EXTENSION IF NOT EXISTS postgis' | Out-Null
        $t = [Diagnostics.Stopwatch]::StartNew()
        # --no-owner: the drill runs as the same local user; errors about the postgis extension objects are expected
        # noise, so success is judged by the checks below and not by pg_restore's exit code.
        docker exec $Container pg_restore -U $DbUser --no-owner -d $drill $dump 2>&1 | Out-Null
        $t.Stop()
        $results['restore seconds'] = [math]::Round($t.Elapsed.TotalSeconds, 1)
        Write-Host "Restored in $($results['restore seconds']) s"
    }

    Step 'Compare row counts, source against copy' {
        $tables = @('users', 'organizations', 'organization_memberships', 'bookings', 'booking_status_history',
            'dispatch_offers', 'payments', 'invoices', 'ledger_entries', 'audit_logs', 'analytics_daily_metrics',
            'analytics_saved_views', 'settlement_cycles', 'schema_migrations')
        $mismatch = @()
        foreach ($table in $tables) {
            $a = Invoke-Psql $Source "SELECT count(*) FROM $table"
            $b = Invoke-Psql $drill "SELECT count(*) FROM $table"
            $mark = if ($a -eq $b) { 'same' } else { 'DIFFERENT' }
            Write-Host ("{0,-28}{1,10}{2,10}  {3}" -f $table, $a, $b, $mark)
            if ($a -ne $b) { $mismatch += $table }
        }
        $results['row counts'] = if ($mismatch.Count -eq 0) { 'identical' } else { "DIFFERENT: $($mismatch -join ', ')" }
        if ($mismatch.Count -gt 0) { throw "Row counts differ for: $($mismatch -join ', ')" }
    }

    # The backend reads these from the environment, not from .env, so nothing is written to disk.
    $env:DATABASE_NAME = $drill
    $env:PORT = "$Port"
    $env:DEV_OTP_CODE = $OtpCode
    $env:OTP_LENGTH = '6'
    # Local only: the one-time-code limits (5 an hour per number, 60 s apart) are counted in Redis, so repeated drills
    # and the browser suite would be refused with 429. The production ceilings are enforced at startup elsewhere.
    $env:OTP_MAX_REQUESTS_PER_HOUR = '50'
    $env:OTP_RESEND_COOLDOWN_SECONDS = '0'
    $env:MFA_ENFORCED = 'false'
    $env:NOTIFICATIONS_PROCESS_INTERVAL_MS = '0'
    $env:COMPLIANCE_EXPIRY_SWEEP_INTERVAL_MINUTES = '0'
    $env:ANALYTICS_ROLLUP_INTERVAL_MINUTES = '0'

    Step 'Migrations on the copy' {
        Push-Location $backendDir
        try {
            npm run migration:check
            $results['migrations'] = if ($LASTEXITCODE -eq 0) { 'up to date' } else { 'PENDING' }
            if ($LASTEXITCODE -ne 0) { throw 'The restored database has pending migrations.' }
        } finally { Pop-Location }
    }

    Step "Start the backend on the copy (port $Port)" {
        $log = Join-Path ([IO.Path]::GetTempPath()) 'bellnova-drill-backend.log'
        $script:backend = Start-Process -FilePath node -ArgumentList 'dist/main.js' -WorkingDirectory $backendDir `
            -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru -WindowStyle Hidden
        $ready = $false
        foreach ($i in 1..40) {
            try {
                $r = Invoke-WebRequest -UseBasicParsing "http://localhost:$Port/api/health/ready" -TimeoutSec 3
                if ($r.StatusCode -eq 200) { $ready = $true; break }
            } catch { Start-Sleep -Seconds 2 }
        }
        $results['backend ready'] = $ready
        if (-not $ready) { throw "The backend did not become ready on the restored copy. See $log" }
    }

    Step 'Sign in, check the audit chain and read analytics, all on the copy' {
        $base = "http://localhost:$Port"
        $phone = '+919999910001' # fictitious demo Super Admin
        Invoke-RestMethod -Method Post "$base/api/v1/auth/otp/request" -ContentType 'application/json' `
            -Body (@{ phone = $phone } | ConvertTo-Json) | Out-Null
        $token = (Invoke-RestMethod -Method Post "$base/api/v1/auth/otp/verify" -ContentType 'application/json' `
                -Body (@{ phone = $phone; code = $OtpCode } | ConvertTo-Json)).accessToken
        if (-not $token) { throw 'Could not sign in on the copy (is the demo staff seeded in the source?).' }
        $headers = @{ Authorization = "Bearer $token" }
        $integrity = Invoke-RestMethod "$base/api/v1/audit-logs/integrity" -Headers $headers
        $results['audit chain'] = ($integrity | ConvertTo-Json -Compress)
        if (-not $integrity.valid) { throw "The audit hash chain is BROKEN in the restored copy: $($results['audit chain'])" }
        $overview = Invoke-RestMethod "$base/api/v1/analytics/overview?range=30d" -Headers $headers
        $results['analytics overview'] = "ok, $($overview.kpis.Count) figures"
    }

    if ($GoldenPath) {
        Step 'Golden paths against the restored copy' {
            if ($backend -and -not $backend.HasExited) { Stop-Process -Id $backend.Id -Force }
            $env:MFA_ENFORCED = 'true'
            $env:MAKER_CHECKER_ENABLED = 'true'
            $env:PAYOUT_PROVIDER = 'test'
            $env:CORS_ORIGINS = "http://localhost:$WebPort"
            $log = Join-Path ([IO.Path]::GetTempPath()) 'bellnova-drill-gp-backend.log'
            $script:backend = Start-Process -FilePath node -ArgumentList 'dist/main.js' -WorkingDirectory $backendDir `
                -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru -WindowStyle Hidden
            $ready = $false
            foreach ($i in 1..40) {
                try {
                    if ((Invoke-WebRequest -UseBasicParsing "http://localhost:$Port/api/health/ready" -TimeoutSec 3).StatusCode -eq 200) { $ready = $true; break }
                } catch { Start-Sleep -Seconds 2 }
            }
            if (-not $ready) { throw "The backend did not restart on the copy. See $log" }

            $webDir = Join-Path $repoRoot 'bellnova-web/admin-finance'
            $env:NEXT_PUBLIC_API_BASE_URL = "http://localhost:$Port"
            $env:BACKEND_URL = "http://localhost:$Port"
            Push-Location $webDir
            try {
                npm run build | Out-Null
                if ($LASTEXITCODE -ne 0) { throw 'The console did not build.' }
                $webLog = Join-Path ([IO.Path]::GetTempPath()) 'bellnova-drill-web.log'
                $script:web = Start-Process -FilePath node -ArgumentList 'node_modules/next/dist/bin/next', 'start', '--port', "$WebPort" -WorkingDirectory $webDir `
                    -RedirectStandardOutput $webLog -RedirectStandardError "$webLog.err" -PassThru -WindowStyle Hidden
                $up = $false
                foreach ($i in 1..40) {
                    try { if ((Invoke-WebRequest -UseBasicParsing "http://localhost:$WebPort/login" -TimeoutSec 3).StatusCode -eq 200) { $up = $true; break } } catch { Start-Sleep -Seconds 2 }
                }
                if (-not $up) { throw "The console did not start. See $webLog" }
                $env:E2E_BASE_URL = "http://localhost:$WebPort"
                $env:E2E_API_URL = "http://localhost:$Port"
                $env:E2E_DEV_OTP = $OtpCode
                npx playwright test
                $results['golden paths'] = if ($LASTEXITCODE -eq 0) { 'all Playwright specs passed on the restored copy' } else { 'FAILED' }
                if ($LASTEXITCODE -ne 0) { throw 'Playwright failed against the restored copy.' }
            } finally { Pop-Location }
        }
    }

    Write-Host "`nDRILL PASSED" -ForegroundColor Green
}
catch {
    $results['FAILED'] = $_.Exception.Message
    Write-Host "`nDRILL FAILED: $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    if ($backend -and -not $backend.HasExited) { Stop-Process -Id $backend.Id -Force }
    if ($web -and -not $web.HasExited) { Stop-Process -Id $web.Id -Force }
    docker exec $Container rm -f $dump | Out-Null
    Write-Host "`n--- Summary ---"
    $results.GetEnumerator() | ForEach-Object { Write-Host ("{0,-20} {1}" -f $_.Key, $_.Value) }
    Write-Host "The copy '$drill' is left in place for inspection; drop it with: docker exec $Container psql -U $DbUser -d postgres -c 'DROP DATABASE $drill'"
}
if ($results.Contains('FAILED')) { exit 1 }
