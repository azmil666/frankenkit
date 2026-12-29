import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

function isPrematureCloseError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ECONNRESET' || code === 'EPIPE';
}

function writeResponseHead(response: Response, res: ServerResponse): void {
  if (res.headersSent || res.writableEnded || res.destroyed) {
    return;
  }

  res.statusCode = response.status;
  if (response.statusText) {
    res.statusMessage = response.statusText;
  }

  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) {
    res.setHeader('set-cookie', cookies);
  }

  response.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === 'set-cookie' || lower === 'transfer-encoding') {
      return;
    }
    res.setHeader(key, value);
  });
}

/**
 * Streams a Web Fetch `Response` into a Node `ServerResponse`, preserving status,
 * multi-value `Set-Cookie` headers, backpressure, `HEAD` semantics, and client-disconnect cleanup.
 */
export async function sendFetchResponse(
  response: Response,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (res.writableEnded || res.destroyed) {
    await response.body?.cancel().catch(() => undefined);
    return;
  }

  writeResponseHead(response, res);

  const isHead = (req.method ?? 'GET').toUpperCase() === 'HEAD';
  if (isHead || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    res.end();
    return;
  }

  const nodeReadable = Readable.fromWeb(response.body);
  const onClose = (): void => {
    if (!res.writableFinished && !nodeReadable.destroyed) {
      nodeReadable.destroy();
    }
  };
  res.once('close', onClose);

  try {
    await pipeline(nodeReadable, res);
  } catch (error: unknown) {
    if (!isPrematureCloseError(error)) {
      throw error;
    }
  } finally {
    res.off('close', onClose);
    if (!nodeReadable.destroyed) {
      nodeReadable.destroy();
    }
  }
}
