# Development Setup (Windows)

All commands are for **PowerShell** (Windows PowerShell 5.1 or PowerShell 7) from the
repository root unless stated otherwise.

## 1. Prerequisites

| Tool | Version | Check |
|---|---|---|
| Git | 2.40+ | `git --version` |
| Node.js | 22 LTS (22.13 or newer) | `node --version` |
| npm | 10+ | `npm --version` |
| Docker Desktop | Recent, WSL 2 backend | `docker info` |
| VS Code | Recent | Install the recommended extensions when prompted |
| Flutter SDK | Stable channel (mobile milestone only) | `flutter --version` |

> **OneDrive note:** avoid keeping the repository inside a OneDrive-synced folder.
> Syncing `node_modules` is slow and can lock files during `npm ci`. `C:\dev\Bellnova` is a
> good location.

## 2. Clone and configure Git

```powershell
git clone https://github.com/Sriainfotech/Bellnova.git
cd Bellnova
git config user.name  "Your Name"
git config user.email "you@example.com"
git config core.autocrlf false   # .gitattributes manages line endings
```

## 3. Start PostgreSQL/PostGIS and Redis

Make sure Docker Desktop is running, then:

```powershell
.\infrastructure\scripts\dev-up.ps1
```

On first run this copies `infrastructure\docker\.env.example` to `infrastructure\docker\.env`,
starts the containers and waits until they are healthy.

| Service | Host address | Notes |
|---|---|---|
| PostgreSQL 17 + PostGIS 3.5 | `127.0.0.1:55432` | databases `bellnova` (dev) and `bellnova_test` (e2e) |
| Redis 7.4 | `127.0.0.1:56379` | password required |
| Object storage (SeaweedFS 4.53, S3 API) | `127.0.0.1:58333` | access key required; the backend creates buckets in development |

The non-default ports avoid clashing with locally installed PostgreSQL or Redis. Change them
in `infrastructure\docker\.env` and `bellnova-backend\.env` together if needed.

If PowerShell blocks scripts, allow local scripts for your user once:

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

Stop the services with `.\infrastructure\scripts\dev-down.ps1`. Add `-RemoveData` to delete
the volumes and start fresh (all local data is lost).

## 4. Install and run the backend

```powershell
cd bellnova-backend
npm ci
Copy-Item .env.example .env
npm run migration:run
npm run start:dev
```

Check that it works:

```powershell
Invoke-RestMethod http://localhost:3000/api/health/live     # status: ok
Invoke-RestMethod http://localhost:3000/api/health/ready    # database: up, redis: up
Start-Process http://localhost:3000/api/docs                # Swagger UI
```

### First Super Admin and signing in (development)

All users sign in with a mobile-number OTP. Locally, the development OTP provider sends no
SMS and accepts the fixed `DEV_OTP_CODE` from `bellnova-backend\.env`. Use clearly
fictitious numbers such as `+919900000001`.

```powershell
# once per database: create the first Super Admin (refuses if one exists)
npm run admin:bootstrap -- +919900000001

# sign in
$phone = '+919900000001'
Invoke-RestMethod -Method Post http://localhost:3000/api/v1/auth/otp/request `
  -ContentType 'application/json' -Body (@{ phone = $phone } | ConvertTo-Json)
$tokens = Invoke-RestMethod -Method Post http://localhost:3000/api/v1/auth/otp/verify `
  -ContentType 'application/json' -Body (@{ phone = $phone; code = '246810' } | ConvertTo-Json)
Invoke-RestMethod http://localhost:3000/api/v1/users/me `
  -Headers @{ Authorization = "Bearer $($tokens.accessToken)" }
```

In Swagger UI (`/api/docs`), click **Authorize** and paste the access token. The resend
cooldown is 60 seconds by default (`OTP_RESEND_COOLDOWN_SECONDS`).

## 5. Run the checks

```powershell
# from the repository root
.\infrastructure\scripts\backend-verify.ps1        # format, lint, typecheck, unit tests, build
.\infrastructure\scripts\backend-verify.ps1 -E2E   # also e2e tests against Docker
```

Or run them individually in `bellnova-backend`:

```powershell
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:e2e      # needs Docker services; uses the bellnova_test database
npm run build
```

## 6. Database migrations

See [../database/DATABASE.md](../database/DATABASE.md). The common commands are:

```powershell
npm run migration:run      # apply pending migrations
npm run migration:revert   # roll back the most recent migration
npm run migration:show     # list migrations and their state
npm run migration:check    # exit code 1 if migrations are pending
```

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| `ports are not available ... 55432` | Another process uses the port. Change `POSTGRES_HOST_PORT` (and `DATABASE_PORT` in the backend `.env`). |
| `Invalid environment configuration` on start | Compare `bellnova-backend\.env` with `.env.example`. The message names the variables at fault. |
| `/api/health/ready` returns 503 | Read the `details` field (`database: down` / `redis: down`) and check `docker ps`. |
| Changed DB credentials have no effect | Credentials apply only when the volume is first created. Run `dev-down.ps1 -RemoveData`, then `dev-up.ps1`. |
| `npm ci` fails with EPERM or EBUSY | Close editors and terminals that hold files open; move the repo out of OneDrive. |

## 8. Admin / Finance Console (port 3003)

```powershell
cd bellnova-backend; npm run seed:admin-demo      # fictional demo staff (+919999910001 ...)
cd ../bellnova-web/admin-finance; npm install; npm run dev
```

The same seed also creates the compliance demo (fictional): five partner organisations with vehicles, crew and
evidence, and policy version 1. Owners are +9199999200xx and crew +9199999300xx. It can be run again at any time and puts
the golden-path subjects (ABC Ambulance Services, TS09AB1234, Ravi K.) back to their starting state. How long a revealed
document number stays visible is `DOCUMENT_REVEAL_MINUTES` (default 10, a placeholder until it is signed off).

Sign in with the development one-time code. Two-step verification is off locally (`MFA_ENFORCED=false`); to try it,
set `MFA_ENFORCED=true` and `MFA_ENCRYPTION_KEY` (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`)
in `bellnova-backend/.env` and restart. Browser tests: start the backend with `MFA_ENFORCED=true` and run
`npm run test:e2e` in `bellnova-web/admin-finance` (its global setup re-seeds and enrols the demo staff; helper scripts
`test-support:reset-otp` and `test-support:rewind-mfa` refuse to run outside a local development/test setup).
