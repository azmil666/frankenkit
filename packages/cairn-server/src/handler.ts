import { CairnError } from '@cairn/core';
import {
  matchRoutes,
  normalizeBase,
  stripBase,
  type ErrorModuleLoader,
  type ErrorRouteModule,
  type ResolvedRouteModules,
  type RouteManifest,
  type RouteMatchResult,
  type RouteModule,
  type RouteModuleLoader,
  type RouteModuleRegistry,
} from '@cairn/router';
import { runWithRequestContext, type RequestContext } from './context.js';

/**
 * Client asset entry metadata emitted during an SSR production build.
 */
export interface ClientRouteAssetEntry {
  readonly js: readonly string[];
  readonly css: readonly string[];
  readonly preloads: readonly string[];
}

/**
 * Manifest mapping client entry and route IDs to resolved browser asset URLs.
 */
export interface ClientAssetManifest {
  readonly entryScript: string;
  readonly entryStyles: readonly string[];
  readonly routes: Readonly<Record<string, ClientRouteAssetEntry>>;
}

/**
 * Input passed to the `ServerRenderer` seam (implemented by `@cairn/react` in Phase 5.2).
 */
export interface ServerRenderInput {
  readonly request: Request;
  readonly url: URL;
  readonly pathname: string;
  readonly match: RouteMatchResult;
  readonly modules: ResolvedRouteModules;
  readonly status: number;
  readonly clientManifest: ClientAssetManifest;
  readonly base: string;
  readonly error?: unknown;
}

/**
 * Explicit renderer seam invoked by `createCairnHandler()` to turn a matched route into a `Response`.
 */
export type ServerRenderer = (input: ServerRenderInput) => Promise<Response> | Response;

/**
 * Server build artifact consumed by `createCairnHandler()`.
 */
export interface CairnServerBuild {
  readonly manifest: RouteManifest;
  readonly modules: RouteModuleRegistry;
  readonly clientManifest: ClientAssetManifest;
  readonly base: string;
  readonly render?: ServerRenderer | undefined;
}

function isLoader<T>(entry: T | (() => Promise<T>)): entry is () => Promise<T> {
  return typeof entry === 'function';
}

async function resolveModuleEntry<T extends RouteModule | ErrorRouteModule>(
  id: string,
  map: Readonly<Record<string, T | (() => Promise<T>)>> | undefined,
  kindLabel: string,
): Promise<T | undefined> {
  const entry = map?.[id];
  if (!entry) {
    return undefined;
  }
  if (!isLoader(entry)) {
    return entry;
  }
  try {
    return await entry();
  } catch (error: unknown) {
    throw new CairnError(`Failed to load server ${kindLabel} module "${id}".`, {
      code: 'CAIRN_MODULE_LOAD_ERROR',
      statusCode: 500,
      cause: error,
    });
  }
}

async function resolveModulesForServerMatch(
  match: RouteMatchResult,
  manifest: RouteManifest,
  registry: RouteModuleRegistry,
): Promise<ResolvedRouteModules> {
  const [layoutEntries, errorEntries, leafMod, notFoundMod] = await Promise.all([
    Promise.all(
      match.layoutIds.map(async (layoutId) => {
        const mod = await resolveModuleEntry<RouteModule>(layoutId, registry.layouts, 'layout');
        return [layoutId, mod?.default] as const;
      }),
    ),
    Promise.all(
      manifest.errors.map(async (errorSpec) => {
        const mod = await resolveModuleEntry<ErrorRouteModule>(
          errorSpec.id,
          registry.errors,
          'error',
        );
        return [errorSpec.id, mod?.default] as const;
      }),
    ),
    match.route
      ? resolveModuleEntry<RouteModule>(match.route.id, registry.routes, 'route')
      : Promise.resolve(undefined),
    match.isNotFound && match.notFoundRoute
      ? resolveModuleEntry<RouteModule>(match.notFoundRoute.id, registry.notFounds, 'not-found')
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
    throw new CairnError(`Missing server route module for "${match.route.id}".`, {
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
 * Creates a Web Fetch `(request, platformContext?) => Promise<Response>` handler for Cairn SSR.
 */
export function createCairnHandler(
  build: CairnServerBuild,
): (request: Request, platformContext?: unknown) => Promise<Response> {
  const base = normalizeBase(build.base);

  return async (request: Request, platformContext?: unknown): Promise<Response> => {
    const url = new URL(request.url);
    const strippedPathname = stripBase(url.pathname, base);

    if (strippedPathname === undefined) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }

    const match = matchRoutes(build.manifest, strippedPathname);
    const context: RequestContext = {
      request,
      url,
      headers: request.headers,
      params: match.params,
      locals: {},
      ...(platformContext !== undefined ? { platformContext } : {}),
    };

    return runWithRequestContext(context, async () => {
      if (!build.render) {
        return new Response('No SSR renderer configured on CairnServerBuild.', {
          status: 500,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }

      let resolvedModules: ResolvedRouteModules = {
        layouts: {},
        leaf: undefined,
        errors: {},
        notFound: undefined,
      };

      try {
        resolvedModules = await resolveModulesForServerMatch(match, build.manifest, build.modules);
        const status = match.isNotFound ? 404 : 200;
        return await build.render({
          request,
          url,
          pathname: strippedPathname,
          match,
          modules: resolvedModules,
          status,
          clientManifest: build.clientManifest,
          base,
        });
      } catch (error: unknown) {
        if (error instanceof Response) {
          return error;
        }
        if (error instanceof Error && error.cause instanceof Response) {
          return error.cause;
        }
        if (request.signal.aborted) {
          return new Response(null, { status: 499 });
        }
        try {
          return await build.render({
            request,
            url,
            pathname: strippedPathname,
            match,
            modules: resolvedModules,
            status: 500,
            clientManifest: build.clientManifest,
            base,
            error,
          });
        } catch (fallbackError: unknown) {
          if (fallbackError instanceof Response) {
            return fallbackError;
          }
          const message = error instanceof Error ? error.message : 'Internal Server Error';
          return new Response(message, {
            status: 500,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          });
        }
      }
    });
  };
}

export type { ErrorModuleLoader, RouteModuleLoader };
