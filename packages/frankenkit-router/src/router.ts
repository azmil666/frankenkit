import { FrankenKitError } from '@frankenkit/core';
import { normalizeBase, prependBase, stripBase } from './href.js';
import { matchRoutes } from './matcher.js';
import type {
  FrankenKitDataResponse,
  CreateRouterOptions,
  ErrorModuleLoader,
  ErrorRouteModule,
  HistoryAdapter,
  NavigateOptions,
  ResolvedRouteModules,
  RouteManifest,
  RouteMatchResult,
  RouteModule,
  RouteModuleLoader,
  RouteModuleRegistry,
  Router,
  RouterLocation,
  RouterSnapshot,
  SpecialRouteDefinition,
  SubmitDataInit,
  SubmitOptions,
  SubmitTarget,
} from './types.js';

export function parseLocationString(rawUrl: string): RouterLocation {
  const hashIdx = rawUrl.indexOf('#');
  const hash = hashIdx !== -1 ? rawUrl.slice(hashIdx) : '';
  const withoutHash = hashIdx !== -1 ? rawUrl.slice(0, hashIdx) : rawUrl;

  const searchIdx = withoutHash.indexOf('?');
  const search = searchIdx !== -1 ? withoutHash.slice(searchIdx) : '';
  const rawPathname = searchIdx !== -1 ? withoutHash.slice(0, searchIdx) : withoutHash;
  const pathname =
    rawPathname.length === 0 ? '/' : rawPathname.startsWith('/') ? rawPathname : `/${rawPathname}`;

  return { pathname, search, hash };
}

function stripTrailingSlash(pathname: string): string {
  if (pathname.length <= 1) {
    return pathname;
  }
  const stripped = pathname.replace(/\/+$/, '');
  return stripped.length === 0 ? '/' : stripped;
}

function parseRawSearchObject(
  search: string,
): Readonly<Record<string, string | readonly string[]>> {
  const raw = Object.create(null) as Record<string, string | readonly string[]>;
  if (search.length === 0) {
    return raw;
  }
  const query = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(query);
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    raw[key] = values.length === 1 ? (values[0] ?? '') : values;
  }
  return raw;
}

function resolveSpaSearch(
  location: RouterLocation,
  match: RouteMatchResult,
  moduleCache: Map<string, unknown>,
  fallbackSearch: unknown,
): unknown {
  if (match.route && !match.isNotFound) {
    const cached = moduleCache.get(match.route.id) as RouteModule | undefined;
    if (typeof cached?.validateSearch === 'function') {
      return cached.validateSearch(parseRawSearchObject(location.search));
    }
  }
  return fallbackSearch ?? {};
}

export function formatLocationUrl(location: RouterLocation): string {
  return `${location.pathname}${location.search}${location.hash}`;
}

function getAncestorDirsFromDir(dir: string): Set<string> {
  if (dir === '' || dir === '.') {
    return new Set(['']);
  }
  const parts = dir.split('/');
  const ancestors = new Set<string>(['']);
  for (let i = 0; i < parts.length; i++) {
    ancestors.add(parts.slice(0, i + 1).join('/'));
  }
  return ancestors;
}

function hasGroupSegment(dir: string): boolean {
  if (dir.length === 0) {
    return false;
  }
  return dir.split('/').some((seg) => seg.startsWith('(') && seg.endsWith(')'));
}

function isScopePrefix(scopePath: string, pathname: string): boolean {
  if (scopePath === '/') {
    return true;
  }
  return pathname === scopePath || pathname.startsWith(`${scopePath}/`);
}

/**
 * Resolves all `_error` boundaries applicable along the matched route's ancestor chain.
 */
