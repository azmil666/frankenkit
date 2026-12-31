import { FrankenKitError } from '@frankenkit/core';

/**
 * HTTP redirect status codes supported by `redirect()`.
 */
export type RedirectStatusCode = 301 | 302 | 303 | 307 | 308;

const VALID_REDIRECT_STATUSES = new Set<number>([301, 302, 303, 307, 308]);

/**
 * Creates a standard Web Fetch redirect `Response`.
 */
export function redirect(url: string, status: RedirectStatusCode = 302): Response {
  if (!VALID_REDIRECT_STATUSES.has(status)) {
    throw new FrankenKitError(
      `Invalid redirect status "${String(status)}". Expected 301, 302, 303, 307, or 308.`,
      {
        code: 'FRANKENKIT_INVALID_REDIRECT',
        statusCode: 500,
      },
    );
  }
  return new Response(null, {
    status,
    headers: {
      location: url,
    },
  });
}
