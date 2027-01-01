import { PassThrough, Readable } from 'node:stream';
import { FrankenKitError } from '@frankenkit/core';
import {
  FrankenKitRouter,
  createRouter,
  type ErrorRouteModule,
  type ResolvedRouteModules,
  type RouteManifest,
  type RouteMatchResult,
  type RouteModule,
  type RouteModuleRegistry,
} from '@frankenkit/router';
import type { ServerRenderer, ServerRenderInput } from '@frankenkit/server';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import {
  FrankenKitDocumentProvider,
  Head,
  Html,
  Links,
  Meta,
  Scripts,
  type FrankenKitDocumentContextValue,
  type FrankenKitLinkDescriptor,
  type FrankenKitMetaDescriptor,
} from './document.js';

/**
 * Props passed to a custom SSR document component.
 */
export interface FrankenKitDocumentProps {
  readonly children: ReactNode;
}

/**
 * Options for `renderFrankenKitToStream()` and `createFrankenKitServerRenderer()`.
 */
export interface RenderFrankenKitOptions {
  readonly manifest?: RouteManifest | undefined;
  readonly awaitAllReady?: boolean | undefined;
  readonly document?: ComponentType<FrankenKitDocumentProps> | undefined;
  readonly title?: string | undefined;
  readonly meta?: readonly FrankenKitMetaDescriptor[] | undefined;
  readonly links?: readonly FrankenKitLinkDescriptor[] | undefined;
  readonly nonce?: string | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
}

/**
 * Props for `<FrankenKitServerApp />`.
 */
export interface FrankenKitServerAppProps {
  readonly manifest: RouteManifest;
  readonly modules: RouteModuleRegistry;
  readonly initialUrl: string;
  readonly base: string;
  readonly initialLoaderData?: Readonly<Record<string, unknown>> | undefined;
  readonly initialSearch?: unknown;
  readonly initialActionData?: unknown;
  readonly initialNotFound?: boolean | undefined;
  readonly initialNotFoundId?: string | undefined;
  readonly initialLoadError?: unknown;
}

/**
 * Renders the matched FrankenKit route tree on the server using `FrankenKitRouter`.
 */
export function FrankenKitServerApp({
  manifest,
  modules,
  initialUrl,
  base,
  initialLoaderData,
  initialSearch,
  initialActionData,
  initialNotFound,
  initialNotFoundId,
  initialLoadError,
}: FrankenKitServerAppProps): ReactElement {
  const router = createRouter({
    manifest,
    modules,
    initialUrl,
    base,
    ...(initialLoaderData !== undefined ? { initialLoaderData } : {}),
    ...(initialSearch !== undefined ? { initialSearch } : {}),
    ...(initialActionData !== undefined ? { initialActionData } : {}),
    ...(initialNotFound !== undefined ? { initialNotFound } : {}),
    ...(initialNotFoundId !== undefined ? { initialNotFoundId } : {}),
    ...(initialLoadError !== undefined ? { initialLoadError } : {}),
  });
  return <FrankenKitRouter router={router} />;
}

function DefaultDocument({ children }: FrankenKitDocumentProps): ReactElement {
  return (
    <Html>
      <Head>
        <Meta />
        <Links />
      </Head>
      <body>
        <div id="root">{children}</div>
        <Scripts />
      </body>
    </Html>
  );
}

function buildEagerRegistryFromMatch(
  match: RouteMatchResult,
  resolved: ResolvedRouteModules,
): RouteModuleRegistry {
  const routes: Record<string, RouteModule> = {};
  if (match.route && resolved.leaf) {
    routes[match.route.id] = { default: resolved.leaf };
  }

  const layouts: Record<string, RouteModule> = {};
  for (const [id, comp] of Object.entries(resolved.layouts)) {
    layouts[id] = { default: comp };
  }

  const errors: Record<string, ErrorRouteModule> = {};
  for (const [id, comp] of Object.entries(resolved.errors)) {
    errors[id] = { default: comp };
  }

  const notFounds: Record<string, RouteModule> = {};
  if (match.notFoundRoute && resolved.notFound) {
    notFounds[match.notFoundRoute.id] = { default: resolved.notFound };
  }

  return { routes, layouts, errors, notFounds };
}