export function getApplicableErrors(
  match: RouteMatchResult,
  manifest: RouteManifest,
): readonly SpecialRouteDefinition[] {
  if (match.route) {
    const lastSlash = match.route.file.lastIndexOf('/');
    const routeDir = lastSlash === -1 ? '' : match.route.file.slice(0, lastSlash);
    const ancestorDirs = getAncestorDirsFromDir(routeDir);
    return manifest.errors.filter((e) => ancestorDirs.has(e.dir));
  }

  if (match.notFoundRoute) {
    const ancestorDirs = getAncestorDirsFromDir(match.notFoundRoute.dir);
    return manifest.errors.filter((e) => ancestorDirs.has(e.dir));
  }

  return manifest.errors.filter(
    (e) => !hasGroupSegment(e.dir) && isScopePrefix(e.scopePath, match.pathname),
  );
}

function createBrowserHistoryAdapter(): HistoryAdapter {
  return {
    getLocation(): RouterLocation {
      return {
        pathname: window.location.pathname || '/',
        search: window.location.search,
        hash: window.location.hash,
      };
    },
    push(url: string): void {
      window.history.pushState(null, '', url);
    },
    replace(url: string): void {
      window.history.replaceState(null, '', url);
    },
    subscribe(listener: () => void): () => void {
      window.addEventListener('popstate', listener);
      return () => {
        window.removeEventListener('popstate', listener);
      };
    },
  };
}

