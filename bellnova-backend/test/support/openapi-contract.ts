import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import Ajv, { type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

interface OpenApiDocument {
  paths: Record<
    string,
    Record<
      string,
      { responses?: Record<string, { content?: Record<string, { schema?: object }> }> }
    >
  >;
  components?: object;
}

/**
 * Validates REAL responses against the OpenAPI document the clients are generated from, so the
 * contract cannot silently drift from what the backend sends (Milestone 7b).
 */
export function createContractValidator(app: INestApplication) {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('contract-test').build(),
  ) as unknown as OpenApiDocument;
  const ajv = new Ajv({ strict: false, allErrors: true });
  addFormats(ajv);
  const cache = new Map<string, ValidateFunction>();

  function schemaFor(method: Method, pathTemplate: string, status: number): object {
    const operation = document.paths[pathTemplate]?.[method];
    if (!operation)
      throw new Error(`OpenAPI has no operation ${method.toUpperCase()} ${pathTemplate}`);
    const schema = operation.responses?.[String(status)]?.content?.['application/json']?.schema;
    if (!schema) {
      throw new Error(
        `OpenAPI declares no JSON response schema for ${method.toUpperCase()} ${pathTemplate} -> ${status}`,
      );
    }
    return schema;
  }

  /** Throws with every mismatch when `body` does not conform to the documented response. */
  function assertResponse(method: Method, pathTemplate: string, status: number, body: unknown) {
    const key = `${method} ${pathTemplate} ${status}`;
    let validate = cache.get(key);
    if (!validate) {
      // $refs point at #/components/schemas/..., so the components travel with the schema.
      validate = ajv.compile({
        ...schemaFor(method, pathTemplate, status),
        components: document.components,
      });
      cache.set(key, validate);
    }
    if (!validate(body)) {
      const problems = (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message}`);
      throw new Error(
        `Response of ${method.toUpperCase()} ${pathTemplate} does not match the OpenAPI schema:\n  ` +
          problems.join('\n  '),
      );
    }
  }

  return { assertResponse, schemaFor, document };
}