function synthesizeManifestFromMatch(match: RouteMatchResult): RouteManifest {
  const layouts = match.layoutIds.map((id, idx) => {
    const dir = id.startsWith('routes/') ? id.slice('routes/'.length) : id;
    const lastSlash = dir.lastIndexOf('/');
    const layoutDir = lastSlash === -1 ? '' : dir.slice(0, lastSlash);
    return {
      id,
      kind: 'layout' as const,
      scopePath: layoutDir === '' ? '/' : `/${layoutDir}`,
      dir: layoutDir,
      file: layoutDir === '' ? '_layout.tsx' : `${layoutDir}/_layout.tsx`,
      parentLayoutId: idx > 0 ? match.layoutIds[idx - 1] : undefined,
    };
  });

  const errors = match.errorId
    ? [
        (() => {
          const stripped = match.errorId.startsWith('routes/')
            ? match.errorId.slice('routes/'.length)
            : match.errorId;
          const lastSlash = stripped.lastIndexOf('/');
          const errorDir = lastSlash === -1 ? '' : stripped.slice(0, lastSlash);
          let parentLayoutId: string | undefined;
          for (const layout of layouts) {
            if (errorDir === layout.dir || (layout.dir === '' && errorDir !== '')) {
              parentLayoutId = layout.id;
            } else if (errorDir.startsWith(`${layout.dir}/`)) {
              parentLayoutId = layout.id;
            }
          }
          return {
            id: match.errorId,
            kind: 'error' as const,
            scopePath: errorDir === '' ? '/' : `/${errorDir}`,
            dir: errorDir,
            file: errorDir === '' ? '_error.tsx' : `${errorDir}/_error.tsx`,
            parentLayoutId,
          };
        })(),
      ]
    : [];

  return {
    routes: match.route ? [match.route] : [],
    layouts,
    errors,
    notFounds: match.notFoundRoute ? [match.notFoundRoute] : [],
  };
}

/**
 * Renders a matched `ServerRenderInput` using React 19 `renderToPipeableStream()` bridged to a Web `Response`.
 */
