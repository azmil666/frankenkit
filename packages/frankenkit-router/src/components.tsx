import { FrankenKitError } from '@frankenkit/core';
import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type ComponentType,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type SubmitEvent,
} from 'react';
import { buildHref, prependBase } from './href.js';
import { createRouter, formatLocationUrl, getApplicableErrors } from './router.js';
import type {
  ErrorBoundaryProps,
  FormProps,
  HasRequiredParams,
  InferActionData,
  InferLoaderData,
  LinkDestination,
  NavigateDestination,
  NavigateFunction,
  NavigationState,
  RegisteredRouteId,
  RegisteredRoutePath,
  RouteComponentProps,
  RouteManifest,
  RouteModuleRegistry,
  RouteParamsFor,
  RouteSearchFor,
  Router,
  RouterLocation,
  RouterSnapshot,
  SpecialRouteDefinition,
  SubmitFunction,
  SubmitOptions,
  SubmitTarget,
} from './types.js';

interface RouterContextValue {
  readonly router: Router;
  readonly snapshot: RouterSnapshot;
}

const RouterContext = createContext<RouterContextValue | undefined>(undefined);
const OutletDepthContext = createContext<number>(0);
const RouteIdContext = createContext<string | undefined>(undefined);

function useRouterContext(hookName: string): RouterContextValue {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new FrankenKitError(`${hookName}() must be used inside <FrankenKitRouter>.`, {
      code: 'FRANKENKIT_ROUTER_CONTEXT_MISSING',
      statusCode: 500,
    });
  }
  return ctx;
}

/**
 * Returns decoded dynamic parameters for the currently matched route.
 */
export function useParams(): Readonly<Record<string, string>> {
  const { snapshot } = useRouterContext('useParams');
  return snapshot.match.params;
}

/**
 * Returns the current router location (`pathname`, `search`, `hash`).
 */
export function useLocation(): RouterLocation {
  const { snapshot } = useRouterContext('useLocation');
  return snapshot.location;
}

/**
 * Resolves a loader data type from either a loader function type (`typeof loader`) or a direct data type.
 */
export type ResolveLoaderData<T> = T extends (...args: never[]) => unknown ? InferLoaderData<T> : T;

/**
 * Resolves an action data type from either an action function type (`typeof action`) or a direct data type.
 */
export type ResolveActionData<T> = T extends (...args: never[]) => unknown ? InferActionData<T> : T;

/**
 * Returns the loader data for the current route or layout.
 */
export function useLoaderData<T = unknown>(): ResolveLoaderData<T> {
  const { snapshot } = useRouterContext('useLoaderData');
  const routeId = useContext(RouteIdContext);
  if (routeId === undefined) {
    return undefined as ResolveLoaderData<T>;
  }
  return snapshot.loaderData[routeId] as ResolveLoaderData<T>;
}

/**
 * Returns the loader data for a specific matched route or layout ID.
 */
export function useRouteLoaderData<T = unknown>(
  routeId: RegisteredRouteId | (string & {}),
): ResolveLoaderData<T> | undefined {
  const { snapshot } = useRouterContext('useRouteLoaderData');
  return snapshot.loaderData[routeId] as ResolveLoaderData<T> | undefined;
}

/**
 * Returns the validated search parameters for the current route.
 */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function useSearch<T = Record<string, unknown>>(): T {
  const { snapshot } = useRouterContext('useSearch');
  return snapshot.search as T;
}

/**
 * Returns the action data from the latest submission on the current route, if any.
 */
export function useActionData<T = unknown>(): ResolveActionData<T> | undefined {
  const { snapshot } = useRouterContext('useActionData');
  return snapshot.actionData as ResolveActionData<T> | undefined;
}

/**
 * Returns a programmatic form submission function bound to the current router.
 */
export function useSubmit(): SubmitFunction {
  const { router } = useRouterContext('useSubmit');
  return useCallback(
    (target: SubmitTarget, options?: SubmitOptions) => {
      return router.submit(target, options);
    },
    [router],
  );
}

/**
 * Returns the current navigation and form-submission pending state.
 */
export function useNavigation(): NavigationState {
  const { snapshot } = useRouterContext('useNavigation');
  return snapshot.navigation;
}

/**
 * Returns a programmatic navigation function.
 */
export function useNavigate(): NavigateFunction {
  const { router } = useRouterContext('useNavigate');
  return useCallback(
    (to: NavigateDestination, options) => {
      return router.navigate(to, options);
    },
    [router],
  );
}

interface InternalErrorBoundaryProps {
  readonly fallback: ComponentType<ErrorBoundaryProps> | undefined;
  readonly resetKey: string;
  readonly children: ReactNode;
}

