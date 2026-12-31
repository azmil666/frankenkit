import { AsyncLocalStorage } from 'node:async_hooks';
import { FrankenKitError } from '@frankenkit/core';
import type { RouteDataContext } from '@frankenkit/router';

/**
 * Request-scoped context available via `getRequestContext()` during SSR request handling.
 */
export type RequestContext = RouteDataContext;

const STORAGE_KEY = Symbol.for('frankenkit.requestContextStorage');
const globalStore = globalThis as Record<symbol, AsyncLocalStorage<RequestContext> | undefined>;
const existingStorage = globalStore[STORAGE_KEY];
const requestStorage: AsyncLocalStorage<RequestContext> =
  existingStorage ?? new AsyncLocalStorage<RequestContext>();
if (!existingStorage) {
  globalStore[STORAGE_KEY] = requestStorage;
}

/**
 * Executes `fn` within an isolated `AsyncLocalStorage` request context.
 */
export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return requestStorage.run(context, fn);
}

/**
 * Returns the active request context for the current asynchronous call chain.
 */
export function getRequestContext(): RequestContext {
  const context = requestStorage.getStore();
  if (!context) {
    throw new FrankenKitError(
      'getRequestContext() must be called inside an active FrankenKit server request.',
      {
        code: 'FRANKENKIT_REQUEST_CONTEXT_MISSING',
        statusCode: 500,
      },
    );
  }
  return context;
}
