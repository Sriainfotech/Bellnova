import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { CORRELATION_ID_HEADER } from '../common/request-context/correlation-id.middleware';
import {
  type AppConfigService,
  isSwaggerEnabled,
  parseCorsOrigins,
} from '../config/config.helpers';

export const API_PREFIX = 'api';
export const DEFAULT_API_VERSION = '1';
export const SWAGGER_PATH = `${API_PREFIX}/docs`;

/**
 * Applies every cross-cutting HTTP concern to the Nest application.
 *
 * Shared by main.ts and the e2e tests so that tests exercise exactly the same
 * pipeline as production.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get<AppConfigService>(ConfigService);

  app.use(helmet());

  const origins = parseCorsOrigins(config.get('CORS_ORIGINS', { infer: true }));
  if (origins.length > 0) {
    app.enableCors({
      origin: origins,
      credentials: true,
      exposedHeaders: [CORRELATION_ID_HEADER],
    });
  }

  // URLs look like /api/v1/<resource>. Health endpoints are version-neutral.
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: DEFAULT_API_VERSION });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip properties without validation decorators
      forbidNonWhitelisted: true, // ...and reject requests that send them
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      stopAtFirstError: false,
    }),
  );

  app.enableShutdownHooks();

  if (
    isSwaggerEnabled({
      NODE_ENV: config.get('NODE_ENV', { infer: true }),
      SWAGGER_ENABLED: config.get('SWAGGER_ENABLED', { infer: true }),
    })
  ) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Bellnova Platform API')
        .setDescription('Bellnova Emergency & Medical Mobility Platform - backend API')
        .setVersion(DEFAULT_API_VERSION)
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup(SWAGGER_PATH, app, document, {
      jsonDocumentUrl: `${SWAGGER_PATH}/openapi.json`,
    });
  }
}