interface InternalErrorBoundaryState {
  readonly hasError: boolean;
  readonly error: unknown;
  readonly prevResetKey: string;
}

function DefaultErrorFallback({ error, reset }: ErrorBoundaryProps): ReactElement {
  const message = error instanceof Error ? error.message : 'An unexpected route error occurred.';
  return (
    <div role="alert">
      <h2>Route Error</h2>
      <p>{message}</p>
      <button type="button" onClick={reset}>
        Retry
      </button>
    </div>
  );
}

class RouteErrorBoundary extends Component<InternalErrorBoundaryProps, InternalErrorBoundaryState> {
  constructor(props: InternalErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: undefined,
      prevResetKey: props.resetKey,
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<InternalErrorBoundaryState> {
    return { hasError: true, error };
  }

  static getDerivedStateFromProps(
    nextProps: InternalErrorBoundaryProps,
    prevState: InternalErrorBoundaryState,
  ): Partial<InternalErrorBoundaryState> | null {
    if (nextProps.resetKey !== prevState.prevResetKey) {
      return {
        hasError: false,
        error: undefined,
        prevResetKey: nextProps.resetKey,
      };
    }
    return null;
  }

  private readonly handleReset = (): void => {
    this.setState({ hasError: false, error: undefined });
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      const Fallback = this.props.fallback ?? DefaultErrorFallback;
      return <Fallback error={this.state.error} reset={this.handleReset} />;
    }
    return this.props.children;
  }
}

function DefaultNotFound(): ReactElement {
  return (
    <main>
      <h1>404 — Not Found</h1>
    </main>
  );
}

function getNearestErrorSpec(
  snapshot: RouterSnapshot,
  manifest: RouteManifest,
): SpecialRouteDefinition | undefined {
  const applicableErrors = getApplicableErrors(snapshot.match, manifest);
  if (applicableErrors.length === 0) {
    return undefined;
  }
  return [...applicableErrors].sort(
    (a, b) => b.dir.length - a.dir.length || a.id.localeCompare(b.id, 'en'),
  )[0];
}

function renderLoadErrorFallback(
  snapshot: RouterSnapshot,
  errorSpec: SpecialRouteDefinition | undefined,
): ReactElement {
  const Fallback =
    (errorSpec !== undefined ? snapshot.resolvedModules.errors[errorSpec.id] : undefined) ??
    DefaultErrorFallback;
  return <Fallback error={snapshot.loadError} reset={() => {}} />;
}

function renderAtDepth(
  snapshot: RouterSnapshot,
  manifest: RouteManifest,
  depth: number,
): ReactNode {
  const { match, resolvedModules, loadError } = snapshot;

  if (depth < match.layoutIds.length) {
    const layoutId = match.layoutIds[depth];
    if (!layoutId) {
      return null;
    }

    const LayoutComponent = resolvedModules.layouts[layoutId];
    if (!LayoutComponent) {
      return (
        <OutletDepthContext.Provider value={depth + 1}>
          {renderAtDepth(snapshot, manifest, depth + 1)}
        </OutletDepthContext.Provider>
      );
    }

    const LayoutComp = LayoutComponent as unknown as ComponentType<
      RouteComponentProps<Readonly<Record<string, string>>, unknown, unknown, unknown>
    >;

    return (
      <OutletDepthContext.Provider value={depth + 1}>
        <RouteIdContext.Provider value={layoutId}>
          <LayoutComp
            key={layoutId}
            params={match.params}
            loaderData={snapshot.loaderData[layoutId]}
            search={snapshot.search}
          />
        </RouteIdContext.Provider>
      </OutletDepthContext.Provider>
    );
  }

  if (depth > match.layoutIds.length) {
    return null;
  }

  if (loadError !== undefined) {
    const nearestErrorSpec = getNearestErrorSpec(snapshot, manifest);
    return renderLoadErrorFallback(snapshot, nearestErrorSpec);
  }

  if (match.isNotFound) {
    const NotFoundComponent = resolvedModules.notFound ?? DefaultNotFound;
    return (
      <RouteIdContext.Provider value={undefined}>
        <NotFoundComponent
          key={match.notFoundRoute?.id ?? '__frankenkit_not_found__'}
          params={match.params}
        />
      </RouteIdContext.Provider>
    );
  }

  if (!match.route || !resolvedModules.leaf) {
    return null;
  }

  const LeafComp = resolvedModules.leaf as unknown as ComponentType<
    RouteComponentProps<Readonly<Record<string, string>>, unknown, unknown, unknown>
  >;
  return (
    <RouteIdContext.Provider value={match.route.id}>
      <LeafComp
        key={match.route.id}
        params={match.params}
        loaderData={snapshot.loaderData[match.route.id]}
        search={snapshot.search}
        actionData={snapshot.actionData}
      />
    </RouteIdContext.Provider>
  );
}

