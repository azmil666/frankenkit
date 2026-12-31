import { invariant } from '@frankenkit/core';
import type {
  ApiRouteDefinition,
  RouteDefinition,
  RouteManifest,
  RouteMatchResult,
  RouteSegment,
  RouteSegmentKind,
  SpecialRouteDefinition,
} from './types.js';

const SEGMENT_RANK: Readonly<Record<RouteSegmentKind, number>> = {
  static: 4,
  dynamic: 3,
  'catch-all': 2,
};

/**
 * Normalizes a route path to start with `/` and omit trailing slashes (except `/`).
 */
export function normalizeRoutePath(rawPath: string): string {
  invariant(rawPath.length > 0, 'Route path must not be empty.');

  const withLeadingSlash = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  if (withLeadingSlash.length > 1 && withLeadingSlash.endsWith('/')) {
    return withLeadingSlash.replace(/\/+$/, '') || '/';
  }
  return withLeadingSlash;
}

/**
 * Extracts and normalizes the URL pathname from a URL string or path (stripping query and hash).
 */
export function normalizePathname(rawUrl: string): string {
  const queryIdx = rawUrl.indexOf('?');
  const hashIdx = rawUrl.indexOf('#');
  let endIdx = rawUrl.length;
  if (queryIdx !== -1) {
    endIdx = Math.min(endIdx, queryIdx);
  }
  if (hashIdx !== -1) {
    endIdx = Math.min(endIdx, hashIdx);
  }

  const pathname = rawUrl.slice(0, endIdx);
  if (pathname.length === 0) {
    return '/';
  }
  return normalizeRoutePath(pathname);
}

/**
 * Deterministic comparator implementing FrankenKit's route specificity ranking:
 * static (4) > dynamic (3) > catch-all (2), with lexicographic and `id` tie-breaking.
 */
export function compareRoutes<
  T extends { readonly id: string; readonly segments: readonly RouteSegment[] },
>(a: T, b: T): number {
  const minLen = Math.min(a.segments.length, b.segments.length);

  for (let i = 0; i < minLen; i++) {
    const segA = a.segments[i];
    const segB = b.segments[i];
    if (!segA || !segB) {
      continue;
    }

    const rankDiff = SEGMENT_RANK[segB.kind] - SEGMENT_RANK[segA.kind];
    if (rankDiff !== 0) {
      return rankDiff;
    }

    if (segA.kind === 'static' && segB.kind === 'static' && segA.value !== segB.value) {
      return segA.value.localeCompare(segB.value, 'en');
    }
  }

  if (a.segments.length !== b.segments.length) {
    return b.segments.length - a.segments.length;
  }

  return a.id.localeCompare(b.id, 'en');
}

/**
 * Returns a new deterministically sorted copy of `routes`.
 */
export function sortRoutes<
  T extends { readonly id: string; readonly segments: readonly RouteSegment[] },
>(routes: readonly T[]): T[] {
  return [...routes].sort(compareRoutes);
}

function isRouteManifest(
  input: RouteManifest | readonly RouteDefinition[],
): input is RouteManifest {
  return !Array.isArray(input);
}

function decodePathSegments(pathname: string): string[] | undefined {
  if (pathname === '/') {
    return [];
  }
  const rawSegments = pathname.slice(1).split('/');
  const decoded: string[] = [];

  for (const rawSegment of rawSegments) {
    try {
      decoded.push(decodeURIComponent(rawSegment));
    } catch {
      return undefined;
    }
  }

  return decoded;
}

function matchSegments(
  routeSegments: readonly RouteSegment[],
  decodedSegments: readonly string[],
): Record<string, string> | undefined {
  const params: Record<string, string> = {};

  for (let i = 0; i < routeSegments.length; i++) {
    const routeSeg = routeSegments[i];
    if (!routeSeg) {
      return undefined;
    }

    if (routeSeg.kind === 'catch-all') {
      if (i >= decodedSegments.length) {
        return undefined;
      }
      params[routeSeg.name] = decodedSegments.slice(i).join('/');
      return params;
    }

    const incoming = decodedSegments[i];
    if (incoming === undefined || incoming.length === 0) {
      return undefined;
    }

    if (routeSeg.kind === 'static') {
      if (incoming !== routeSeg.value) {
        return undefined;
      }
    } else {
      params[routeSeg.name] = incoming;
    }
  }

  if (decodedSegments.length !== routeSegments.length) {
    return undefined;
  }

  return params;
}

