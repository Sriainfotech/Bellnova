import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request context propagated through async calls.
 *
 * Only non-sensitive, operational data belongs here. Authentication and
 * organisation context will be added by the identity module (Milestone 1,
 * Task 5) once the role and organisation model is approved.
 */
export interface RequestContext {
  correlationId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const RequestContextStore = {
  run<T>(context: RequestContext, callback: () => T): T {
    return storage.run(context, callback);
  },

  get(): RequestContext | undefined {
    return storage.getStore();
  },

  getCorrelationId(): string | undefined {
    return storage.getStore()?.correlationId;
  },
};