function createMemoryHistoryAdapter(initialUrl = '/'): HistoryAdapter {
  let current = parseLocationString(initialUrl);
  const listeners = new Set<() => void>();

  return {
    getLocation(): RouterLocation {
      return current;
    },
    push(url: string): void {
      current = parseLocationString(url);
    },
    replace(url: string): void {
      current = parseLocationString(url);
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function isLoader<T>(entry: T | (() => Promise<T>)): entry is () => Promise<T> {
  return typeof entry === 'function';
}

function collectSynchronouslyCachedModules(
  match: RouteMatchResult,
  manifest: RouteManifest,
  registry: RouteModuleRegistry,
  cache: Map<string, RouteModule | ErrorRouteModule>,
): { readonly resolved: ResolvedRouteModules; readonly hasPending: boolean } {
  const layouts: Record<string, RouteModule['default']> = {};
  const errors: Record<string, ErrorRouteModule['default']> = {};
  let hasPending = false;

  const getCachedOrEager = <T extends RouteModule | ErrorRouteModule>(
    id: string,
    map: Readonly<Record<string, T | (() => Promise<T>)>> | undefined,
  ): T | undefined => {
    const cached = cache.get(id);
    if (cached) {
      return cached as T;
    }
    const entry = map?.[id];
    if (!entry) {
      return undefined;
    }
    if (isLoader(entry)) {
      hasPending = true;
      return undefined;
    }
    cache.set(id, entry);
    return entry;
  };

  for (const layoutId of match.layoutIds) {
    const mod = getCachedOrEager(layoutId, registry.layouts);
    if (mod) {
      layouts[layoutId] = mod.default;
    }
  }

  for (const errorSpec of getApplicableErrors(match, manifest)) {
    const mod = getCachedOrEager(errorSpec.id, registry.errors);
    if (mod) {
      errors[errorSpec.id] = mod.default;
    }
  }

  let leaf: RouteModule['default'] | undefined;
  if (match.route && !match.isNotFound) {
    const mod = getCachedOrEager(match.route.id, registry.routes);
    if (mod) {
      leaf = mod.default;
    }
  }

  let notFound: RouteModule['default'] | undefined;
  if (match.isNotFound && match.notFoundRoute) {
    const mod = getCachedOrEager(match.notFoundRoute.id, registry.notFounds);
    if (mod) {
      notFound = mod.default;
    }
  }

  return {
    resolved: { layouts, leaf, errors, notFound },
    hasPending,
  };
}

async function loadModulesForMatch(
  match: RouteMatchResult,
  manifest: RouteManifest,
  registry: RouteModuleRegistry,
  cache: Map<string, RouteModule | ErrorRouteModule>,
): Promise<ResolvedRouteModules> {
  const loadEntry = async <T extends RouteModule | ErrorRouteModule>(
    id: string,
    map: Readonly<Record<string, T | (() => Promise<T>)>> | undefined,
    kindLabel: string,
  ): Promise<T | undefined> => {
    const cached = cache.get(id);
    if (cached) {
      return cached as T;
    }
    const entry = map?.[id];
    if (!entry) {
      return undefined;
    }
    if (!isLoader(entry)) {
      cache.set(id, entry);
      return entry;
    }
    try {
      const loaded = await entry();
      cache.set(id, loaded);
      return loaded;
    } catch (error: unknown) {
      throw new FrankenKitError(`Failed to load ${kindLabel} module "${id}".`, {
        code: 'FRANKENKIT_MODULE_LOAD_ERROR',
        statusCode: 500,
        cause: error,
      });
    }
  };

  const applicableErrors = getApplicableErrors(match, manifest);

  const [layoutEntries, errorEntries, leafMod, notFoundMod] = await Promise.all([
    Promise.all(
      match.layoutIds.map(async (layoutId) => {
        const mod = await loadEntry<RouteModule>(layoutId, registry.layouts, 'layout');
        return [layoutId, mod?.default] as const;
      }),
    ),
    Promise.all(
      applicableErrors.map(async (errorSpec) => {
        const mod = await loadEntry<ErrorRouteModule>(errorSpec.id, registry.errors, 'error');
        return [errorSpec.id, mod?.default] as const;
      }),
    ),
    match.route && !match.isNotFound
      ? loadEntry<RouteModule>(match.route.id, registry.routes, 'route')
      : Promise.resolve(undefined),
    match.isNotFound && match.notFoundRoute
      ? loadEntry<RouteModule>(match.notFoundRoute.id, registry.notFounds, 'not-found')
      : Promise.resolve(undefined),
  ]);

  const layouts: Record<string, RouteModule['default']> = {};
  for (const [layoutId, comp] of layoutEntries) {
    if (comp) {
      layouts[layoutId] = comp;
    }
  }

  const errors: Record<string, ErrorRouteModule['default']> = {};
  for (const [errorId, comp] of errorEntries) {
    if (comp) {
      errors[errorId] = comp;
    }
  }

  if (match.route && !match.isNotFound && !leafMod) {
    throw new FrankenKitError(`Missing route module for "${match.route.id}".`, {
      code: 'FRANKENKIT_MISSING_ROUTE_MODULE',
      statusCode: 500,
    });
  }

  return {
    layouts,
    leaf: leafMod?.default,
    errors,
    notFound: notFoundMod?.default,
  };
}

async function parseDataEndpointResponse(
  response: Response,
  requestUrl: string,
): Promise<FrankenKitDataResponse> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new FrankenKitError(
      `Expected JSON from "${requestUrl}", received ${String(response.status)}.`,
      { code: 'FRANKENKIT_DATA_FETCH_ERROR', statusCode: response.status || 500 },
    );
  }
  const payload = (await response.json()) as FrankenKitDataResponse;
  if (
    !response.ok &&
    !('__frankenkitError' in payload) &&
    !('__frankenkitRedirect' in payload) &&
    !('__frankenkitNotFound' in payload) &&
    !('loaderData' in payload)
  ) {
    throw new FrankenKitError(`Data request failed with status ${String(response.status)}.`, {
      code: 'FRANKENKIT_DATA_FETCH_ERROR',
      statusCode: response.status,
    });
  }
  return payload;
}

function buildDataEndpointRequestUrl(base: string, targetUrl: string): string {
  const dataEndpoint = base === '/' ? '/__frankenkit/data' : `${base}/__frankenkit/data`;
  const relativeUrl = `${dataEndpoint}?url=${encodeURIComponent(targetUrl)}`;
  return typeof window !== 'undefined' &&
    window.location.origin &&
    window.location.origin !== 'null'
    ? new URL(relativeUrl, window.location.origin).toString()
    : relativeUrl;
}

async function defaultFetchData(
  base: string,
  targetUrl: string,
  signal: AbortSignal,
): Promise<FrankenKitDataResponse> {
  const requestUrl = buildDataEndpointRequestUrl(base, targetUrl);
  const response = await fetch(requestUrl, {
    method: 'GET',
    headers: { accept: 'application/json' },
    credentials: 'same-origin',
    signal,
  });
  return parseDataEndpointResponse(response, requestUrl);
}

async function defaultSubmitData(
  base: string,
  targetUrl: string,
  init: SubmitDataInit,
): Promise<FrankenKitDataResponse> {
  const requestUrl = buildDataEndpointRequestUrl(base, targetUrl);
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...init.headers,
  };
  const response = await fetch(requestUrl, {
    method: init.method,
    headers,
    ...(init.body !== undefined ? { body: init.body } : {}),
    credentials: 'same-origin',
    signal: init.signal,
  });
  return parseDataEndpointResponse(response, requestUrl);
}

