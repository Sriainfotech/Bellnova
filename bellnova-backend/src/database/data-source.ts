/**
 * DataSource used ONLY by the TypeORM CLI (migration:run / revert / generate).
 * The running application configures TypeORM through DatabaseModule.
 *
 * Environment variables are read from the process environment, falling back to
 * a local `.env` file in the backend directory when present.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { validateEnvironment } from '../config/env.validation';
import { buildTypeOrmOptions } from './typeorm-options';

const envFile = join(__dirname, '..', '..', '.env');
if (existsSync(envFile)) {
  // Values already present in process.env take precedence over the file.
  process.loadEnvFile(envFile);
}

const env = validateEnvironment(process.env);

export default new DataSource({
  ...buildTypeOrmOptions(env),
  // The CLI needs every entity to generate migrations; the app registers
  // entities per module instead (autoLoadEntities).
  entities: [join(__dirname, '..', '**', '*.entity.{ts,js}')],
});