export function renderFrankenKitToStream(
  input: ServerRenderInput,
  options?: RenderFrankenKitOptions,
): Promise<Response> {
  if (input.request.signal.aborted) {
    return Promise.reject(
      new FrankenKitError('SSR render aborted before start.', {
        code: 'FRANKENKIT_SSR_ABORTED',
        statusCode: 499,
      }),
    );
  }

  const manifest = options?.manifest ?? synthesizeManifestFromMatch(input.match);
  const eagerRegistry = buildEagerRegistryFromMatch(input.match, input.modules);
  const initialUrl = `${input.url.pathname}${input.url.search}${input.url.hash}`;
  const isProduction = input.isProduction ?? true;
  const isServerError = input.status >= 500 && input.status < 600 && input.error !== undefined;
  const isNotFound = input.match.isNotFound;
  const safeError = isServerError
    ? isProduction
      ? new Error('Internal Server Error')
      : input.error
    : undefined;
  const serializedError = isServerError
    ? {
        message: isProduction
          ? 'Internal Server Error'
          : input.error instanceof Error
            ? input.error.message
            : 'Internal Server Error',
        statusCode: input.status,
      }
    : undefined;

  const docContext: FrankenKitDocumentContextValue = {
    clientManifest: input.clientManifest,
    routeId: isNotFound ? null : (input.match.route?.id ?? null),
    layoutIds: input.match.layoutIds,
    notFoundRouteId: isNotFound ? (input.match.notFoundRoute?.id ?? null) : null,
    errorRouteId: isServerError ? (input.match.errorId ?? null) : null,
    isNotFound,
    hydrationData: {
      initialUrl,
      routeId: isNotFound ? null : (input.match.route?.id ?? null),
      params: input.match.params,
      statusCode: input.status,
      base: input.base,
      ...(isNotFound ? { notFound: true } : {}),
      ...(isNotFound && input.match.notFoundRoute?.id
        ? { notFoundRouteId: input.match.notFoundRoute.id }
        : {}),
      ...(serializedError !== undefined ? { error: serializedError } : {}),
      ...(input.loaderData !== undefined ? { loaderData: input.loaderData } : {}),
      ...(input.search !== undefined ? { search: input.search } : {}),
      ...(input.actionData !== undefined ? { actionData: input.actionData } : {}),
    },
    title: options?.title,
    meta: options?.meta,
    links: options?.links,
    nonce: options?.nonce,
  };

  const DocumentComponent = options?.document ?? DefaultDocument;
  const appContent = (
    <FrankenKitServerApp
      manifest={manifest}
      modules={eagerRegistry}
      initialUrl={initialUrl}
      base={input.base}
      initialLoaderData={input.loaderData}
      initialSearch={input.search}
      initialActionData={input.actionData}
      initialNotFound={isNotFound}
      initialNotFoundId={isNotFound ? input.match.notFoundRoute?.id : undefined}
      initialLoadError={safeError}
    />
  );

  const element = (
    <FrankenKitDocumentProvider value={docContext}>
      <DocumentComponent>{appContent}</DocumentComponent>
    </FrankenKitDocumentProvider>
  );

  return new Promise<Response>((resolve, reject) => {
    const passThrough = new PassThrough();
    let settled = false;
    let cleanedUp = false;
    const pipeableRef: { current?: ReturnType<typeof renderToPipeableStream> } = {};

    const cleanup = (): void => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      input.request.signal.removeEventListener('abort', onAbort);
      passThrough.off('close', cleanup);
      passThrough.off('finish', cleanup);
      passThrough.off('error', cleanup);
    };

    const onAbort = (): void => {
      const abortError = new FrankenKitError('SSR render aborted by client disconnect.', {
        code: 'FRANKENKIT_SSR_ABORTED',
        statusCode: 499,
      });
      if (!passThrough.destroyed) {
        passThrough.destroy(abortError);
      }
      pipeableRef.current?.abort();
      cleanup();
      if (!settled) {
        settled = true;
        reject(abortError);
      }
    };

    const emitResponse = (): void => {
      if (settled || !pipeableRef.current) {
        return;
      }
      settled = true;
      pipeableRef.current.pipe(passThrough);
      const webStream = Readable.toWeb(passThrough) as ReadableStream<Uint8Array>;
      resolve(
        new Response(webStream, {
          status: input.status,
          headers: {
            'content-type': 'text/html; charset=utf-8',
          },
        }),
      );
    };

    input.request.signal.addEventListener('abort', onAbort, { once: true });
    passThrough.once('close', cleanup);
    passThrough.once('finish', cleanup);
    passThrough.once('error', cleanup);

    pipeableRef.current = renderToPipeableStream(element, {
      ...(options?.nonce !== undefined ? { nonce: options.nonce } : {}),
      onShellReady() {
        if (!options?.awaitAllReady) {
          emitResponse();
        }
      },
      onAllReady() {
        if (options?.awaitAllReady) {
          emitResponse();
        }
      },
      onShellError(err: unknown) {
        passThrough.destroy();
        cleanup();
        if (!settled) {
          settled = true;
          reject(
            err instanceof Error
              ? err
              : new FrankenKitError('Unhandled non-Error thrown during SSR shell rendering.', {
                  code: 'FRANKENKIT_SSR_SHELL_ERROR',
                  cause: err,
                }),
          );
        }
      },
      onError(err: unknown) {
        options?.onError?.(err);
      },
    });
  });
}

/**
 * Creates a `ServerRenderer` compatible with `@frankenkit/server`'s `FrankenKitServerBuild.render`.
 */
export function createFrankenKitServerRenderer(options?: RenderFrankenKitOptions): ServerRenderer {
  return (input) => renderFrankenKitToStream(input, options);
}