/**
 * Renders the next child route or nested layout in the matched route chain.
 */
export function Outlet(): ReactElement | null {
  const { router, snapshot } = useRouterContext('Outlet');
  const depth = useContext(OutletDepthContext);

  const parentLayoutId = depth > 0 ? snapshot.match.layoutIds[depth - 1] : undefined;
  const applicableErrors = getApplicableErrors(snapshot.match, router.manifest);
  const matchingErrors = applicableErrors
    .filter((e) => e.parentLayoutId === parentLayoutId)
    .sort((a, b) => b.dir.length - a.dir.length || a.id.localeCompare(b.id, 'en'));
  const activeErrorSpec = matchingErrors[0];

  if (snapshot.loadError !== undefined && activeErrorSpec !== undefined) {
    const nearestErrorSpec = getNearestErrorSpec(snapshot, router.manifest);
    if (nearestErrorSpec?.id === activeErrorSpec.id) {
      return (
        <RouteErrorBoundary
          key={activeErrorSpec.id}
          fallback={snapshot.resolvedModules.errors[activeErrorSpec.id]}
          resetKey={formatLocationUrl(snapshot.location)}
        >
          {renderLoadErrorFallback(snapshot, activeErrorSpec)}
        </RouteErrorBoundary>
      );
    }
  }

  const child = renderAtDepth(snapshot, router.manifest, depth);
  if (child === null || child === undefined) {
    return null;
  }

  if (activeErrorSpec !== undefined) {
    return (
      <RouteErrorBoundary
        key={activeErrorSpec.id}
        fallback={snapshot.resolvedModules.errors[activeErrorSpec.id]}
        resetKey={formatLocationUrl(snapshot.location)}
      >
        {child}
      </RouteErrorBoundary>
    );
  }

  return <>{child}</>;
}

/**
 * Props for `<FrankenKitRouter />`.
 */
export type FrankenKitRouterProps =
  | {
      readonly router: Router;
      readonly manifest?: never;
      readonly modules?: never;
      readonly initialUrl?: never;
      readonly base?: never;
    }
  | {
      readonly router?: never;
      readonly manifest: RouteManifest;
      readonly modules: RouteModuleRegistry;
      readonly initialUrl?: string | undefined;
      readonly base?: string | undefined;
    };

/**
 * Top-level React router provider that renders the matched layout chain and leaf route.
 */
