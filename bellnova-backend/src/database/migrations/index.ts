import type { MixedList } from 'typeorm';
import { EnableDatabaseExtensions1764201600000 } from './1764201600000-EnableDatabaseExtensions';

/**
 * Explicit, ordered registry of every migration.
 *
 * Migrations are registered by class instead of by file glob because glob
 * loading is path-dependent and proved unreliable on Windows test runners.
 * When you add a migration file, add its class here. A unit test
 * (migrations.registry.spec.ts) fails if a migration file is not registered.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
export const MIGRATIONS: MixedList<Function> = [EnableDatabaseExtensions1764201600000];