function isScopePrefix(scopePath: string, pathname: string): boolean {
  if (scopePath === '/') {
    return true;
  }
  return pathname === scopePath || pathname.startsWith(`${scopePath}/`);
}

function hasGroupSegment(dir: string): boolean {
  if (dir.length === 0) {
    return false;
  }
  return dir.split('/').some((seg) => seg.startsWith('(') && seg.endsWith(')'));
}

function resolveNotFoundMatch(
  manifest: RouteManifest | undefined,
  pathname: string,
): RouteMatchResult {
  if (!manifest) {
    return {
      route: undefined,
      params: {},
      pathname,
      layoutIds: [],
      errorId: undefined,
      notFoundRoute: undefined,
      isNotFound: true,
    };
  }

  const matchingNotFounds = manifest.notFounds
    .filter((nf) => !hasGroupSegment(nf.dir) && isScopePrefix(nf.scopePath, pathname))
    .sort((a, b) => b.scopePath.length - a.scopePath.length || a.id.localeCompare(b.id, 'en'));

  const notFoundRoute = matchingNotFounds[0];
  const layoutIds: string[] = [];

  if (notFoundRoute) {
    const layoutById = new Map<string, SpecialRouteDefinition>(
      manifest.layouts.map((l) => [l.id, l]),
    );
    let currentLayoutId = notFoundRoute.parentLayoutId;
    while (currentLayoutId) {
      const layout = layoutById.get(currentLayoutId);
      if (!layout) {
        break;
      }
      layoutIds.unshift(layout.id);
      currentLayoutId = layout.parentLayoutId;
    }
  } else {
    const matchingLayouts = manifest.layouts
      .filter((l) => !hasGroupSegment(l.dir) && isScopePrefix(l.scopePath, pathname))
      .sort((a, b) => a.scopePath.length - b.scopePath.length || a.id.localeCompare(b.id, 'en'));
    for (const layout of matchingLayouts) {
      layoutIds.push(layout.id);
    }
  }

  const matchingErrors = manifest.errors
    .filter((e) => !hasGroupSegment(e.dir) && isScopePrefix(e.scopePath, pathname))
    .sort((a, b) => b.scopePath.length - a.scopePath.length || a.id.localeCompare(b.id, 'en'));

  return {
    route: undefined,
    params: {},
    pathname,
    layoutIds,
    errorId: matchingErrors[0]?.id,
    notFoundRoute,
    isNotFound: true,
  };
}

/**
 * Matches a URL pathname against a route manifest or route list deterministically.
 */
export function matchRoutes(
  routesOrManifest: RouteManifest | readonly RouteDefinition[],
  rawUrl: string,
): RouteMatchResult {
  const pathname = normalizePathname(rawUrl);
  const decodedSegments = decodePathSegments(pathname);
  const isManifest = isRouteManifest(routesOrManifest);
  const manifest = isManifest ? routesOrManifest : undefined;
  const sorted = sortRoutes(isManifest ? routesOrManifest.routes : routesOrManifest);

  if (!decodedSegments) {
    return resolveNotFoundMatch(manifest, pathname);
  }

  for (const route of sorted) {
    const params = matchSegments(route.segments, decodedSegments);
    if (params !== undefined) {
      return {
        route,
        params,
        pathname,
        layoutIds: route.layoutIds,
        errorId: route.errorId,
        notFoundRoute: undefined,
        isNotFound: false,
      };
    }
  }

  return resolveNotFoundMatch(manifest, pathname);
}

/**
 * Result of matching a URL pathname against discovered API route definitions.
 */
export interface ApiRouteMatchResult {
  readonly route: ApiRouteDefinition;
  readonly params: Readonly<Record<string, string>>;
  readonly pathname: string;
}

/**
 * Matches a URL pathname against discovered API route definitions deterministically.
 */
export function matchApiRoute(
  apiRoutes: readonly ApiRouteDefinition[],
  rawUrl: string,
): ApiRouteMatchResult | undefined {
  if (apiRoutes.length === 0) {
    return undefined;
  }
  const pathname = normalizePathname(rawUrl);
  const decodedSegments = decodePathSegments(pathname);
  if (!decodedSegments) {
    return undefined;
  }
  const sorted = sortRoutes(apiRoutes);
  for (const route of sorted) {
    const params = matchSegments(route.segments, decodedSegments);
    if (params !== undefined) {
      return {
        route,
        params,
        pathname,
      };
    }
  }
  return undefined;
}
