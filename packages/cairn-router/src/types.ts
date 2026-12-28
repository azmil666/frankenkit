import type { ComponentType } from 'react';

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

/**
 * Current browser or router location.
 */
export interface RouterLocation {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

/**
 * Options for programmatic or `<Link>` navigation.
 */
export interface NavigateOptions {
  readonly replace?: boolean | undefined;
}

/**
 * Augmentable route registry populated by `.cairn/types/routes.d.ts` in Phase 3.3.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface CairnRouteRegistry {}

/**
 * Union of registered route paths when `CairnRouteRegistry` is augmented.
 */
export type RegisteredRoutePath = keyof CairnRouteRegistry;

/**
 * Type-safe route destination (falls back to `string` before typegen augments `CairnRouteRegistry`).
 */
export type RouteDestination = [RegisteredRoutePath] extends [never] ? string : RegisteredRoutePath;

/**
 * Props passed to a leaf route component.
 */
export interface RouteComponentProps<
  TParams extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
> {
  readonly params: TParams;
}

/**
 * Props passed to a route-level `_error.tsx` boundary component.
 */
export interface ErrorBoundaryProps {
  readonly error: unknown;
  readonly reset: () => void;
}

/**
 * Shape of a route or layout module.
 */
export interface RouteModule {
  readonly default: ComponentType<RouteComponentProps>;
}

/**
 * Shape of an `_error.tsx` boundary module.
 */
export interface ErrorRouteModule {
  readonly default: ComponentType<ErrorBoundaryProps>;
}

/**
 * Lazy loader for a route, layout, or not-found module.
 */
export type RouteModuleLoader = () => Promise<RouteModule>;

/**
 * Lazy loader for an error boundary module.
 */
export type ErrorModuleLoader = () => Promise<ErrorRouteModule>;

/**
 * Registry mapping manifest IDs to eager modules or lazy module loaders.
 */
export interface RouteModuleRegistry {
  readonly routes: Readonly<Record<string, RouteModule | RouteModuleLoader>>;
  readonly layouts?: Readonly<Record<string, RouteModule | RouteModuleLoader>> | undefined;
  readonly errors?: Readonly<Record<string, ErrorRouteModule | ErrorModuleLoader>> | undefined;
  readonly notFounds?: Readonly<Record<string, RouteModule | RouteModuleLoader>> | undefined;
}

/**
 * Abstraction over browser History API or in-memory test history.
 */
export interface HistoryAdapter {
  getLocation(): RouterLocation;
  push(url: string): void;
  replace(url: string): void;
  subscribe(listener: () => void): () => void;
}

/**
 * Options accepted by `createRouter`.
 */
export interface CreateRouterOptions {
  readonly manifest: RouteManifest;
  readonly modules: RouteModuleRegistry;
  readonly initialUrl?: string | undefined;
  readonly history?: HistoryAdapter | undefined;
}

/**
 * Resolved React components for the active route match.
 */
export interface ResolvedRouteModules {
  readonly layouts: Readonly<Record<string, RouteModule['default']>>;
  readonly leaf: RouteModule['default'] | undefined;
  readonly errors: Readonly<Record<string, ErrorRouteModule['default']>>;
  readonly notFound: RouteModule['default'] | undefined;
}

/**
 * Immutable snapshot of the router state.
 */
export interface RouterSnapshot {
  readonly location: RouterLocation;
  readonly match: RouteMatchResult;
  readonly resolvedModules: ResolvedRouteModules;
  readonly loadError: unknown;
  readonly isNavigating: boolean;
}

/**
 * Function signature returned by `useNavigate()`.
 */
export type NavigateFunction = (to: RouteDestination, options?: NavigateOptions) => Promise<void>;

/**
 * Client router instance.
 */
export interface Router {
  readonly manifest: RouteManifest;
  getSnapshot(): RouterSnapshot;
  navigate(to: string, options?: NavigateOptions): Promise<void>;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}
