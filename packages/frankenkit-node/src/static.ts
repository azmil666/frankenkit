import type { ReadStream } from 'node:fs';
import { open, realpath, type FileHandle } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { normalizeBase, stripBase } from '@frankenkit/router';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.wasm': 'application/wasm',
};

/**
 * Returns the MIME content type for a static asset filename.
 */
export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function stripWeakEtagPrefix(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith('W/') ? trimmed.slice(2).trim() : trimmed;
}

function matchesIfNoneMatch(
  rawHeader: string | readonly string[] | undefined,
  etag: string,
): boolean {
  if (rawHeader === undefined) {
    return false;
  }
  const headerValues = typeof rawHeader === 'string' ? [rawHeader] : rawHeader;
  const target = stripWeakEtagPrefix(etag);
  for (const headerValue of headerValues) {
    for (const part of headerValue.split(',')) {
      const candidate = part.trim();
      if (candidate === '*') {
        return true;
      }
      if (candidate.length > 0 && stripWeakEtagPrefix(candidate) === target) {
        return true;
      }
    }
  }
  return false;
}

export interface ServeStaticAssetOptions {
  readonly clientDirAbsolute: string;
  readonly base: string;
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
}

function isInsideRoot(candidate: string, root: string): boolean {
  const resolvedCandidate = path.resolve(candidate);
  const resolvedRoot = path.resolve(root);
  return (
    resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)
  );
}

/**
 * Attempts to serve a production client static asset from `clientDirAbsolute`.
 * Returns `true` if the response was handled (served or rejected as forbidden/missing asset),
 * or `false` when the request should fall through to the SSR handler.
 */
export async function tryServeStaticAsset(options: ServeStaticAssetOptions): Promise<boolean> {
  const { clientDirAbsolute, base, req, res } = options;
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return false;
  }

  const rawUrl = req.url ?? '/';
  const pathname = rawUrl.split('?', 1)[0] ?? '/';
  const normalizedBase = normalizeBase(base);
  const stripped = stripBase(pathname, normalizedBase);
  if (stripped === undefined || stripped === '/') {
    return false;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    res.statusCode = 400;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end('Bad Request');
    return true;
  }

  if (decoded.includes('\0') || decoded.includes('\\')) {
    res.statusCode = 400;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end('Bad Request');
    return true;
  }

  const relativePath = decoded.replace(/^\/+/, '');
  // Never serve build metadata (.vite/*), SPA index.html, or emitted source maps (*.map) directly.
  if (
    relativePath.length === 0 ||
    relativePath === 'index.html' ||
    relativePath === '.vite' ||
    relativePath.startsWith('.vite/')
  ) {
    return false;
  }
  if (relativePath.toLowerCase().endsWith('.map')) {
    res.statusCode = 404;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end('Not Found');
    return true;
  }

  const candidatePath = path.resolve(clientDirAbsolute, relativePath);
  if (!isInsideRoot(candidatePath, clientDirAbsolute)) {
    res.statusCode = 403;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end('Forbidden');
    return true;
  }

  let handle: FileHandle | undefined;
  let stream: ReadStream | undefined;
  try {
    const [realRoot, realCandidate] = await Promise.all([
      realpath(clientDirAbsolute),
      realpath(candidatePath),
    ]);
    if (!isInsideRoot(realCandidate, realRoot)) {
      res.statusCode = 403;
      res.setHeader('content-type', 'text/plain; charset=utf-8');
      res.end('Forbidden');
      return true;
    }

    handle = await open(realCandidate, 'r');
    const fileStat = await handle.stat();
    if (!fileStat.isFile()) {
      return false;
    }

    const isFingerprinted = relativePath.startsWith('assets/');
    const cacheControl = isFingerprinted
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600';
    const etag = `W/"${fileStat.size.toString(16)}-${Math.trunc(fileStat.mtimeMs).toString(16)}"`;

    res.setHeader('etag', etag);
    res.setHeader('cache-control', cacheControl);
    res.setHeader('x-content-type-options', 'nosniff');

    if (matchesIfNoneMatch(req.headers['if-none-match'], etag)) {
      res.statusCode = 304;
      res.end();
      return true;
    }

    res.statusCode = 200;
    res.setHeader('content-type', getMimeType(realCandidate));
    res.setHeader('content-length', String(fileStat.size));

    if (method === 'HEAD') {
      res.end();
      return true;
    }

    stream = handle.createReadStream({ autoClose: false });
    await pipeline(stream, res);
    return true;
  } catch (error: unknown) {
    const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
    if (code === 'EACCES' || code === 'ELOOP') {
      if (!res.headersSent && !res.writableEnded) {
        res.statusCode = 403;
        res.setHeader('content-type', 'text/plain; charset=utf-8');
        res.end('Forbidden');
      }
      return true;
    }
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      if (relativePath.startsWith('assets/')) {
        if (!res.headersSent && !res.writableEnded) {
          res.statusCode = 404;
          res.setHeader('content-type', 'text/plain; charset=utf-8');
          res.end('Not Found');
        }
        return true;
      }
      return false;
    }
    if (code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ECONNRESET' || code === 'EPIPE') {
      return true;
    }
    throw error;
  } finally {
    if (stream && !stream.destroyed) {
      stream.destroy();
    }
    if (handle) {
      await handle.close().catch(() => undefined);
    }
  }
}
