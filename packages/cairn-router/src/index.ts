import { invariant } from '@cairn/core';

/**
 * Classification of a URL route segment.
 */
export type RouteSegmentKind = 'static' | 'dynamic' | 'optional' | 'catch-all';

/**
 * Minimal route metadata contract established in M1.0.
 * Full file-system scanning and matching are implemented in M2.
 */
export interface RouteDefinition {
  readonly id: string;
  readonly path: string;
  readonly file: string;
}

/**
 * Normalizes a route path to start with `/` and omit trailing slashes (except `/`).
 */
export function normalizeRoutePath(rawPath: string): string {
  invariant(rawPath.length > 0, 'Route path must not be empty.');

  const withLeadingSlash = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  if (withLeadingSlash.length > 1 && withLeadingSlash.endsWith('/')) {
    return withLeadingSlash.slice(0, -1);
  }
  return withLeadingSlash;
}
