# bellnova-backend

NestJS + TypeScript API for the Bellnova platform, built as a **modular monolith**.

Setup instructions: [../docs/development/SETUP.md](../docs/development/SETUP.md).

## Scripts

| Command                                                         | Purpose                                                                |
| --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `npm run start:dev`                                             | Run with auto-reload (`node --watch` + ts-node)                        |
| `npm run build` / `npm start`                                   | Compile to `dist/` / run the compiled app                              |
| `npm run format:check` / `npm run format`                       | Prettier check / fix                                                   |
| `npm run lint` / `npm run lint:fix`                             | ESLint (type-aware)                                                    |
| `npm run typecheck`                                             | TypeScript type check (src + tests)                                    |
| `npm test` / `npm run test:cov`                                 | Unit tests / with coverage                                             |
| `npm run test:e2e`                                              | End-to-end tests (needs Docker services; uses `bellnova_test`)         |
| `npm run migration:run` / `migration:revert` / `migration:show` | Apply / roll back / list migrations                                    |
| `npm run migration:create -- src/database/migrations/<Name>`    | New empty migration                                                    |
| `npm run migration:generate -- src/database/migrations/<Name>`  | Migration from entity changes                                          |
| `npm run migration:run:dist`                                    | Apply migrations from the compiled build (deployments)                 |
| `npm run migration:check`                                       | Exit 1 if migrations are pending (CI/deploy gate)                      |
| `npm run admin:bootstrap -- +91XXXXXXXXXX`                      | Create the first Super Admin of an environment (refuses if one exists) |

## Source layout

```text
src/
├── main.ts                     Process entry: logger, bootstrap, listen
├── app.module.ts               Root module: config, infrastructure, middleware, global filter
├── bootstrap/configure-app.ts  HTTP pipeline shared with e2e tests (helmet, CORS, prefix,
│                               versioning, validation, Swagger)
├── config/                     Environment schema + validation, typed config helpers
├── common/
│   ├── errors/                 Global exception filter and standard ErrorResponse
│   ├── logging/                Request logging middleware (no query strings/bodies)
│   └── request-context/        Correlation ID middleware + AsyncLocalStorage context
├── database/                   TypeORM options, CLI data source, migrations registry
├── redis/                      Shared ioredis client and health indicator
├── health/                     /api/health/live and /api/health/ready
└── modules/                    Domain modules (added as requirements are approved)
test/                           End-to-end tests (*.e2e-spec.ts)
```

Module boundaries and the planned domain modules:
[../docs/architecture/BACKEND_MODULES.md](../docs/architecture/BACKEND_MODULES.md).

## Adding a migration

1. Create or generate it under `src/database/migrations/` (file name `<13-digit timestamp>-<Name>.ts`).
2. Register the class in `src/database/migrations/index.ts`. The unit test
   `migrations.registry.spec.ts` fails if you forget.
3. Implement and review both `up` and `down`, then run `migration:run`, `migration:revert`
   and `migration:run` again locally.