function buildSubmissionPayload(
  target: SubmitTarget,
  encType?: string,
): { readonly body: BodyInit; readonly searchParams: URLSearchParams | undefined } {
  if (target instanceof URLSearchParams) {
    return { body: target, searchParams: target };
  }

  let formData: FormData;
  if (target instanceof FormData) {
    formData = target;
  } else if (typeof HTMLFormElement !== 'undefined' && target instanceof HTMLFormElement) {
    formData = new FormData(target);
  } else {
    formData = new FormData();
    const record = target as Readonly<Record<string, string | Blob>>;
    for (const [key, value] of Object.entries(record)) {
      formData.append(key, value);
    }
  }

  let hasFile = false;
  const params = new URLSearchParams();
  for (const [key, value] of formData.entries()) {
    if (typeof value === 'string') {
      params.append(key, value);
    } else {
      hasFile = true;
    }
  }

  if (encType === 'multipart/form-data' || hasFile) {
    return { body: formData, searchParams: hasFile ? undefined : params };
  }
  return { body: params, searchParams: params };
}

function isExternalRedirectTarget(target: string): boolean {
  if (!/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) {
    return false;
  }
  if (typeof window === 'undefined') {
    return true;
  }
  try {
    return new URL(target, window.location.origin).origin !== window.location.origin;
  } catch {
    return true;
  }
}

/**
 * Creates a client-side FrankenKit router instance backed by `RouteManifest` and `RouteModuleRegistry`.
 */
