import 'server-only';
import { cookies } from 'next/headers';
import { createSessionRoutes } from '@bellnova/web-session/server';

/** The four token routes (ADR-002, ADR-012). Token transport only: no business logic here. */
export const session = createSessionRoutes({ cookies, deviceName: 'Command Centre (web)' });
