import { CairnError } from '@cairn/core';
import { normalizeBase, prependBase, stripBase } from './href.js';
import { matchRoutes } from './matcher.js';
import type {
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
  if (match.route) {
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
      throw new CairnError(`Failed to load ${kindLabel} module "${id}".`, {
        code: 'CAIRN_MODULE_LOAD_ERROR',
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
    match.route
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

  if (match.route && !leafMod) {
    throw new CairnError(`Missing route module for "${match.route.id}".`, {
      code: 'CAIRN_MISSING_ROUTE_MODULE',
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

/**
 * Creates a client-side Cairn router instance backed by `RouteManifest` and `RouteModuleRegistry`.
 */
export function createRouter(options: CreateRouterOptions): Router {
  const manifest: RouteManifest = options.manifest;
  const registry: RouteModuleRegistry = options.modules;
  const base = normalizeBase(options.base);
  const defaultInitialUrl = base === '/' ? '/' : `${base}/`;
  const history: HistoryAdapter =
    options.history ??
    (typeof window !== 'undefined' && options.initialUrl === undefined
      ? createBrowserHistoryAdapter()
      : createMemoryHistoryAdapter(options.initialUrl ?? defaultInitialUrl));

  const moduleCache = new Map<string, RouteModule | ErrorRouteModule>();
  const subscribers = new Set<() => void>();
  let unsubscribeHistory: (() => void) | undefined;
  let navigationId = 0;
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

  function buildInitialSnapshot(location: RouterLocation): RouterSnapshot {
    const match = matchLocation(location);
    const { resolved, hasPending } = collectSynchronouslyCachedModules(
      match,
      manifest,
      registry,
      moduleCache,
    );
    let loadError: unknown;
    if (!hasPending && match.route && !resolved.leaf) {
      loadError = new CairnError(`Missing route module for "${match.route.id}".`, {
        code: 'CAIRN_MISSING_ROUTE_MODULE',
        statusCode: 500,
      });
    }
    return {
      location,
      match,
      resolvedModules: resolved,
      loadError,
      isNavigating: hasPending,
    };
  }

  let snapshot: RouterSnapshot = buildInitialSnapshot(history.getLocation());

  function notify(): void {
    if (isDisposed()) {
      return;
    }
    for (const listener of subscribers) {
      listener();
    }
  }

  async function syncToLocation(location: RouterLocation): Promise<void> {
    if (isDisposed()) {
      return;
    }
    const currentNavId = ++navigationId;
    const match = matchLocation(location);
    const { resolved, hasPending } = collectSynchronouslyCachedModules(
      match,
      manifest,
      registry,
      moduleCache,
    );

    if (!hasPending) {
      let loadError: unknown;
      if (match.route && !resolved.leaf) {
        loadError = new CairnError(`Missing route module for "${match.route.id}".`, {
          code: 'CAIRN_MISSING_ROUTE_MODULE',
          statusCode: 500,
        });
      }
      if (isDisposed() || currentNavId !== navigationId) {
        return;
      }
      snapshot = {
        location,
        match,
        resolvedModules: resolved,
        loadError,
        isNavigating: false,
      };
      notify();
      return;
    }

    snapshot = {
      location,
      match,
      resolvedModules: resolved,
      loadError: undefined,
      isNavigating: true,
    };
    notify();

    try {
      const loaded = await loadModulesForMatch(match, manifest, registry, moduleCache);
      if (isDisposed() || currentNavId !== navigationId) {
        return;
      }
      snapshot = {
        location,
        match,
        resolvedModules: loaded,
        loadError: undefined,
        isNavigating: false,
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
        loadError: error,
        isNavigating: false,
      };
      notify();
    }
  }

  if (snapshot.isNavigating) {
    void syncToLocation(snapshot.location);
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
      const nextLocation = parseLocationString(resolvedTo);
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
      subscribers.clear();
      maybeDetachHistory();
    },
  };
}

export type { ErrorModuleLoader, RouteModuleLoader };
