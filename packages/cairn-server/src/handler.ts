import {
  assertJsonSerializable,
  CairnError,
  resolveSecurityConfig,
  type CairnSecurityConfig,
} from '@cairn/core';
import {
  matchRoutes,
  normalizeBase,
  stripBase,
  type ActionArgs,
  type ErrorModuleLoader,
  type ErrorRouteModule,
  type LoaderArgs,
  type RawSearchParams,
  type ResolvedRouteModules,
  type RouteManifest,
  type RouteMatchResult,
  type RouteModule,
  type RouteModuleLoader,
  type RouteModuleRegistry,
} from '@cairn/router';
import {
  createLimitedBodyStream,
  createPayloadTooLargeResponse,
  isBodyBounded,
  isPayloadTooLargeError,
  markBodyBounded,
  parseContentLengthHeader,
  wasBodyLimitExceeded,
} from './body-limit.js';
import { runWithRequestContext, type RequestContext } from './context.js';
import { validateCsrfRequest } from './csrf.js';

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

export type CairnServerMode = 'development' | 'production';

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
  readonly isProduction?: boolean | undefined;
  readonly loaderData?: Readonly<Record<string, unknown>> | undefined;
  readonly search?: unknown;
  readonly actionData?: unknown;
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
  readonly mode?: CairnServerMode | undefined;
  readonly render?: ServerRenderer | undefined;
  readonly security?: CairnSecurityConfig | undefined;
}

/**
 * Runtime options for `createCairnHandler()`.
 */