export function FrankenKitRouter(props: FrankenKitRouterProps): ReactElement {
  const router = useMemo<Router>(() => {
    if (props.router) {
      return props.router;
    }
    return createRouter({
      manifest: props.manifest,
      modules: props.modules,
      ...(props.initialUrl !== undefined ? { initialUrl: props.initialUrl } : {}),
      ...(props.base !== undefined ? { base: props.base } : {}),
    });
  }, [props.router, props.manifest, props.modules, props.initialUrl, props.base]);

  const ownsRouter = props.router === undefined;
  const pendingDisposeRouterRef = useRef<Router | null>(null);
  useEffect(() => {
    if (!ownsRouter) {
      return;
    }
    if (pendingDisposeRouterRef.current === router) {
      pendingDisposeRouterRef.current = null;
    }
    return () => {
      pendingDisposeRouterRef.current = router;
      queueMicrotask(() => {
        if (pendingDisposeRouterRef.current === router) {
          pendingDisposeRouterRef.current = null;
          router.dispose();
        }
      });
    };
  }, [ownsRouter, router]);

  const subscribe = useCallback((listener: () => void) => router.subscribe(listener), [router]);
  const getSnapshot = useCallback(() => router.getSnapshot(), [router]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const contextValue = useMemo<RouterContextValue>(
    () => ({ router, snapshot }),
    [router, snapshot],
  );

  const applicableErrors = getApplicableErrors(snapshot.match, router.manifest);
  const rootErrorSpec = applicableErrors
    .filter((e) => e.parentLayoutId === undefined)
    .sort((a, b) => b.dir.length - a.dir.length || a.id.localeCompare(b.id, 'en'))[0];

  const nearestErrorSpec = getNearestErrorSpec(snapshot, router.manifest);
  const isRootLoadError =
    snapshot.loadError !== undefined &&
    (nearestErrorSpec === undefined || nearestErrorSpec.id === rootErrorSpec?.id);
  const content = isRootLoadError
    ? renderLoadErrorFallback(snapshot, rootErrorSpec)
    : renderAtDepth(snapshot, router.manifest, 0);
  const resetKey = formatLocationUrl(snapshot.location);

  return (
    <RouterContext.Provider value={contextValue}>
      <OutletDepthContext.Provider value={0}>
        <RouteErrorBoundary fallback={undefined} resetKey={resetKey}>
          {rootErrorSpec !== undefined ? (
            <RouteErrorBoundary
              key={rootErrorSpec.id}
              fallback={snapshot.resolvedModules.errors[rootErrorSpec.id]}
              resetKey={resetKey}
            >
              {content}
            </RouteErrorBoundary>
          ) : (
            content
          )}
        </RouteErrorBoundary>
      </OutletDepthContext.Provider>
    </RouterContext.Provider>
  );
}

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : false;

/**
 * Parameter props for `<Link />`, enforcing required `params` on dynamic routes when typegen is active.
 */
export type LinkParamsProps<TTo extends LinkDestination> = [RegisteredRoutePath] extends [never]
  ? { readonly params?: Readonly<Record<string, string>> | undefined }
  : IsUnion<TTo> extends true
    ? { readonly params?: RouteParamsFor<TTo> | undefined }
    : HasRequiredParams<RouteParamsFor<TTo>> extends true
      ? { readonly params: RouteParamsFor<TTo> }
      : { readonly params?: never };

/**
 * Search parameter props for `<Link />`, typed via `FrankenKitRouteRegistry` when typegen is active.
 */
export type LinkSearchProps<TTo extends LinkDestination> = [RegisteredRoutePath] extends [never]
  ? {
      readonly search?:
        | Readonly<Record<string, string | readonly string[] | number | boolean | undefined>>
        | undefined;
    }
  : { readonly search?: RouteSearchFor<TTo> | undefined };

/**
 * Props for `<Link />`.
 */
export type LinkProps<TTo extends LinkDestination = LinkDestination> = Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  'href'
> & {
  readonly to: TTo;
  readonly replace?: boolean | undefined;
  readonly ref?: Ref<HTMLAnchorElement> | undefined;
} & LinkParamsProps<TTo> &
  LinkSearchProps<TTo>;

function isExternalHref(targetHref: string): boolean {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(targetHref)) {
    if (typeof window === 'undefined') {
      return true;
    }
    try {
      return new URL(targetHref, window.location.origin).origin !== window.location.origin;
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Accessible client-side navigation link that preserves native browser behavior for external or modified clicks.
 */
export function Link<TTo extends LinkDestination>({
  to,
  params,
  search,
  replace,
  onClick,
  ref,
  ...rest
}: LinkProps<TTo>): ReactElement {
  const { router } = useRouterContext('Link');
  const resolvedHref = prependBase(buildHref(to, params, search), router.base);

  const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      (rest.target !== undefined && rest.target !== '_self') ||
      rest.download !== undefined ||
      isExternalHref(resolvedHref)
    ) {
      return;
    }

    event.preventDefault();
    void router.navigate(resolvedHref, replace !== undefined ? { replace } : undefined);
  };

  return (
    <a
      {...(ref !== undefined ? { ref } : {})}
      href={resolvedHref}
      onClick={handleClick}
      {...rest}
    />
  );
}

function getSubmitterElement(nativeEvent: Event): HTMLElement | null {
  if ('submitter' in nativeEvent) {
    const candidate = (nativeEvent as { readonly submitter?: unknown }).submitter;
    if (candidate instanceof HTMLElement) {
      return candidate;
    }
  }
  return null;
}

/**
 * Progressive-enhancement `<form>` component that submits via `router.submit()` when hydrated
 * and falls back to native `GET`/`POST` submission when JavaScript is unavailable.
 */
export function Form({
  method = 'get',
  action,
  encType,
  replace,
  onSubmit,
  ref,
  ...rest
}: FormProps): ReactElement {
  const { router, snapshot } = useRouterContext('Form');
  const normalizedMethod = method.toLowerCase();
  const nativeMethod: 'get' | 'post' = normalizedMethod === 'get' ? 'get' : 'post';
  const rawAction = action ?? snapshot.location.pathname;
  const resolvedAction = prependBase(rawAction, router.base);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    onSubmit?.(event);
    if (event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    const form = event.currentTarget;
    const submitter = getSubmitterElement(event.nativeEvent);
    const formData = submitter ? new FormData(form, submitter) : new FormData(form);
    void router.submit(formData, {
      method,
      action: resolvedAction,
      ...(encType !== undefined ? { encType } : {}),
      ...(replace !== undefined ? { replace } : {}),
    });
  };

  return (
    <form
      {...(ref !== undefined ? { ref } : {})}
      method={nativeMethod}
      action={resolvedAction}
      {...(encType !== undefined ? { encType } : {})}
      onSubmit={handleSubmit}
      {...rest}
    />
  );
}
