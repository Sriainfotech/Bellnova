# @bellnova/web-session

Token transport shared by every Bellnova web app (ADR-002, ADR-012). **No business logic.**

- `@bellnova/web-session` (browser): `createTokenStore` / `tokenStore` (access token in memory, Web Locks
  and BroadcastChannel renewal across tabs), the sign-in state machine (`loginReducer`) and
  `session-client` helpers for the app's own `/session/*` routes.
- `@bellnova/web-session/server`: `createSessionRoutes({ cookies, deviceName })` returns the four handlers
  (`otpRequest`, `verify`, `refresh`, `logout`). The refresh token only ever lives in an HTTP-only cookie.

Each app exposes exactly four files under `src/app/session/` (`otp-request`, `verify`, `refresh`,
`logout`), each one line, and keeps a test that fails when a fifth route appears.

```ts
// src/server/session.ts (in the app)
import 'server-only';
import { cookies } from 'next/headers';
import { createSessionRoutes } from '@bellnova/web-session/server';
export const session = createSessionRoutes({ cookies, deviceName: 'Admin console (web)' });

// src/app/session/verify/route.ts
import { session } from '@/server/session';
export const POST = session.verify;
```

`npm test` runs the package's own tests (route handlers, token store, single-flight, login flow).