export interface CreateCairnHandlerOptions {
  readonly security?: CairnSecurityConfig | undefined;
  readonly mode?: CairnServerMode | undefined;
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

interface ServerResolvedMatch {
  readonly resolvedModules: ResolvedRouteModules;
  readonly layoutModules: ReadonlyArray<{
    readonly id: string;
    readonly mod: RouteModule | undefined;
  }>;
  readonly leafModule: RouteModule | undefined;
}

async function resolveModulesForServerMatch(
  match: RouteMatchResult,
  manifest: RouteManifest,
  registry: RouteModuleRegistry,
): Promise<ServerResolvedMatch> {
  const [layoutEntries, errorEntries, leafMod, notFoundMod] = await Promise.all([
    Promise.all(
      match.layoutIds.map(async (layoutId) => {
        const mod = await resolveModuleEntry<RouteModule>(layoutId, registry.layouts, 'layout');
        return { id: layoutId, mod } as const;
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
  for (const entry of layoutEntries) {
    if (entry.mod?.default) {
      layouts[entry.id] = entry.mod.default;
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
    resolvedModules: {
      layouts,
      leaf: leafMod?.default,
      errors,
      notFound: notFoundMod?.default,
    },
    layoutModules: layoutEntries,
    leafModule: leafMod,
  };
}

function parseRawSearchParams(url: URL): RawSearchParams {
  const raw: Record<string, string | readonly string[]> = {};
  for (const key of new Set(url.searchParams.keys())) {
    const values = url.searchParams.getAll(key);
    raw[key] = values.length === 1 ? (values[0] ?? '') : values;
  }
  return raw;
}

type ExecuteLoadersResult =
  | { readonly response: Response }
  | { readonly loaderData: Readonly<Record<string, unknown>>; readonly search: unknown };

async function executeLoadersForMatch(
  request: Request,
  url: URL,
  match: RouteMatchResult,
  serverMatch: ServerResolvedMatch,
  context: RequestContext,
): Promise<ExecuteLoadersResult> {
  const rawSearch = parseRawSearchParams(url);
  const validatedSearch: unknown =
    typeof serverMatch.leafModule?.validateSearch === 'function'
      ? serverMatch.leafModule.validateSearch(rawSearch)
      : rawSearch;

  const loaderEntries: Array<{
    readonly id: string;
    readonly loader: NonNullable<RouteModule['loader']>;
  }> = [];

  for (const layout of serverMatch.layoutModules) {
    if (typeof layout.mod?.loader === 'function') {
      loaderEntries.push({ id: layout.id, loader: layout.mod.loader });
    }
  }

  if (match.route && typeof serverMatch.leafModule?.loader === 'function') {
    loaderEntries.push({ id: match.route.id, loader: serverMatch.leafModule.loader });
  }

  if (loaderEntries.length === 0) {
    return { loaderData: {}, search: validatedSearch };
  }

  const loaderArgs: LoaderArgs<Readonly<Record<string, string>>, unknown> = {
    request,
    params: match.params,
    url,
    search: validatedSearch,
    context,
  };

  const settled = await Promise.allSettled(
    loaderEntries.map(async (entry) => {
      const invoke = entry.loader as (
        args: LoaderArgs<Readonly<Record<string, string>>, unknown>,
      ) => unknown;
      return {
        id: entry.id,
        value: await invoke(loaderArgs),
      };
    }),
  );

  const loaderData: Record<string, unknown> = {};
  for (const outcome of settled) {
    if (outcome.status === 'rejected') {
      const responseErr = unwrapResponseError(outcome.reason);
      if (responseErr) {
        return { response: responseErr };
      }
      throw outcome.reason;
    }
    const { id, value } = outcome.value;
    if (value instanceof Response) {
      if (value.status >= 300 && value.status < 400) {
        return { response: value };
      }
      if (value.status === 404 || !value.ok) {
        return { response: value };
      }
      const contentType = value.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        loaderData[id] = await value.json();
        continue;
      }
      return { response: value };
    }
    loaderData[id] = value;
  }

  return { loaderData, search: validatedSearch };
}

const READ_METHODS = new Set(['GET', 'HEAD']);
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

type ExecuteActionResult =
  | {
      readonly kind: 'ok';
      readonly actionData: unknown;
      readonly status: number;
      readonly headers?: Headers | undefined;
    }
  | { readonly kind: 'response'; readonly response: Response }
  | { readonly kind: 'not-found' };

function copyForwardedHeaders(source: Headers | undefined, target: Headers): void {
  if (!source) {
    return;
  }
  const setCookies = typeof source.getSetCookie === 'function' ? source.getSetCookie() : [];
  for (const cookie of setCookies) {
    target.append('set-cookie', cookie);
  }
  source.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      lower === 'set-cookie' ||
      lower === 'content-type' ||
      lower === 'content-length' ||
      lower === 'transfer-encoding' ||
      lower === 'connection'
    ) {
      return;
    }
    target.set(key, value);
  });
}

function withForwardedHeaders(response: Response, sourceHeaders?: Headers): Response {
  if (!sourceHeaders) {
    return response;
  }
  const merged = new Headers(response.headers);
  copyForwardedHeaders(sourceHeaders, merged);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  });
}

async function interpretActionResponse(response: Response): Promise<ExecuteActionResult> {
  if (response.status >= 300 && response.status < 400) {
    return { kind: 'response', response };
  }
  if (response.status === 404) {
    return { kind: 'not-found' };
  }
  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  if ((response.status === 400 || response.status === 422 || response.ok) && isJson) {
    const parsed: unknown = await response.json();
    return {
      kind: 'ok',
      actionData: parsed,
      status: response.status,
      headers: response.headers,
    };
  }
  if (response.body !== null) {
    return { kind: 'response', response };
  }
  throw new CairnError(response.statusText || `HTTP ${String(response.status)}`, {
    code: 'CAIRN_ACTION_ERROR',
    statusCode: response.status,
  });
}

async function executeActionForMatch(
  request: Request,
  url: URL,
  match: RouteMatchResult,
  serverMatch: ServerResolvedMatch,
  context: RequestContext,
): Promise<ExecuteActionResult> {
  const actionFn = serverMatch.leafModule?.action;
  if (typeof actionFn !== 'function') {
    throw new CairnError('Method Not Allowed', {
      code: 'CAIRN_METHOD_NOT_ALLOWED',
      statusCode: 405,
    });
  }

  const rawSearch = parseRawSearchParams(url);
  const validatedSearch: unknown =
    typeof serverMatch.leafModule?.validateSearch === 'function'
      ? serverMatch.leafModule.validateSearch(rawSearch)
      : rawSearch;

  const actionArgs: ActionArgs<Readonly<Record<string, string>>, unknown> = {
    request,
    params: match.params,
    url,
    search: validatedSearch,
    context,
  };

  let rawResult: unknown;
  try {
    const invoke = actionFn as (
      args: ActionArgs<Readonly<Record<string, string>>, unknown>,
    ) => unknown;
    rawResult = await invoke(actionArgs);
  } catch (error: unknown) {
    const responseErr = unwrapResponseError(error);
    if (responseErr) {
      return interpretActionResponse(responseErr);
    }
    throw error;
  }

  if (rawResult instanceof Response) {
    return interpretActionResponse(rawResult);
  }

  return { kind: 'ok', actionData: rawResult, status: 200 };
}

function unwrapResponseError(error: unknown): Response | undefined {
  if (error instanceof Response) {
    return error;
  }
  if (error instanceof Error && error.cause instanceof Response) {
    return error.cause;
  }
  return undefined;
}

function sanitizeNativeServerResponse(response: Response, isProduction: boolean): Response {
  if (!isProduction || response.status < 500 || response.status >= 600) {
    return response;
  }
  return new Response('Internal Server Error', {
    status: response.status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

function toDataEndpointResponseResult(responseError: Response, isProduction: boolean): Response {
  if (responseError.status >= 300 && responseError.status < 400) {
    const res = Response.json(
      {
        __cairnRedirect: true,
        location: responseError.headers.get('location') ?? '/',
        status: responseError.status,
      },
      { status: 200 },
    );
    return withForwardedHeaders(res, responseError.headers);
  }
  if (responseError.status === 404) {
    return Response.json({ __cairnNotFound: true, status: 404 }, { status: 404 });
  }
  const message =
    isProduction && responseError.status >= 500
      ? 'Internal Server Error'
      : responseError.statusText || `HTTP ${String(responseError.status)}`;
  const errRes = Response.json(
    {
      __cairnError: true,
      message,
      status: responseError.status,
    },
    { status: responseError.status },
  );
  if (isProduction && responseError.status >= 500) {
    return errRes;
  }
  return withForwardedHeaders(errRes, responseError.headers);
}

async function handleDataEndpointRequest(
  request: Request,
  url: URL,
  base: string,
  build: CairnServerBuild,
  platformContext: unknown,
  isProduction: boolean,
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (!READ_METHODS.has(method) && !MUTATION_METHODS.has(method)) {
    return Response.json(
      { __cairnError: true, message: 'Method Not Allowed', status: 405 },
      { status: 405, headers: { allow: 'GET, HEAD, POST, PUT, PATCH, DELETE' } },
    );
  }

  const targetParam = url.searchParams.get('url');
  if (!targetParam) {
    return Response.json(
      { __cairnError: true, message: 'Missing "url" query parameter.', status: 400 },
      { status: 400 },
    );
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(targetParam, url.origin);
  } catch {
    return Response.json(
      { __cairnError: true, message: 'Invalid "url" query parameter.', status: 400 },
      { status: 400 },
    );
  }

  if (targetUrl.origin !== url.origin) {
    return Response.json(
      { __cairnError: true, message: 'Cross-origin data requests are not allowed.', status: 400 },
      { status: 400 },
    );
  }

  const targetStripped = stripBase(targetUrl.pathname, base);
  if (targetStripped === undefined) {
    return Response.json({ __cairnNotFound: true, status: 404 }, { status: 404 });
  }

  const match = matchRoutes(build.manifest, targetStripped);
  const targetInit: RequestInit & { duplex?: 'half' } = {
    method,
    headers: request.headers,
    signal: request.signal,
  };
  if (MUTATION_METHODS.has(method) && request.body !== null) {
    targetInit.body = request.body;
    targetInit.duplex = 'half';
  }
  const targetRequest = new Request(targetUrl.toString(), targetInit);
  const context: RequestContext = {
    request: targetRequest,
    url: targetUrl,
    headers: request.headers,
    params: match.params,
    locals: {},
    ...(platformContext !== undefined ? { platformContext } : {}),
  };

  return runWithRequestContext(context, async () => {
    try {
      const serverMatch = await resolveModulesForServerMatch(match, build.manifest, build.modules);

      let actionData: unknown;
      let actionStatus = 200;
      let actionHeaders: Headers | undefined;

      if (MUTATION_METHODS.has(method)) {
        if (match.isNotFound) {
          return Response.json({ __cairnNotFound: true, status: 404 }, { status: 404 });
        }
        if (typeof serverMatch.leafModule?.action !== 'function') {
          return Response.json(
            { __cairnError: true, message: 'Method Not Allowed', status: 405 },
            { status: 405, headers: { allow: 'GET, HEAD' } },
          );
        }
        const actionResult = await executeActionForMatch(
          targetRequest,
          targetUrl,
          match,
          serverMatch,
          context,
        );
        if (wasBodyLimitExceeded(request)) {
          return createPayloadTooLargeResponse(true);
        }
        if (actionResult.kind === 'response') {
          return toDataEndpointResponseResult(actionResult.response, isProduction);
        }
        if (actionResult.kind === 'not-found') {
          return Response.json({ __cairnNotFound: true, status: 404 }, { status: 404 });
        }
        actionData = actionResult.actionData;
        actionStatus = actionResult.status;
        actionHeaders = actionResult.headers;
      }

      const loaderResult = await executeLoadersForMatch(
        targetRequest,
        targetUrl,
        match,
        serverMatch,
        context,
      );
      if ('response' in loaderResult) {
        return toDataEndpointResponseResult(loaderResult.response, isProduction);
      }

      const seen = new Set<object>();
      assertJsonSerializable(loaderResult.loaderData, 'loaderData', seen);
      if (loaderResult.search !== undefined) {
        assertJsonSerializable(loaderResult.search, 'search', seen);
      }
      if (actionData !== undefined) {
        assertJsonSerializable(actionData, 'actionData', seen);
      }

      const jsonRes = Response.json(
        {
          loaderData: loaderResult.loaderData,
          search: loaderResult.search,
          ...(actionData !== undefined ? { actionData } : {}),
          ...(match.isNotFound ? { notFound: true } : {}),
        },
        { status: match.isNotFound ? 404 : actionStatus },
      );
      return withForwardedHeaders(jsonRes, actionHeaders);
    } catch (error: unknown) {
      if (wasBodyLimitExceeded(request) || isPayloadTooLargeError(error)) {
        return createPayloadTooLargeResponse(true);
      }

      const responseError = unwrapResponseError(error);
      if (responseError) {
        return toDataEndpointResponseResult(responseError, isProduction);
      }

      if (request.signal.aborted) {
        return new Response(null, { status: 499 });
      }

      const status = error instanceof CairnError ? error.statusCode : 500;
      const message =
        isProduction && status >= 500
          ? 'Internal Server Error'
          : error instanceof Error
            ? error.message
            : 'Internal Server Error';
      return Response.json({ __cairnError: true, message, status }, { status });
    }
  });
}

/**
 * Creates a Web Fetch `(request, platformContext?) => Promise<Response>` handler for Cairn SSR.
 */
export function createCairnHandler(
  build: CairnServerBuild,
  options?: CreateCairnHandlerOptions,
): (request: Request, platformContext?: unknown) => Promise<Response> {
  const base = normalizeBase(build.base);
  const dataEndpointPath = base === '/' ? '/__cairn/data' : `${base}/__cairn/data`;
  const effectiveSecurity = resolveSecurityConfig(build.security, options?.security);
  const effectiveMode: CairnServerMode = options?.mode ?? build.mode ?? 'production';
  const isProduction = effectiveMode === 'production';

  return async (request: Request, platformContext?: unknown): Promise<Response> => {
    const url = new URL(request.url);
    const isDataEndpoint = url.pathname === dataEndpointPath;

    const effectiveOrigin = effectiveSecurity.origin ?? url.origin;
    const csrfResult = validateCsrfRequest(request, effectiveOrigin, effectiveSecurity.csrf);
    if (!csrfResult.allowed) {
      const message = csrfResult.reason ?? 'Forbidden';
      if (isDataEndpoint) {
        return Response.json({ __cairnError: true, message, status: 403 }, { status: 403 });
      }
      return new Response(message, {
        status: 403,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }

    let effectiveRequest = request;
    if (MUTATION_METHODS.has(request.method.toUpperCase())) {
      const contentLength = parseContentLengthHeader(request.headers);
      if (contentLength.kind === 'invalid') {
        if (isDataEndpoint) {
          return Response.json(
            { __cairnError: true, message: contentLength.message, status: 400 },
            { status: 400 },
          );
        }
        return new Response(contentLength.message, {
          status: 400,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }
      if (contentLength.kind === 'valid' && contentLength.length > effectiveSecurity.maxBodyBytes) {
        return createPayloadTooLargeResponse(isDataEndpoint);
      }

      if (request.body !== null && !isBodyBounded(request)) {
        let limitExceeded = false;
        const boundedStream = createLimitedBodyStream(
          request.body,
          effectiveSecurity.maxBodyBytes,
          () => {
            limitExceeded = true;
          },
        );
        const boundedInit: RequestInit & { duplex: 'half' } = {
          method: request.method,
          headers: request.headers,
          signal: request.signal,
          body: boundedStream,
          duplex: 'half',
        };
        effectiveRequest = new Request(request.url, boundedInit);
        markBodyBounded(effectiveRequest, () => limitExceeded);
      }
    }

    if (isDataEndpoint) {
      return handleDataEndpointRequest(
        effectiveRequest,
        url,
        base,
        build,
        platformContext,
        isProduction,
      );
    }

    const strippedPathname = stripBase(url.pathname, base);

    if (strippedPathname === undefined) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }

    const match = matchRoutes(build.manifest, strippedPathname);
    const context: RequestContext = {
      request: effectiveRequest,
      url,
      headers: effectiveRequest.headers,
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

      const renderNotFoundFromLoader = async (): Promise<Response> => {
        if (!build.render) {
          return new Response('Not Found', { status: 404 });
        }
        const notFoundId = match.notFoundRoute?.id ?? match.route?.notFoundId;
        const notFoundRoute = notFoundId
          ? build.manifest.notFounds.find((nf) => nf.id === notFoundId)
          : undefined;
        const notFoundMod = notFoundRoute
          ? await resolveModuleEntry<RouteModule>(
              notFoundRoute.id,
              build.modules.notFounds,
              'not-found',
            ).catch(() => undefined)
          : undefined;
        const notFoundMatch: RouteMatchResult = {
          ...match,
          notFoundRoute,
          isNotFound: true,
        };
        return build.render({
          request,
          url,
          pathname: strippedPathname,
          match: notFoundMatch,
          modules: {
            ...resolvedModules,
            notFound: notFoundMod?.default ?? resolvedModules.notFound,
          },
          status: 404,
          clientManifest: build.clientManifest,
          base,
          isProduction,
        });
      };

      try {
        const serverMatch = await resolveModulesForServerMatch(
          match,
          build.manifest,
          build.modules,
        );
        resolvedModules = serverMatch.resolvedModules;

        const method = request.method.toUpperCase();
        if (match.isNotFound) {
          if (!READ_METHODS.has(method)) {
            return await renderNotFoundFromLoader();
          }
          const loaderResult = await executeLoadersForMatch(
            request,
            url,
            match,
            serverMatch,
            context,
          );
          if ('response' in loaderResult) {
            if (loaderResult.response.status === 404 && loaderResult.response.body === null) {
              return await renderNotFoundFromLoader();
            }
            return sanitizeNativeServerResponse(loaderResult.response, isProduction);
          }
          return await build.render({
            request,
            url,
            pathname: strippedPathname,
            match,
            modules: resolvedModules,
            status: 404,
            clientManifest: build.clientManifest,
            base,
            isProduction,
            loaderData: loaderResult.loaderData,
            search: loaderResult.search,
          });
        }

        const hasAction = typeof serverMatch.leafModule?.action === 'function';
        const allowHeader = hasAction ? 'GET, HEAD, POST, PUT, PATCH, DELETE' : 'GET, HEAD';

        if (!READ_METHODS.has(method) && !MUTATION_METHODS.has(method)) {
          return new Response('Method Not Allowed', {
            status: 405,
            headers: {
              allow: allowHeader,
              'content-type': 'text/plain; charset=utf-8',
            },
          });
        }

        let actionData: unknown;
        let renderStatus = 200;
        let actionHeaders: Headers | undefined;

        if (MUTATION_METHODS.has(method)) {
          if (!hasAction) {
            return new Response('Method Not Allowed', {
              status: 405,
              headers: {
                allow: 'GET, HEAD',
                'content-type': 'text/plain; charset=utf-8',
              },
            });
          }
          const actionResult = await executeActionForMatch(
            effectiveRequest,
            url,
            match,
            serverMatch,
            context,
          );
          if (wasBodyLimitExceeded(effectiveRequest)) {
            return createPayloadTooLargeResponse(false);
          }
          if (actionResult.kind === 'response') {
            return sanitizeNativeServerResponse(actionResult.response, isProduction);
          }
          if (actionResult.kind === 'not-found') {
            return await renderNotFoundFromLoader();
          }
          actionData = actionResult.actionData;
          renderStatus = actionResult.status;
          actionHeaders = actionResult.headers;
        }

        const loaderResult = await executeLoadersForMatch(
          request,
          url,
          match,
          serverMatch,
          context,
        );
        if ('response' in loaderResult) {
          if (loaderResult.response.status === 404 && loaderResult.response.body === null) {
            return await renderNotFoundFromLoader();
          }
          return withForwardedHeaders(
            sanitizeNativeServerResponse(loaderResult.response, isProduction),
            actionHeaders,
          );
        }
        const rendered = await build.render({
          request: effectiveRequest,
          url,
          pathname: strippedPathname,
          match,
          modules: resolvedModules,
          status: renderStatus,
          clientManifest: build.clientManifest,
          base,
          isProduction,
          loaderData: loaderResult.loaderData,
          search: loaderResult.search,
          ...(actionData !== undefined ? { actionData } : {}),
        });
        return withForwardedHeaders(rendered, actionHeaders);
      } catch (error: unknown) {
        if (wasBodyLimitExceeded(effectiveRequest) || isPayloadTooLargeError(error)) {
          return createPayloadTooLargeResponse(false);
        }
        const responseError = unwrapResponseError(error);
        if (responseError) {
          if (responseError.status === 404 && responseError.body === null) {
            return await renderNotFoundFromLoader();
          }
          return sanitizeNativeServerResponse(responseError, isProduction);
        }
        if (effectiveRequest.signal.aborted) {
          return new Response(null, { status: 499 });
        }
        const errorStatus =
          error instanceof CairnError && error.statusCode >= 500 && error.statusCode <= 599
            ? error.statusCode
            : 500;
        const clientError = isProduction ? new Error('Internal Server Error') : error;
        try {
          return await build.render({
            request: effectiveRequest,
            url,
            pathname: strippedPathname,
            match,
            modules: resolvedModules,
            status: errorStatus,
            clientManifest: build.clientManifest,
            base,
            isProduction,
            error: clientError,
          });
        } catch (fallbackError: unknown) {
          if (fallbackError instanceof Response) {
            return sanitizeNativeServerResponse(fallbackError, isProduction);
          }
          const message =
            !isProduction && error instanceof Error ? error.message : 'Internal Server Error';
          return new Response(message, {
            status: errorStatus,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          });
        }
      }
    });
  };
}

export type { ErrorModuleLoader, RouteModuleLoader };
