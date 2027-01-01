import type { ComponentType, FormHTMLAttributes, Ref } from 'react';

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
 * Special file kinds recognized by the FrankenKit route scanner.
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
  readonly middlewareIds?: readonly string[] | undefined;
  readonly isIndex: boolean;
}

/**
 * Route metadata for a standalone API endpoint (`route.ts` / `route.js`).
 */
export interface ApiRouteDefinition {
  readonly id: string;
  readonly path: string;
  readonly file: string;
  readonly segments: readonly RouteSegment[];
  readonly paramNames: readonly string[];
  readonly middlewareIds: readonly string[];
}

/**
 * Metadata for a directory-scoped request middleware file (`_middleware.ts` / `_middleware.js`).
 */
export interface MiddlewareDefinition {
  readonly id: string;
  readonly scopePath: string;
  readonly dir: string;
  readonly file: string;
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
  readonly apiRoutes?: readonly ApiRouteDefinition[] | undefined;
  readonly middlewares?: readonly MiddlewareDefinition[] | undefined;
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
 * Augmentable application-specific `locals` interface.
 *
 * Applications extend this via `declare module '@frankenkit/router' { interface FrankenKitAppLocals { ... } }`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface FrankenKitAppLocals {}

/**
 * Effective `locals` map type: `FrankenKitAppLocals` when augmented, otherwise `Record<string, unknown>`.
 */
export type FrankenKitLocals = keyof FrankenKitAppLocals extends never
  ? Record<string, unknown>
  : FrankenKitAppLocals;

/**
 * Request-scoped context shape shared between route loaders/actions, middleware, API handlers, and `@frankenkit/server`.
 */
export interface RouteDataContext {
  readonly request: Request;
  readonly url: URL;
  readonly headers: Headers;
  readonly params: Readonly<Record<string, string>>;
  readonly locals: FrankenKitLocals;
  readonly platformContext?: unknown;
}

/**
 * Arguments passed to an API route method handler (`GET`, `POST`, etc.).
 */
export interface ApiHandlerArgs<
  TParams extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
> {
  readonly request: Request;
  readonly url: URL;
  readonly headers: Headers;
  readonly params: TParams;
  readonly locals: FrankenKitLocals;
  readonly platformContext?: unknown;
  readonly context: RouteDataContext;
}

/**
 * Standalone API route HTTP method handler signature.
 */
export type ApiHandler<
  TParams extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
> = (args: ApiHandlerArgs<TParams>) => Response | Promise<Response>;

/**
 * Request-scoped context passed to `_middleware.ts` handlers.
 */
export type MiddlewareContext = RouteDataContext;

/**
 * Composable `_middleware.ts` handler signature.
 */
export type FrankenKitMiddleware = (
  context: MiddlewareContext,
  next: () => Promise<Response>,
) => Response | Promise<Response>;

/**
 * Raw URL search parameter map passed to a route `validateSearch` function.
 */
export type RawSearchParams = Readonly<Record<string, string | readonly string[]>>;

/**
 * Library-agnostic search parameter validator / parser exported by a route module.
 */
export type SearchValidator<TSearch = Record<string, never>> = (raw: RawSearchParams) => TSearch;

/**
 * Infers the validated search output type from a `SearchValidator`.
 */
export type InferSearch<TValidator> =
  TValidator extends SearchValidator<infer TSearch> ? TSearch : Record<string, never>;

/**
 * Arguments passed to a route `loader` function.
 */
export interface LoaderArgs<
  TParams extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
  TSearch = Record<string, never>,
  TContext extends RouteDataContext = RouteDataContext,
> {
  readonly request: Request;
  readonly params: TParams;
  readonly url: URL;
  readonly search: TSearch;
  readonly context: TContext;
}

/**
 * Arguments passed to a route `action` function.
 */
export type ActionArgs<
  TParams extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
  TSearch = Record<string, never>,
  TContext extends RouteDataContext = RouteDataContext,
> = LoaderArgs<TParams, TSearch, TContext>;

/**
 * Server-only route `loader` function signature.
 */
export type LoaderFunction<
  TData = unknown,
  TParams extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
  TSearch = Record<string, never>,
  TContext extends RouteDataContext = RouteDataContext,
> = (args: LoaderArgs<TParams, TSearch, TContext>) => Promise<TData> | TData;

/**
 * Server-only route `action` function signature.
 */
export type ActionFunction<
  TData = unknown,
  TParams extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
  TSearch = Record<string, never>,
  TContext extends RouteDataContext = RouteDataContext,
> = (args: ActionArgs<TParams, TSearch, TContext>) => Promise<TData> | TData;

/**
 * Infers the serialized data type returned by a route `loader`, excluding `Response` redirects.
 */
export type InferLoaderData<TLoader> = TLoader extends (...args: never[]) => infer TResult
  ? Exclude<Awaited<TResult>, Response>
  : undefined;

/**
 * Infers the serialized data type returned by a route `action`, excluding `Response` redirects.
 */
export type InferActionData<TAction> = TAction extends (...args: never[]) => infer TResult
  ? Exclude<Awaited<TResult>, Response>
  : undefined;

/**
 * Augmentable route registry populated by `.frankenkit/types/routes.d.ts` in Phase 3.3+.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface FrankenKitRouteRegistry {}

/**
 * Union of registered route paths when `FrankenKitRouteRegistry` is augmented.
 */
export type RegisteredRoutePath = keyof FrankenKitRouteRegistry;

/**
 * Union of registered route IDs when `FrankenKitRouteRegistry` is augmented.
 */
export type RegisteredRouteId = [RegisteredRoutePath] extends [never]
  ? string
  : {
      [K in Extract<RegisteredRoutePath, string>]: FrankenKitRouteRegistry[K] extends {
        readonly id: infer TId;
      }
        ? TId
        : never;
    }[Extract<RegisteredRoutePath, string>];

/**
 * External URL formats supported by `<Link>` without requiring registration.
 */
export type ExternalUrl =
  `http://${string}` | `https://${string}` | `mailto:${string}` | `tel:${string}` | `//${string}`;

/**
 * Allows an optional `?query` or `#hash` suffix on a registered route path.
 */
export type RoutePathWithSuffix<TPath extends string> =
  TPath | `${TPath}?${string}` | `${TPath}#${string}`;

/**
 * Type-safe route destination (falls back to `string` before typegen augments `FrankenKitRouteRegistry`).
 */
export type RouteDestination = [RegisteredRoutePath] extends [never]
  ? string
  : RoutePathWithSuffix<Extract<RegisteredRoutePath, string>>;

/**
 * Destination accepted by `<Link>` (registered route or external URL).
 */
// `RegisteredRoutePath` is `never` until augmented by `.frankenkit/types/routes.d.ts` in consumer apps.
export type LinkDestination = [RegisteredRoutePath] extends [never]
  ? string
  : // eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents
    RoutePathWithSuffix<Extract<RegisteredRoutePath, string>> | ExternalUrl;

/**
 * Extracts the parameter map for a given route destination from `FrankenKitRouteRegistry`.
 */
export type RouteParamsFor<TTo extends string> = [RegisteredRoutePath] extends [never]
  ? Readonly<Record<string, string>>
  : TTo extends RegisteredRoutePath
    ? FrankenKitRouteRegistry[TTo] extends { readonly params: infer TParams }
      ? TParams
      : Record<string, never>
    : TTo extends `${infer TBase}?${string}`
      ? TBase extends RegisteredRoutePath
        ? FrankenKitRouteRegistry[TBase] extends { readonly params: infer TParams }
          ? TParams
          : Record<string, never>
        : Record<string, never>
      : TTo extends `${infer TBase}#${string}`
        ? TBase extends RegisteredRoutePath
          ? FrankenKitRouteRegistry[TBase] extends { readonly params: infer TParams }
            ? TParams
            : Record<string, never>
          : Record<string, never>
        : Record<string, never>;

/**
 * Extracts the validated search type for a given route destination from `FrankenKitRouteRegistry`.
 */
export type RouteSearchFor<TTo extends string> = [RegisteredRoutePath] extends [never]
  ? Readonly<Record<string, string | readonly string[] | number | boolean | undefined>>
  : TTo extends RegisteredRoutePath
    ? FrankenKitRouteRegistry[TTo] extends { readonly search: infer TSearch }
      ? TSearch
      : Record<string, never>
    : TTo extends `${infer TBase}?${string}`
      ? TBase extends RegisteredRoutePath
        ? FrankenKitRouteRegistry[TBase] extends { readonly search: infer TSearch }
          ? TSearch
          : Record<string, never>
        : Record<string, never>
      : TTo extends `${infer TBase}#${string}`
        ? TBase extends RegisteredRoutePath
          ? FrankenKitRouteRegistry[TBase] extends { readonly search: infer TSearch }
            ? TSearch
            : Record<string, never>
          : Record<string, never>
        : Record<string, never>;

/**
 * Resolves to `true` when `TParams` has at least one required parameter key.
 */
export type HasRequiredParams<TParams> =
  Record<string, never> extends TParams ? false : keyof TParams extends never ? false : true;

declare const FRANKENKIT_HREF_BRAND: unique symbol;

/**
 * Branded string returned by `href()`, assignable to `string` and accepted by `useNavigate()`.
 */
export type ResolvedHref = string & {
  readonly [FRANKENKIT_HREF_BRAND]: true;
};

/**
 * Union of registered route paths that require no dynamic parameters.
 */
export type StaticRoutePath = [RegisteredRoutePath] extends [never]
  ? never
  : {
      [K in Extract<RegisteredRoutePath, string>]: HasRequiredParams<
        FrankenKitRouteRegistry[K] extends { readonly params: infer TParams }
          ? TParams
          : Record<string, never>
      > extends true
        ? never
        : K;
    }[Extract<RegisteredRoutePath, string>];

/**
 * Destination accepted by `useNavigate()`: static registered routes or `href()` output.
 */
export type NavigateDestination = [RegisteredRoutePath] extends [never]
  ? string
  : // eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents
    RoutePathWithSuffix<StaticRoutePath> | ResolvedHref;

/**
 * Props passed to a leaf route component.
 */
export interface RouteComponentProps<
  TParams extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
  TLoaderData = undefined,
  TSearch = Record<string, never>,
  TActionData = undefined,
> {
  readonly params: TParams;
  readonly loaderData?: TLoaderData | undefined;
  readonly search?: TSearch | undefined;
  readonly actionData?: TActionData | undefined;
}

/**
 * Props passed to a route-level `_error.tsx` boundary component.
 */
export interface ErrorBoundaryProps {
  readonly error: unknown;
  readonly reset: () => void;
}

/**
 * Successful JSON payload returned by `${base}__frankenkit/data`.
 */
export interface FrankenKitDataPayload {
  readonly loaderData: Readonly<Record<string, unknown>>;
  readonly search?: unknown;
  readonly actionData?: unknown;
  readonly notFound?: boolean | undefined;
}

/**
 * Redirect descriptor returned by `${base}__frankenkit/data` so `fetch()` can handle redirects explicitly.
 */
export interface FrankenKitDataRedirectPayload {
  readonly __frankenkitRedirect: true;
  readonly location: string;
  readonly status: number;
}

/**
 * Error descriptor returned by `${base}__frankenkit/data`.
 */
export interface FrankenKitDataErrorPayload {
  readonly __frankenkitError: true;
  readonly message: string;
  readonly status?: number | undefined;
}

/**
 * Not-found descriptor returned by `${base}__frankenkit/data` when a loader throws 404.
 */
export interface FrankenKitDataNotFoundPayload {
  readonly __frankenkitNotFound: true;
  readonly status: number;
}

/**
 * Union of JSON payloads returned by `${base}__frankenkit/data`.
 */
export type FrankenKitDataResponse =
  | FrankenKitDataPayload
  | FrankenKitDataRedirectPayload
  | FrankenKitDataNotFoundPayload
  | FrankenKitDataErrorPayload;

/**
 * Shape of a route or layout module.
 */
export interface RouteModule {
  readonly default: ComponentType<RouteComponentProps>;
  readonly loader?: ((args: LoaderArgs<never, never, never>) => unknown) | undefined;
  readonly action?: ((args: ActionArgs<never, never, never>) => unknown) | undefined;
  readonly validateSearch?: SearchValidator<unknown> | undefined;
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
 * HTTP methods supported by `router.submit()`.
 */
export type SubmitMethod =
  'get' | 'post' | 'put' | 'patch' | 'delete' | 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Form encoding types supported by `router.submit()`.
 */
export type SubmitEncType =
  'application/x-www-form-urlencoded' | 'multipart/form-data' | 'text/plain';

/**
 * Input types accepted by `router.submit()`.
 */
export type SubmitTarget =
  HTMLFormElement | FormData | URLSearchParams | Readonly<Record<string, string | Blob>>;

/**
 * Options accepted by `router.submit()`.
 */
export interface SubmitOptions {
  readonly method?: SubmitMethod | undefined;
  readonly action?: string | undefined;
  readonly encType?: SubmitEncType | undefined;
  readonly replace?: boolean | undefined;
}

/**
 * Programmatic form submission function returned by `useSubmit()`.
 */
export type SubmitFunction = (target: SubmitTarget, options?: SubmitOptions) => Promise<void>;

/**
 * Props for FrankenKit's progressive-enhancement `<Form />` component.
 */
export type FormProps = Omit<
  FormHTMLAttributes<HTMLFormElement>,
  'method' | 'action' | 'encType'
> & {
  readonly method?: SubmitMethod | undefined;
  readonly action?: string | undefined;
  readonly encType?: SubmitEncType | undefined;
  readonly replace?: boolean | undefined;
  readonly ref?: Ref<HTMLFormElement> | undefined;
};

/**
 * Current router navigation and mutation pending state returned by `useNavigation()`.
 */
export interface NavigationState {
  readonly state: 'idle' | 'submitting' | 'loading';
  readonly location?: RouterLocation | undefined;
  readonly formMethod?: string | undefined;
  readonly formAction?: string | undefined;
}

/**
 * Request init passed to a custom `submitData` transport.
 */
export interface SubmitDataInit {
  readonly method: string;
  readonly body?: BodyInit | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly signal: AbortSignal;
}

/**
 * Options accepted by `createRouter`.
 */
export interface CreateRouterOptions {
  readonly manifest: RouteManifest;
  readonly modules: RouteModuleRegistry;
  readonly initialUrl?: string | undefined;
  readonly base?: string | undefined;
  readonly history?: HistoryAdapter | undefined;
  readonly initialLoaderData?: Readonly<Record<string, unknown>> | undefined;
  readonly initialSearch?: unknown;
  readonly initialActionData?: unknown;
  readonly initialNotFound?: boolean | undefined;
  readonly initialNotFoundId?: string | undefined;
  readonly initialLoadError?: unknown;
  readonly dataLoading?: boolean | undefined;
  readonly fetchData?:
    ((targetUrl: string, signal: AbortSignal) => Promise<FrankenKitDataResponse>) | undefined;
  readonly submitData?:
    ((targetUrl: string, init: SubmitDataInit) => Promise<FrankenKitDataResponse>) | undefined;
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
  readonly loaderData: Readonly<Record<string, unknown>>;
  readonly search: unknown;
  readonly actionData: unknown;
  readonly loadError: unknown;
  readonly isNavigating: boolean;
  readonly navigation: NavigationState;
}

/**
 * Function signature returned by `useNavigate()`.
 */
export type NavigateFunction = (
  to: NavigateDestination,
  options?: NavigateOptions,
) => Promise<void>;

/**
 * Client router instance.
 */
export interface Router {
  readonly manifest: RouteManifest;
  readonly base: string;
  getSnapshot(): RouterSnapshot;
  navigate(to: string, options?: NavigateOptions): Promise<void>;
  submit(target: SubmitTarget, options?: SubmitOptions): Promise<void>;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}
