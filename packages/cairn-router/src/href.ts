import { CairnError } from '@cairn/core';
import type {
  HasRequiredParams,
  RegisteredRoutePath,
  ResolvedHref,
  RouteDestination,
  RouteParamsFor,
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

/**
 * Internal untyped URL builder shared by `href()` and `<Link />`.
 */
export function buildHref(to: string, params?: Readonly<Record<string, string>>): string {
  const { pathname, suffix } = splitUrlParts(to);

  if (pathname.length === 0) {
    return suffix.length > 0 ? `/${suffix}` : '/';
  }

  const segments = pathname.split('/');
  const resolved: string[] = [];

  for (const seg of segments) {
    if (seg.startsWith('[...') && seg.endsWith(']')) {
      const paramName = seg.slice(4, -1);
      const value = params?.[paramName];
      if (value === undefined || value.length === 0) {
        throw new CairnError(`Missing required catch-all parameter "${paramName}" for "${to}".`, {
          code: 'CAIRN_MISSING_ROUTE_PARAM',
          statusCode: 400,
        });
      }
      const encodedParts = value.split('/').map((part) => encodeURIComponent(part));
      resolved.push(encodedParts.join('/'));
      continue;
    }

    if (seg.startsWith('[') && seg.endsWith(']')) {
      const paramName = seg.slice(1, -1);
      const value = params?.[paramName];
      if (value === undefined || value.length === 0) {
        throw new CairnError(`Missing required route parameter "${paramName}" for "${to}".`, {
          code: 'CAIRN_MISSING_ROUTE_PARAM',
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

/**
 * Builds a URL path by interpolating `[param]` and `[...slug]` segments with `params`.
 */
export function href<TTo extends RouteDestination>(
  ...args: [RegisteredRoutePath] extends [never]
    ? [to: TTo, params?: Readonly<Record<string, string>>]
    : HasRequiredParams<RouteParamsFor<TTo>> extends true
      ? [to: TTo, params: RouteParamsFor<TTo>]
      : [to: TTo]
): ResolvedHref {
  return buildHref(args[0], args[1]) as ResolvedHref;
}
