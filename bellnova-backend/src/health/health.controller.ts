import { Controller, Get, ServiceUnavailableException, VERSION_NEUTRAL } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  HealthCheck,
  HealthCheckService,
  TypeOrmHealthIndicator,
  type HealthCheckResult,
} from '@nestjs/terminus';
import { ErrorResponse } from '../common/errors/error-response';
import { Public } from '../modules/access-control/access.decorators';
import { RedisHealthIndicator } from '../redis/redis.health';
import { StorageHealthIndicator } from '../storage/storage.health';

const DEPENDENCY_TIMEOUT_MS = 1500;

/**
 * Health endpoints are version-neutral: /api/health/live and /api/health/ready.
 *
 * - live  : the process is running. No dependency checks. Used by container
 *           orchestrators to decide whether to RESTART the process.
 * - ready : the process can serve traffic (PostgreSQL, Redis and object
 *           storage reachable).
 *           Used to decide whether to ROUTE traffic to the instance.
 *
 * Responses never include connection strings, hostnames or raw driver errors.
 */
@ApiTags('Health')
@Public()
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: TypeOrmHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    private readonly storage: StorageHealthIndicator,
  ) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness probe' })
  @ApiOkResponse({ schema: { example: { status: 'ok' } } })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @HealthCheck({ swaggerDocumentation: false })
  @ApiOperation({ summary: 'Readiness probe (PostgreSQL, Redis, object storage)' })
  @ApiOkResponse({
    schema: {
      example: {
        status: 'ok',
        info: { database: { status: 'up' }, redis: { status: 'up' }, storage: { status: 'up' } },
        error: {},
        details: {
          database: { status: 'up' },
          redis: { status: 'up' },
          storage: { status: 'up' },
        },
      },
    },
  })
  @ApiServiceUnavailableResponse({ type: ErrorResponse })
  async ready(): Promise<HealthCheckResult> {
    try {
      return await this.health.check([
        () => this.database.pingCheck('database', { timeout: DEPENDENCY_TIMEOUT_MS }),
        () => this.redis.pingCheck('redis', DEPENDENCY_TIMEOUT_MS),
        () => this.storage.check('storage', DEPENDENCY_TIMEOUT_MS),
      ]);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        const result = error.getResponse() as Partial<HealthCheckResult>;
        const down = Object.keys(result.error ?? {}).map((name) => `${name}: down`);
        throw new ServiceUnavailableException({ message: 'Service is not ready', details: down });
      }
      throw error;
    }
  }
}
