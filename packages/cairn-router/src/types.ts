/**
 * Classification of a URL route segment.
 */
export type RouteSegmentKind = 'static' | 'dynamic' | 'catch-all';

/**
 * Structured representation of a parsed URL segment.
 */
export type RouteSegment =
  | { readonly kind: 'static'; readonly value: string }
  | { readonly kind: 'dynamic'; readonly name: string }
  | { readonly kind: 'catch-all'; readonly name: string };

/**
 * Special file kinds recognized by the Cairn route scanner.
 */
export type SpecialRouteKind = 'layout' | 'error' | 'not-found';

/**
 * Route metadata for a leaf page route.
 */
export interface RouteDefinition {
  readonly id: string;
  readonly path: string;
  readonly file: string;
  readonly segments: readonly RouteSegment[];
  readonly paramNames: readonly string[];
  readonly parentId: string | undefined;
  readonly layoutIds: readonly string[];
  readonly errorId: string | undefined;
  readonly notFoundId: string | undefined;
  readonly isIndex: boolean;
}

/**
 * Metadata for a special boundary file (`_layout`, `_error`, `_not-found`).
 */
export interface SpecialRouteDefinition {
  readonly id: string;
  readonly kind: SpecialRouteKind;
  readonly scopePath: string;
  readonly dir: string;
  readonly file: string;
  readonly parentLayoutId: string | undefined;
}

/**
 * Complete discovered and sorted route manifest.
 */
export interface RouteManifest {
  readonly routes: readonly RouteDefinition[];
  readonly layouts: readonly SpecialRouteDefinition[];
  readonly errors: readonly SpecialRouteDefinition[];
  readonly notFounds: readonly SpecialRouteDefinition[];
}

/**
 * Result of matching a URL pathname against a route manifest or route list.
 */
export interface RouteMatchResult {
  readonly route: RouteDefinition | undefined;
  readonly params: Readonly<Record<string, string>>;
  readonly pathname: string;
  readonly layoutIds: readonly string[];
  readonly errorId: string | undefined;
  readonly notFoundRoute: SpecialRouteDefinition | undefined;
  readonly isNotFound: boolean;
}
