import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { CairnError } from '@cairn/core';

export interface NodeRequestConversion {
  readonly request: Request;
  readonly cleanup: () => void;
}

type NodeRequestInit = RequestInit & {
  duplex?: 'half';
};

function isBodylessMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'HEAD';
}

function buildSafeRequestUrl(req: IncomingMessage): URL {
  const rawHost = req.headers.host;
  const host =
    typeof rawHost === 'string' && rawHost.trim().length > 0 ? rawHost.trim() : 'localhost';
  const protocol = 'encrypted' in req.socket && req.socket.encrypted ? 'https' : 'http';
  const rawUrl = req.url ?? '/';

  if (rawUrl.startsWith('//') || rawUrl.includes('\\')) {
    throw new CairnError(`Malformed request URL "${rawUrl}".`, {
      code: 'CAIRN_BAD_REQUEST',
      statusCode: 400,
    });
  }

  let parsed: URL;
  const expectedOrigin = `${protocol}://${host}`;
  try {
    parsed = new URL(rawUrl, expectedOrigin);
  } catch (error: unknown) {
    throw new CairnError(`Invalid request URL "${rawUrl}".`, {
      code: 'CAIRN_BAD_REQUEST',
      statusCode: 400,
      cause: error,
    });
  }

  if (parsed.origin !== expectedOrigin) {
    throw new CairnError(`Request URL "${rawUrl}" resolved outside expected host "${host}".`, {
      code: 'CAIRN_BAD_REQUEST',
      statusCode: 400,
    });
  }

  return parsed;
}

/**
 * Converts a Node `IncomingMessage` into a Web Fetch `Request`, streaming request bodies
 * for body-carrying methods (`POST`, `PUT`, `PATCH`, etc.) and wiring premature client
 * disconnect cancellation to `Request.signal`.
 */
export function nodeRequestToFetchRequest(
  req: IncomingMessage,
  res: ServerResponse,
): NodeRequestConversion {
  const url = buildSafeRequestUrl(req);
  const method = (req.method ?? 'GET').toUpperCase();

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }

  const controller = new AbortController();
  const onClose = (): void => {
    if (!res.writableFinished) {
      controller.abort();
    }
  };
  res.once('close', onClose);

  const init: NodeRequestInit = {
    method,
    headers,
    signal: controller.signal,
  };

  if (!isBodylessMethod(method)) {
    const webStream: NodeWebReadableStream = Readable.toWeb(req);
    init.body = webStream;
    init.duplex = 'half';
  }

  return {
    request: new Request(url.toString(), init),
    cleanup: () => {
      res.off('close', onClose);
    },
  };
}
