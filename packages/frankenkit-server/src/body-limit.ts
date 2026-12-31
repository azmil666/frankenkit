import { FrankenKitError } from '@frankenkit/core';

const PAYLOAD_TOO_LARGE_CODE = 'FRANKENKIT_PAYLOAD_TOO_LARGE';

const boundedRequests = new WeakMap<Request, () => boolean>();

/**
 * Creates a standardized `413 Payload Too Large` `FrankenKitError`.
 */
export function createPayloadTooLargeError(): FrankenKitError {
  return new FrankenKitError('Payload Too Large', {
    code: PAYLOAD_TOO_LARGE_CODE,
    statusCode: 413,
  });
}

/**
 * Returns `true` when `error` (or its `cause` chain) represents a `FRANKENKIT_PAYLOAD_TOO_LARGE` failure.
 */
export function isPayloadTooLargeError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth++) {
    if (
      current instanceof FrankenKitError &&
      (current.code === PAYLOAD_TOO_LARGE_CODE || current.statusCode === 413)
    ) {
      return true;
    }
    if (
      typeof current === 'object' &&
      'code' in current &&
      (current as { readonly code?: unknown }).code === PAYLOAD_TOO_LARGE_CODE
    ) {
      return true;
    }
    current =
      typeof current === 'object' && 'cause' in current
        ? (current as { readonly cause?: unknown }).cause
        : undefined;
  }
  return false;
}

/**
 * Builds a `413 Payload Too Large` `Response` with `Connection: close` for native or `__frankenkit/data` requests.
 */
export function createPayloadTooLargeResponse(isDataEndpoint: boolean): Response {
  if (isDataEndpoint) {
    return Response.json(
      { __frankenkitError: true, message: 'Payload Too Large', status: 413 },
      { status: 413, headers: { connection: 'close' } },
    );
  }
  return new Response('Payload Too Large', {
    status: 413,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      connection: 'close',
    },
  });
}

export type ContentLengthParseResult =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid'; readonly message: string }
  | { readonly kind: 'valid'; readonly length: number };

/**
 * Parses and validates the `Content-Length` header, rejecting negative, non-integer,
 * or conflicting duplicate values.
 */
export function parseContentLengthHeader(headers: Headers): ContentLengthParseResult {
  const raw = headers.get('content-length');
  if (raw === null) {
    return { kind: 'absent' };
  }

  const parts = raw.split(',');
  const unique = new Set<number>();
  for (const part of parts) {
    const trimmed = part.trim();
    if (!/^\d+$/.test(trimmed)) {
      return { kind: 'invalid', message: 'Invalid Content-Length header.' };
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      return { kind: 'invalid', message: 'Invalid Content-Length header.' };
    }
    unique.add(parsed);
  }

  if (unique.size !== 1) {
    return { kind: 'invalid', message: 'Conflicting Content-Length header values.' };
  }

  const [length] = [...unique];
  return length !== undefined
    ? { kind: 'valid', length }
    : { kind: 'invalid', message: 'Invalid Content-Length header.' };
}

/**
 * Marks a `Request` as already wrapped with a streaming `maxBodyBytes` enforcer so
 * downstream handlers do not double-count bytes.
 */
export function markBodyBounded(request: Request, isExceeded: () => boolean = () => false): void {
  boundedRequests.set(request, isExceeded);
}

/**
 * Returns `true` if `request` already has an adapter-level `maxBodyBytes` stream guard.
 */
export function isBodyBounded(request: Request): boolean {
  return boundedRequests.has(request);
}

/**
 * Returns `true` if the `maxBodyBytes` stream guard on `request` was tripped.
 */
export function wasBodyLimitExceeded(request: Request): boolean {
  return boundedRequests.get(request)?.() ?? false;
}

/**
 * Wraps a Web `ReadableStream<Uint8Array>` to enforce `maxBodyBytes` without buffering
 * the full body, cancelling upstream reading and erroring with `FRANKENKIT_PAYLOAD_TOO_LARGE`
 * the moment cumulative bytes exceed the limit.
 */
export function createLimitedBodyStream(
  source: ReadableStream<Uint8Array>,
  maxBodyBytes: number,
  onExceeded?: () => void,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let bytesRead = 0;
  let exceeded = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (exceeded) {
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (done) {
          reader.releaseLock();
          controller.close();
          return;
        }
        bytesRead += value.byteLength;
        if (bytesRead > maxBodyBytes) {
          exceeded = true;
          onExceeded?.();
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
          controller.error(createPayloadTooLargeError());
          return;
        }
        controller.enqueue(value);
      } catch (error: unknown) {
        reader.releaseLock();
        controller.error(error);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => undefined);
      reader.releaseLock();
    },
  });
}

export interface NodeReadableLike {
  on(event: 'data', listener: (chunk: Uint8Array) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  off(event: 'data', listener: (chunk: Uint8Array) => void): unknown;
  off(event: 'end', listener: () => void): unknown;
  off(event: 'error', listener: (error: Error) => void): unknown;
  pause(): unknown;
  resume(): unknown;
}

/**
 * Wraps a Node `IncomingMessage`-like stream in a Web `ReadableStream<Uint8Array>` enforcing
 * `maxBodyBytes`. When the limit is exceeded, pauses the upstream stream (without destroying
 * the socket) so the server can flush a `413 Payload Too Large` response with `Connection: close`.
 */
export function createLimitedNodeBodyStream(
  req: NodeReadableLike,
  maxBodyBytes: number,
  onExceeded?: () => void,
): ReadableStream<Uint8Array> {
  let bytesRead = 0;
  let settled = false;

  let onData: ((chunk: Uint8Array) => void) | undefined;
  let onEnd: (() => void) | undefined;
  let onError: ((error: Error) => void) | undefined;

  const cleanup = (): void => {
    if (onData) req.off('data', onData);
    if (onEnd) req.off('end', onEnd);
    if (onError) req.off('error', onError);
  };

  return new ReadableStream<Uint8Array>({
    start(controller) {
      req.pause();

      onData = (chunk: Uint8Array): void => {
        if (settled) {
          return;
        }
        bytesRead += chunk.byteLength;
        if (bytesRead > maxBodyBytes) {
          settled = true;
          cleanup();
          req.pause();
          onExceeded?.();
          controller.error(createPayloadTooLargeError());
          return;
        }
        controller.enqueue(new Uint8Array(chunk));
        if ((controller.desiredSize ?? 0) <= 0) {
          req.pause();
        }
      };

      onEnd = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        controller.close();
      };

      onError = (error: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        controller.error(error);
      };

      req.on('data', onData);
      req.on('end', onEnd);
      req.on('error', onError);
    },
    pull() {
      if (!settled) {
        req.resume();
      }
    },
    cancel() {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      req.pause();
    },
  });
}
