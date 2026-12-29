import { AsyncLocalStorage } from 'node:async_hooks';
import { CairnError } from '@cairn/core';

/**
 * Request-scoped context available via `getRequestContext()` during SSR request handling.
 */
export interface RequestContext {
  readonly request: Request;
  readonly url: URL;
  readonly headers: Headers;
  readonly params: Readonly<Record<string, string>>;
  readonly locals: Record<string, unknown>;
  readonly platformContext?: unknown;
}

const STORAGE_KEY = Symbol.for('cairn.requestContextStorage');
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
    throw new CairnError(
      'getRequestContext() must be called inside an active Cairn server request.',
      {
        code: 'CAIRN_REQUEST_CONTEXT_MISSING',
        statusCode: 500,
      },
    );
  }
  return context;
}
