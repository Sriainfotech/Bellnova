# admin-finance (Admin / Finance Console)

One Next.js 16 app with three areas behind one sign-in: **Admin & Compliance** (`/admin`), **Finance &
Settlement** (`/finance`) and **Analytics** (`/analytics`). It holds **no business logic**: every decision, check
and number comes from the backend API (ADR-001, ADR-003). Port **3003**.

Built so far (Phase 1 of 6): sign-in with mobile code + authenticator (AU-01 to AU-12), Users & access (A-08),
Profile & security (S-01), Screen map (S-03), the shell with app switcher, environment badge and idle sign-out.
Every other screen is in `src/screens/registry.ts` with its fixed ID and address and shows "Coming in Phase N".

## Run it

```powershell
# 1. backend (see docs/development/SETUP.md), then demo staff:
cd bellnova-backend; npm run seed:admin-demo
# 2. the console
cd bellnova-web\admin-finance; copy .env.example .env.local; npm install; npm run dev   # http://localhost:3003
```

Demo staff (fictional) sign in with the development one-time code (`DEV_OTP_CODE` in the backend `.env`):
Super Admin `+919999910001`, Compliance `+919999910003`, Finance `+919999910004`, Dispatcher `+919999910006`
(sees the Access denied screen). With `MFA_ENFORCED=true` they set up an authenticator on first sign-in.

## Checks

```powershell
npm run format:check; npm run lint; npm run typecheck; npm run api:check; npm test; npm run build
npm run test:e2e     # real backend started with MFA_ENFORCED=true; see playwright.config.ts
```

After a backend contract change: export `docs/api/openapi.json`, then `npm run api:generate`.