export function createRouter(options: CreateRouterOptions): Router {
  const manifest: RouteManifest = options.manifest;
  const registry: RouteModuleRegistry = options.modules;
  const base = normalizeBase(options.base);
  const defaultInitialUrl = base === '/' ? '/' : `${base}/`;
  const history: HistoryAdapter =
    options.history ??
    (typeof window !== 'undefined'
      ? createBrowserHistoryAdapter()
      : createMemoryHistoryAdapter(options.initialUrl ?? defaultInitialUrl));

  const isDataEnabled =
    options.dataLoading === true ||
    options.fetchData !== undefined ||
    options.submitData !== undefined;
  const fetchDataFn =
    options.fetchData ??
    ((targetUrl: string, signal: AbortSignal) => defaultFetchData(base, targetUrl, signal));
  const submitDataFn =
    options.submitData ??
    ((targetUrl: string, init: SubmitDataInit) => defaultSubmitData(base, targetUrl, init));

  const moduleCache = new Map<string, RouteModule | ErrorRouteModule>();
  const subscribers = new Set<() => void>();
  let unsubscribeHistory: (() => void) | undefined;
  let navigationId = 0;
  let activeAbortController: AbortController | undefined;
  let disposed = false;
  const isDisposed = (): boolean => disposed;

  function matchLocation(location: RouterLocation): RouteMatchResult {
    const strippedPathname = stripBase(location.pathname, base);
    if (strippedPathname === undefined) {
      return {
        pathname: location.pathname,
        route: undefined,
        params: {},
        layoutIds: [],
        errorId: undefined,
        notFoundRoute: undefined,
        isNotFound: true,
      };
    }
    return matchRoutes(manifest, strippedPathname);
  }

  function buildNotFoundMatch(
    match: RouteMatchResult,
    explicitNotFoundId?: string,
  ): RouteMatchResult {
    const notFoundId = explicitNotFoundId ?? match.notFoundRoute?.id ?? match.route?.notFoundId;
    const notFoundRoute = notFoundId
      ? manifest.notFounds.find((nf) => nf.id === notFoundId)
      : undefined;
    return {
      ...match,
      notFoundRoute,
      isNotFound: true,
    };
  }

  function buildInitialSnapshot(location: RouterLocation): RouterSnapshot {
    let match = matchLocation(location);
    if (options.initialNotFound === true && !match.isNotFound) {
      match = buildNotFoundMatch(match, options.initialNotFoundId);
    }
    const { resolved, hasPending } = collectSynchronouslyCachedModules(
      match,
      manifest,
      registry,
      moduleCache,
    );
    let loadError: unknown = options.initialLoadError;
    let initialSearch: unknown = options.initialSearch ?? {};
    if (
      loadError === undefined &&
      !hasPending &&
      match.route &&
      !match.isNotFound &&
      !resolved.leaf
    ) {
      loadError = new FrankenKitError(`Missing route module for "${match.route.id}".`, {
        code: 'FRANKENKIT_MISSING_ROUTE_MODULE',
        statusCode: 500,
      });
    } else if (
      loadError === undefined &&
      !isDataEnabled &&
      options.initialSearch === undefined &&
      !hasPending
    ) {
      try {
        initialSearch = resolveSpaSearch(location, match, moduleCache, undefined);
      } catch (error: unknown) {
        loadError = error;
      }
    }
    return {
      location,
      match,
      resolvedModules: resolved,
      loaderData: options.initialLoaderData ?? {},
      search: initialSearch,
      actionData: options.initialActionData,
      loadError,
      isNavigating: hasPending,
      navigation: hasPending ? { state: 'loading', location } : { state: 'idle' },
    };
  }

  const initialLocation =
    options.initialUrl !== undefined
      ? parseLocationString(options.initialUrl)
      : history.getLocation();
  let snapshot: RouterSnapshot = buildInitialSnapshot(initialLocation);

  function notify(): void {
    if (isDisposed()) {
      return;
    }
    for (const listener of subscribers) {
      listener();
    }
  }

  async function syncToLocation(
    location: RouterLocation,
    syncOptions?: {
      readonly skipDataFetch?: boolean;
      readonly redirectDepth?: number;
      readonly initialMatchOverride?: RouteMatchResult | undefined;
      readonly initialLoadError?: unknown;
    },
  ): Promise<void> {
    if (isDisposed()) {
      return;
    }

    const isSamePathnameOrTrailingSlash =
      location.pathname === snapshot.location.pathname ||
      stripTrailingSlash(location.pathname) === stripTrailingSlash(snapshot.location.pathname);

    if (
      syncOptions?.initialMatchOverride === undefined &&
      syncOptions?.initialLoadError === undefined &&
      !snapshot.isNavigating &&
      snapshot.loadError === undefined &&
      isSamePathnameOrTrailingSlash &&
      location.search === snapshot.location.search
    ) {
      snapshot = {
        ...snapshot,
        location,
      };
      notify();
      return;
    }

    activeAbortController?.abort();
    activeAbortController = undefined;

    const currentNavId = ++navigationId;
    const match = syncOptions?.initialMatchOverride ?? matchLocation(location);
    const { resolved, hasPending } = collectSynchronouslyCachedModules(
      match,
      manifest,
      registry,
      moduleCache,
    );

    const inBase = stripBase(location.pathname, base) !== undefined;
    const shouldFetchData = isDataEnabled && syncOptions?.skipDataFetch !== true && inBase;

    if (!hasPending && !shouldFetchData) {
      let loadError: unknown = syncOptions?.initialLoadError;
      let nextSearch: unknown = options.initialSearch ?? {};
      if (loadError === undefined && match.route && !match.isNotFound && !resolved.leaf) {
        loadError = new FrankenKitError(`Missing route module for "${match.route.id}".`, {
          code: 'FRANKENKIT_MISSING_ROUTE_MODULE',
          statusCode: 500,
        });
      } else if (loadError === undefined && !isDataEnabled) {
        try {
          nextSearch = resolveSpaSearch(location, match, moduleCache, options.initialSearch);
        } catch (error: unknown) {
          loadError = error;
        }
      }
      if (isDisposed() || currentNavId !== navigationId) {
        return;
      }
      snapshot = {
        location,
        match,
        resolvedModules: resolved,
        loaderData: options.initialLoaderData ?? {},
        search: nextSearch,
        actionData: undefined,
        loadError,
        isNavigating: false,
        navigation: { state: 'idle' },
      };
      notify();
      return;
    }

    const controller = shouldFetchData ? new AbortController() : undefined;
    if (controller) {
      activeAbortController = controller;
    }

    snapshot = {
      ...snapshot,
      loadError: syncOptions?.initialLoadError,
      isNavigating: true,
      navigation: { state: 'loading', location },
    };
    notify();

    try {
      const targetUrl = `${location.pathname}${location.search}`;
      const [loaded, dataResult] = await Promise.all([
        hasPending
          ? loadModulesForMatch(match, manifest, registry, moduleCache)
          : Promise.resolve(resolved),
        controller ? fetchDataFn(targetUrl, controller.signal) : Promise.resolve(undefined),
      ]);

      if (isDisposed() || currentNavId !== navigationId) {
        return;
      }

      if (dataResult !== undefined) {
        if ('__frankenkitRedirect' in dataResult) {
          if (isExternalRedirectTarget(dataResult.location)) {
            if (typeof window !== 'undefined') {
              window.location.assign(dataResult.location);
            }
            return;
          }
          const depth = syncOptions?.redirectDepth ?? 0;
          if (depth >= 10) {
            throw new FrankenKitError('Exceeded maximum client redirect depth (10).', {
              code: 'FRANKENKIT_REDIRECT_LOOP',
              statusCode: 500,
            });
          }
          const resolvedRedirect = prependBase(dataResult.location, base);
          const redirectLocation = parseLocationString(resolvedRedirect);
          history.replace(formatLocationUrl(redirectLocation));
          await syncToLocation(redirectLocation, { redirectDepth: depth + 1 });
          return;
        }

        if ('__frankenkitError' in dataResult) {
          snapshot = {
            location,
            match,
            resolvedModules: loaded,
            loaderData: snapshot.loaderData,
            search: snapshot.search,
            actionData: undefined,
            loadError: new FrankenKitError(dataResult.message, {
              code: 'FRANKENKIT_LOADER_ERROR',
              statusCode: dataResult.status ?? 500,
            }),
            isNavigating: false,
            navigation: { state: 'idle' },
          };
          notify();
          return;
        }

        if ('__frankenkitNotFound' in dataResult) {
          const notFoundMatch = buildNotFoundMatch(match);
          const notFoundModules = await loadModulesForMatch(
            notFoundMatch,
            manifest,
            registry,
            moduleCache,
          );
          if (isDisposed() || currentNavId !== navigationId) {
            return;
          }
          snapshot = {
            location,
            match: notFoundMatch,
            resolvedModules: notFoundModules,
            loaderData: {},
            search: {},
            actionData: undefined,
            loadError: undefined,
            isNavigating: false,
            navigation: { state: 'idle' },
          };
          notify();
          return;
        }

        if ('loaderData' in dataResult) {
          snapshot = {
            location,
            match,
            resolvedModules: loaded,
            loaderData: dataResult.loaderData,
            search: dataResult.search ?? {},
            actionData: undefined,
            loadError: undefined,
            isNavigating: false,
            navigation: { state: 'idle' },
          };
          notify();
          return;
        }
      }

      const nextSearch = !isDataEnabled
        ? resolveSpaSearch(location, match, moduleCache, snapshot.search)
        : snapshot.search;

      snapshot = {
        location,
        match,
        resolvedModules: loaded,
        loaderData: snapshot.loaderData,
        search: nextSearch,
        actionData: syncOptions?.skipDataFetch ? snapshot.actionData : undefined,
        loadError: syncOptions?.initialLoadError,
        isNavigating: false,
        navigation: { state: 'idle' },
      };
      notify();
    } catch (error: unknown) {
      if (isDisposed() || currentNavId !== navigationId) {
        return;
      }
      snapshot = {
        location,
        match,
        resolvedModules: resolved,
        loaderData: snapshot.loaderData,
        search: snapshot.search,
        actionData: undefined,
        loadError: error,
        isNavigating: false,
        navigation: { state: 'idle' },
      };
      notify();
    }
  }

  if (snapshot.isNavigating) {
    void syncToLocation(snapshot.location, {
      skipDataFetch: true,
      ...(options.initialNotFound === true ? { initialMatchOverride: snapshot.match } : {}),
      ...(options.initialLoadError !== undefined
        ? { initialLoadError: options.initialLoadError }
        : {}),
    });
  }

  function handlePopState(): void {
    if (disposed) {
      return;
    }
    void syncToLocation(history.getLocation());
  }

  function ensureHistorySubscribed(): void {
    if (!disposed && !unsubscribeHistory && subscribers.size > 0) {
      unsubscribeHistory = history.subscribe(handlePopState);
    }
  }

  function maybeDetachHistory(): void {
    if (unsubscribeHistory && subscribers.size === 0) {
      unsubscribeHistory();
      unsubscribeHistory = undefined;
    }
  }

  return {
    manifest,
    base,
    getSnapshot(): RouterSnapshot {
      return snapshot;
    },
    async navigate(to: string, navOptions?: NavigateOptions): Promise<void> {
      if (disposed) {
        return;
      }
      const resolvedTo = prependBase(to, base);
      const nextLocation: RouterLocation = resolvedTo.startsWith('#')
        ? {
            pathname: snapshot.location.pathname,
            search: snapshot.location.search,
            hash: resolvedTo,
          }
        : resolvedTo.startsWith('?')
          ? {
              pathname: snapshot.location.pathname,
              ...(() => {
                const parsed = parseLocationString(resolvedTo);
                return { search: parsed.search, hash: parsed.hash };
              })(),
            }
          : parseLocationString(resolvedTo);
      const nextUrl = formatLocationUrl(nextLocation);
      const currentUrl = formatLocationUrl(snapshot.location);

      if (nextUrl === currentUrl) {
        if (navOptions?.replace) {
          history.replace(nextUrl);
        }
        return;
      }

      if (navOptions?.replace) {
        history.replace(nextUrl);
      } else {
        history.push(nextUrl);
      }

      await syncToLocation(nextLocation);
    },
    async submit(target: SubmitTarget, submitOptions?: SubmitOptions): Promise<void> {
      if (disposed) {
        return;
      }

      const rawMethod =
        submitOptions?.method ??
        (typeof HTMLFormElement !== 'undefined' && target instanceof HTMLFormElement
          ? (target.getAttribute('method') ?? 'get')
          : 'get');
      const method = rawMethod.toUpperCase();

      const rawAction =
        submitOptions?.action ??
        (typeof HTMLFormElement !== 'undefined' && target instanceof HTMLFormElement
          ? (target.getAttribute('action') ?? formatLocationUrl(snapshot.location))
          : formatLocationUrl(snapshot.location));
      const encType =
        submitOptions?.encType ??
        (typeof HTMLFormElement !== 'undefined' && target instanceof HTMLFormElement
          ? (target.getAttribute('enctype') ?? undefined)
          : undefined);

      const resolvedAction = prependBase(rawAction, base);
      const targetLocation = parseLocationString(resolvedAction);
      const { body, searchParams } = buildSubmissionPayload(target, encType);

      if (method === 'GET') {
        const queryString = searchParams ? searchParams.toString() : '';
        const baseTarget = `${targetLocation.pathname}${queryString.length > 0 ? `?${queryString}` : ''}${targetLocation.hash}`;
        await this.navigate(
          baseTarget,
          submitOptions?.replace !== undefined ? { replace: submitOptions.replace } : undefined,
        );
        return;
      }

      if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH' && method !== 'DELETE') {
        throw new FrankenKitError(`Unsupported submit method "${method}".`, {
          code: 'FRANKENKIT_UNSUPPORTED_SUBMIT_METHOD',
          statusCode: 405,
        });
      }

      activeAbortController?.abort();
      const controller = new AbortController();
      activeAbortController = controller;
      const currentNavId = ++navigationId;

      const targetUrl = `${targetLocation.pathname}${targetLocation.search}`;
      const match = matchLocation(targetLocation);

      snapshot = {
        ...snapshot,
        loadError: undefined,
        isNavigating: true,
        navigation: {
          state: 'submitting',
          location: targetLocation,
          formMethod: method,
          formAction: targetUrl,
        },
      };
      notify();

      try {
        const [loaded, dataResult] = await Promise.all([
          loadModulesForMatch(match, manifest, registry, moduleCache),
          submitDataFn(targetUrl, {
            method,
            body,
            signal: controller.signal,
          }),
        ]);

        if (isDisposed() || currentNavId !== navigationId) {
          return;
        }

        if ('__frankenkitRedirect' in dataResult) {
          if (isExternalRedirectTarget(dataResult.location)) {
            if (typeof window !== 'undefined') {
              window.location.assign(dataResult.location);
            }
            return;
          }
          const resolvedRedirect = prependBase(dataResult.location, base);
          const redirectLocation = parseLocationString(resolvedRedirect);
          const redirectUrl = formatLocationUrl(redirectLocation);
          if (submitOptions?.replace) {
            history.replace(redirectUrl);
          } else {
            history.push(redirectUrl);
          }
          await syncToLocation(redirectLocation, { redirectDepth: 1 });
          return;
        }

        if ('__frankenkitNotFound' in dataResult) {
          const notFoundMatch = buildNotFoundMatch(match);
          const notFoundModules = await loadModulesForMatch(
            notFoundMatch,
            manifest,
            registry,
            moduleCache,
          );
          if (isDisposed() || currentNavId !== navigationId) {
            return;
          }
          snapshot = {
            location: targetLocation,
            match: notFoundMatch,
            resolvedModules: notFoundModules,
            loaderData: {},
            search: {},
            actionData: undefined,
            loadError: undefined,
            isNavigating: false,
            navigation: { state: 'idle' },
          };
          notify();
          return;
        }

        if ('__frankenkitError' in dataResult) {
          snapshot = {
            location: targetLocation,
            match,
            resolvedModules: loaded,
            loaderData: snapshot.loaderData,
            search: snapshot.search,
            actionData: undefined,
            loadError: new FrankenKitError(dataResult.message, {
              code: 'FRANKENKIT_ACTION_ERROR',
              statusCode: dataResult.status ?? 500,
            }),
            isNavigating: false,
            navigation: { state: 'idle' },
          };
          notify();
          return;
        }

        if ('loaderData' in dataResult) {
          snapshot = {
            location: targetLocation,
            match,
            resolvedModules: loaded,
            loaderData: dataResult.loaderData,
            search: dataResult.search ?? snapshot.search,
            actionData: dataResult.actionData,
            loadError: undefined,
            isNavigating: false,
            navigation: { state: 'idle' },
          };
          notify();
          return;
        }
      } catch (error: unknown) {
        if (isDisposed() || currentNavId !== navigationId) {
          return;
        }
        snapshot = {
          ...snapshot,
          actionData: undefined,
          loadError: error,
          isNavigating: false,
          navigation: { state: 'idle' },
        };
        notify();
      }
    },
    subscribe(listener: () => void): () => void {
      if (disposed) {
        return () => {};
      }
      subscribers.add(listener);
      ensureHistorySubscribed();
      return () => {
        subscribers.delete(listener);
        maybeDetachHistory();
      };
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      navigationId++;
      activeAbortController?.abort();
      activeAbortController = undefined;
      subscribers.clear();
      maybeDetachHistory();
    },
  };
}

export type { ErrorModuleLoader, RouteModuleLoader };
