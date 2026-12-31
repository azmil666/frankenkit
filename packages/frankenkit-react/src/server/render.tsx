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
}: FrankenKitServerAppProps): ReactElement {
  const router = createRouter({
    manifest,
    modules,
    initialUrl,
    base,
    ...(initialLoaderData !== undefined ? { initialLoaderData } : {}),
    ...(initialSearch !== undefined ? { initialSearch } : {}),
    ...(initialActionData !== undefined ? { initialActionData } : {}),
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
  return {
    routes: match.route ? [match.route] : [],
    layouts: match.layoutIds.map((id) => ({
      id,
      kind: 'layout' as const,
      scopePath: '/',
      dir: '',
      file: `${id}.tsx`,
      parentLayoutId: undefined,
    })),
    errors: [],
    notFounds: match.notFoundRoute ? [match.notFoundRoute] : [],
  };
}

function ServerErrorFallback({
  error,
  isProduction,
}: {
  readonly error: unknown;
  readonly isProduction: boolean;
}): ReactElement {
  const message = !isProduction && error instanceof Error ? error.message : 'Internal Server Error';
  return (
    <main role="alert">
      <h1>500 — Internal Server Error</h1>
      <p>{message}</p>
    </main>
  );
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

  const docContext: FrankenKitDocumentContextValue = {
    clientManifest: input.clientManifest,
    routeId: input.match.route?.id ?? null,
    hydrationData: {
      initialUrl,
      routeId: input.match.route?.id ?? null,
      params: input.match.params,
      statusCode: input.status,
      base: input.base,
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
  const isProduction = input.isProduction ?? true;
  let appContent: ReactNode;

  if (input.status >= 500 && input.status < 600 && input.error !== undefined) {
    const safeError = isProduction ? new Error('Internal Server Error') : input.error;
    const errorBoundaryId = input.match.errorId ?? Object.keys(input.modules.errors)[0];
    const ErrorComponent = errorBoundaryId ? input.modules.errors[errorBoundaryId] : undefined;
    appContent = ErrorComponent ? (
      <ErrorComponent error={safeError} reset={() => {}} />
    ) : (
      <ServerErrorFallback error={safeError} isProduction={isProduction} />
    );
  } else {
    appContent = (
      <FrankenKitServerApp
        manifest={manifest}
        modules={eagerRegistry}
        initialUrl={initialUrl}
        base={input.base}
        initialLoaderData={input.loaderData}
        initialSearch={input.search}
        initialActionData={input.actionData}
      />
    );
  }

  const element = (
    <FrankenKitDocumentProvider value={docContext}>
      <DocumentComponent>{appContent}</DocumentComponent>
    </FrankenKitDocumentProvider>
  );

  return new Promise<Response>((resolve, reject) => {
    const passThrough = new PassThrough();
    let settled = false;
    let cleanedUp = false;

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
      pipeable.abort();
      cleanup();
      if (!settled) {
        settled = true;
        reject(abortError);
      }
    };

    const emitResponse = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      pipeable.pipe(passThrough);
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

    const pipeable = renderToPipeableStream(element, {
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

    input.request.signal.addEventListener('abort', onAbort, { once: true });
    passThrough.once('close', cleanup);
    passThrough.once('finish', cleanup);
    passThrough.once('error', cleanup);
  });
}

/**
 * Creates a `ServerRenderer` compatible with `@frankenkit/server`'s `FrankenKitServerBuild.render`.
 */
export function createFrankenKitServerRenderer(options?: RenderFrankenKitOptions): ServerRenderer {
  return (input) => renderFrankenKitToStream(input, options);
}
