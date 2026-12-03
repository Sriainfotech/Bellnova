import type { components } from './schema';

export type ErrorBody = components['schemas']['ErrorResponse'];

/** An error returned by the backend (shape defined in docs/api/API_CONVENTIONS.md). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: string[];
  readonly correlationId: string | undefined;

  constructor(status: number, body: Partial<ErrorBody> | null | undefined) {
    super(body?.message ?? `Request failed (${status})`);
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.error ?? 'UNKNOWN';
    this.details = body?.details ?? [];
    this.correlationId = body?.correlationId;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  /** Signed in, but the backend refuses this action. The UI must show that, never retry silently. */
  get isForbidden(): boolean {
    return this.status === 403;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Turns an openapi-fetch result into its data, or throws an ApiError. */
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.error !== undefined || !result.response.ok) {
    throw new ApiError(result.response.status, result.error as Partial<ErrorBody> | undefined);
  }
  return result.data as T;
}
