import { normalizeHttpOrigin, type ResolvedFrankenKitCsrfConfig } from '@frankenkit/core';

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const VALID_SEC_FETCH_SITES = new Set(['same-origin', 'same-site', 'cross-site', 'none']);

type SecFetchSite = 'same-origin' | 'same-site' | 'cross-site' | 'none';

export interface CsrfValidationResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

function parseSecFetchSite(raw: string | null): SecFetchSite | 'invalid' | undefined {
  if (raw === null) {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (!VALID_SEC_FETCH_SITES.has(normalized)) {
    return 'invalid';
  }
  return normalized as SecFetchSite;
}

type ParsedOriginResult =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'valid'; readonly origin: string };

function parseOriginHeader(raw: string | null): ParsedOriginResult {
  if (raw === null) {
    return { kind: 'absent' };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === 'null' || trimmed.includes(',')) {
    return { kind: 'invalid' };
  }
  try {
    return { kind: 'valid', origin: normalizeHttpOrigin(trimmed, 'Origin') };
  } catch {
    return { kind: 'invalid' };
  }
}

function parseRefererOrigin(raw: string | null): ParsedOriginResult {
  if (raw === null) {
    return { kind: 'absent' };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { kind: 'invalid' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { kind: 'invalid' };
    }
    return { kind: 'valid', origin: parsed.origin };
  } catch {
    return { kind: 'invalid' };
  }
}

/**
 * Validates an incoming mutation `Request` against FrankenKit's strict ADR-016 CSRF policy.
 * `GET` and `HEAD` (and other non-mutation methods) are exempt.
 */
export function validateCsrfRequest(
  request: Request,
  effectiveOrigin: string,
  csrf: ResolvedFrankenKitCsrfConfig,
): CsrfValidationResult {
  if (!csrf.enabled) {
    return { allowed: true };
  }

  const method = request.method.toUpperCase();
  if (!MUTATION_METHODS.has(method)) {
    return { allowed: true };
  }

  const secFetchSite = parseSecFetchSite(request.headers.get('sec-fetch-site'));
  if (secFetchSite === 'invalid') {
    return { allowed: false, reason: 'Forbidden: invalid Sec-Fetch-Site header.' };
  }
  if (secFetchSite === 'none') {
    return { allowed: false, reason: 'Forbidden: Sec-Fetch-Site "none" is not allowed.' };
  }

  const originResult = parseOriginHeader(request.headers.get('origin'));
  if (originResult.kind === 'invalid') {
    return { allowed: false, reason: 'Forbidden: malformed Origin header.' };
  }
  const origin = originResult.kind === 'valid' ? originResult.origin : undefined;

  const refererResult =
    origin === undefined
      ? parseRefererOrigin(request.headers.get('referer'))
      : ({ kind: 'absent' } as const);
  if (refererResult.kind === 'invalid') {
    return { allowed: false, reason: 'Forbidden: malformed Referer header.' };
  }
  const refererOrigin = refererResult.kind === 'valid' ? refererResult.origin : undefined;

  const allowedSet = new Set(csrf.allowedOrigins);
  const isSameOrigin = origin !== undefined && origin === effectiveOrigin;
  const isAllowlistedCrossOrigin =
    origin !== undefined && origin !== effectiveOrigin && allowedSet.has(origin);

  if (secFetchSite === 'same-origin') {
    if (origin !== undefined) {
      return isSameOrigin
        ? { allowed: true }
        : {
            allowed: false,
            reason: 'Forbidden: cross-origin Origin conflicts with Sec-Fetch-Site.',
          };
    }
    if (refererOrigin !== undefined) {
      return refererOrigin === effectiveOrigin
        ? { allowed: true }
        : {
            allowed: false,
            reason: 'Forbidden: cross-origin Referer conflicts with Sec-Fetch-Site.',
          };
    }
    return { allowed: true };
  }

  if (secFetchSite === 'same-site') {
    return isAllowlistedCrossOrigin
      ? { allowed: true }
      : { allowed: false, reason: 'Forbidden: same-site cross-origin mutation rejected.' };
  }

  if (secFetchSite === 'cross-site') {
    return isAllowlistedCrossOrigin
      ? { allowed: true }
      : { allowed: false, reason: 'Forbidden: cross-site mutation rejected.' };
  }

  // secFetchSite is undefined (absent)
  if (origin !== undefined) {
    return isSameOrigin || isAllowlistedCrossOrigin
      ? { allowed: true }
      : { allowed: false, reason: 'Forbidden: cross-origin Origin rejected.' };
  }

  if (refererOrigin !== undefined) {
    return refererOrigin === effectiveOrigin
      ? { allowed: true }
      : { allowed: false, reason: 'Forbidden: cross-origin Referer rejected.' };
  }

  return {
    allowed: false,
    reason: 'Forbidden: missing Origin, Referer, and Sec-Fetch-Site headers.',
  };
}
