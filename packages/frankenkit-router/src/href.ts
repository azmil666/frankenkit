import { FrankenKitError } from '@frankenkit/core';
import type {
  HasRequiredParams,
  RegisteredRoutePath,
  ResolvedHref,
  RouteDestination,
  RouteParamsFor,
  RouteSearchFor,
} from './types.js';

function splitUrlParts(raw: string): {
  readonly pathname: string;
  readonly suffix: string;
} {
  const queryIdx = raw.indexOf('?');
  const hashIdx = raw.indexOf('#');
  let splitIdx = raw.length;
  if (queryIdx !== -1) {
    splitIdx = Math.min(splitIdx, queryIdx);
  }
  if (hashIdx !== -1) {
    splitIdx = Math.min(splitIdx, hashIdx);
  }
  return {
    pathname: raw.slice(0, splitIdx),
    suffix: raw.slice(splitIdx),
  };
}

function appendSearchParams(
  suffix: string,
  search?: Readonly<Record<string, string | readonly string[] | number | boolean | undefined>>,
): string {
  if (!search) {
    return suffix;
  }
  const params = new URLSearchParams();
  let hasEntries = false;
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        params.append(key, String(item));
        hasEntries = true;
      }
    } else {
      params.set(key, String(value));
      hasEntries = true;
    }
  }
  if (!hasEntries) {
    return suffix;
  }
  const queryStr = params.toString();
  const hashIdx = suffix.indexOf('#');
  const hashPart = hashIdx !== -1 ? suffix.slice(hashIdx) : '';
  const queryPart = hashIdx !== -1 ? suffix.slice(0, hashIdx) : suffix;
  if (queryPart.startsWith('?')) {
    return `${queryPart}&${queryStr}${hashPart}`;
  }
  return `?${queryStr}${hashPart}`;
}

/**
 * Internal untyped URL builder shared by `href()` and `<Link />`.
 */
export function buildHref(
  to: string,
  params?: Readonly<Record<string, string>>,
  search?: Readonly<Record<string, string | readonly string[] | number | boolean | undefined>>,
): string {
  const { pathname, suffix: rawSuffix } = splitUrlParts(to);
  const suffix = appendSearchParams(rawSuffix, search);

  if (pathname.length === 0) {
    return suffix.length > 0 ? suffix : '/';
  }

  const segments = pathname.split('/');
  const resolved: string[] = [];

  for (const seg of segments) {
    if (seg.startsWith('[...') && seg.endsWith(']')) {
      const paramName = seg.slice(4, -1);
      const value = params?.[paramName];
      if (value === undefined || value.length === 0) {
        throw new FrankenKitError(
          `Missing required catch-all parameter "${paramName}" for "${to}".`,
          {
            code: 'FRANKENKIT_MISSING_ROUTE_PARAM',
            statusCode: 400,
          },
        );
      }
      const encodedParts = value.split('/').map((part) => encodeURIComponent(part));
      resolved.push(encodedParts.join('/'));
      continue;
    }

    if (seg.startsWith('[') && seg.endsWith(']')) {
      const paramName = seg.slice(1, -1);
      const value = params?.[paramName];
      if (value === undefined || value.length === 0) {
        throw new FrankenKitError(`Missing required route parameter "${paramName}" for "${to}".`, {
          code: 'FRANKENKIT_MISSING_ROUTE_PARAM',
          statusCode: 400,
        });
      }
      resolved.push(encodeURIComponent(value));
      continue;
    }

    resolved.push(seg);
  }

  const isExternal = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(to);
  const finalPathname = resolved.join('/') || '/';
  if (!isExternal && !finalPathname.startsWith('/')) {
    return `/${finalPathname}${suffix}`;
  }
  return `${finalPathname}${suffix}`;
}

function isExternalUrl(target: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target);
}

/**
 * Normalizes a router `base` path to `'/'` or `'/segment'` (no trailing slash).
 */
export function normalizeBase(rawBase?: string): string {
  if (rawBase === undefined) {
    return '/';
  }
  const trimmed = rawBase.trim();
  if (trimmed.length === 0 || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const withoutTrailing = withLeading.replace(/\/+$/, '');
  return withoutTrailing.length === 0 ? '/' : withoutTrailing;
}

/**
 * Strips a normalized `base` prefix from `pathname`, returning `undefined` if `pathname` is outside `base`.
 */
export function stripBase(pathname: string, rawBase?: string): string | undefined {
  const base = normalizeBase(rawBase);
  if (base === '/') {
    return pathname;
  }
  if (pathname === base || pathname === `${base}/`) {
    return '/';
  }
  if (pathname.startsWith(`${base}/`)) {
    return pathname.slice(base.length);
  }
  return undefined;
}

/**
 * Prepends `base` to an internal app path without double-prefixing or altering external URLs.
 */
export function prependBase(target: string, rawBase?: string): string {
  if (isExternalUrl(target)) {
    return target;
  }
  const base = normalizeBase(rawBase);
  if (base === '/') {
    return target;
  }
  const { pathname, suffix } = splitUrlParts(target);
  if (pathname.length === 0 && suffix.length > 0) {
    return target;
  }
  const normalizedPath =
    pathname.length === 0 ? '/' : pathname.startsWith('/') ? pathname : `/${pathname}`;

  if (normalizedPath === base || normalizedPath.startsWith(`${base}/`)) {
    return `${normalizedPath}${suffix}`;
  }
  if (normalizedPath === '/') {
    return `${base}/${suffix}`;
  }
  return `${base}${normalizedPath}${suffix}`;
}

/**
 * Builds a URL path by interpolating `[param]` and `[...slug]` segments with `params`.
 */
export function href<TTo extends RouteDestination>(
  ...args: [RegisteredRoutePath] extends [never]
    ? [
        to: TTo,
        params?: Readonly<Record<string, string>>,
        search?: Readonly<
          Record<string, string | readonly string[] | number | boolean | undefined>
        >,
      ]
    : HasRequiredParams<RouteParamsFor<TTo>> extends true
      ? [to: TTo, params: RouteParamsFor<TTo>, search?: RouteSearchFor<TTo>]
      : [to: TTo, params?: RouteParamsFor<TTo>, search?: RouteSearchFor<TTo>]
): ResolvedHref {
  return buildHref(args[0], args[1], args[2]) as ResolvedHref;
}
