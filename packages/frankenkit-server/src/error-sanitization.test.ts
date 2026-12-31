import { FrankenKitError } from '@frankenkit/core';
import type { RouteManifest, RouteModuleRegistry } from '@frankenkit/router';
import { describe, expect, it } from 'vitest';
import { createFrankenKitHandler, type FrankenKitServerMode } from './handler.js';
import { redirect } from './response.js';

const MANIFEST: RouteManifest = {
  layouts: [
    {
      id: 'routes/_layout',
      kind: 'layout',
      dir: '',
      file: '_layout.tsx',
      scopePath: '/',
      parentLayoutId: undefined,
    },
  ],
  routes: [
    {
      id: 'routes/index',
      file: 'index.tsx',
      pattern: '/',
      segments: [],
      layoutIds: ['routes/_layout'],
      errorIds: ['routes/_error'],
      isIndex: true,
      isDynamic: false,
      isCatchAll: false,
      groupNames: [],
      score: 1,
    },
    {
      id: 'routes/loader-boom',
      file: 'loader-boom.tsx',
      pattern: '/loader-boom',
      segments: [{ kind: 'static', value: 'loader-boom' }],
      layoutIds: ['routes/_layout'],
      errorIds: ['routes/_error'],
      isIndex: false,
      isDynamic: false,
      isCatchAll: false,
      groupNames: [],
      score: 1,
    },
    {
      id: 'routes/custom-503',
      file: 'custom-503.tsx',
      pattern: '/custom-503',
      segments: [{ kind: 'static', value: 'custom-503' }],
      layoutIds: ['routes/_layout'],
      errorIds: ['routes/_error'],
      isIndex: false,
      isDynamic: false,
      isCatchAll: false,
      groupNames: [],
      score: 1,
    },
    {
      id: 'routes/render-boom',
      file: 'render-boom.tsx',
      pattern: '/render-boom',
      segments: [{ kind: 'static', value: 'render-boom' }],
      layoutIds: ['routes/_layout'],
      errorIds: ['routes/_error'],
      isIndex: false,
      isDynamic: false,
      isCatchAll: false,
      groupNames: [],
      score: 1,
    },
    {
      id: 'routes/read-only',
      file: 'read-only.tsx',
      pattern: '/read-only',
      segments: [{ kind: 'static', value: 'read-only' }],
      layoutIds: ['routes/_layout'],
      errorIds: ['routes/_error'],
      isIndex: false,
      isDynamic: false,
      isCatchAll: false,
      groupNames: [],
      score: 1,
    },
  ],
  errors: [
    {
      id: 'routes/_error',
      kind: 'error',
      dir: '',
      file: '_error.tsx',
      scopePath: '/',
      parentLayoutId: undefined,
    },
  ],
  notFounds: [
    {
      id: 'routes/_not-found',
      kind: 'not-found',
      dir: '',
      file: '_not-found.tsx',
      scopePath: '/',
      parentLayoutId: undefined,
    },
  ],
};

const SECRET_DB_MSG =
  'postgres://admin:supersecret@10.0.0.5:5432/prod failed at /Users/internal/app/db.ts:42';

function createSanitizationHandler(options?: {
  readonly buildMode?: FrankenKitServerMode;
  readonly runtimeMode?: FrankenKitServerMode;
  readonly omitErrorBoundary?: boolean;
}) {
  const modules: RouteModuleRegistry = {
    layouts: {
      'routes/_layout': {
        default: () => null,
      },
    },
    ...(options?.omitErrorBoundary
      ? {}
      : {
          errors: {
            'routes/_error': {
              default: () => null,
            },
          },
        }),
    notFounds: {
      'routes/_not-found': {
        default: () => null,
      },
    },
    routes: {
      'routes/index': {
        default: () => null,
        loader: () => ({ items: ['a', 'b'] }),
        action: async ({ request }) => {
          const fd = await request.formData();
          const mode = fd.get('mode');
          if (mode === 'validate') {
            return Response.json({ errors: { name: 'Required' } }, { status: 422 });
          }
          if (mode === 'unauth') {
            return new Response('Unauthorized token', { status: 401, statusText: 'Unauthorized' });
          }
          if (mode === 'redirect') {
            return redirect('/read-only', 303);
          }
          if (mode === 'custom-502') {
            return new Response(SECRET_DB_MSG, {
              status: 502,
              statusText: SECRET_DB_MSG,
            });
          }
          if (mode === 'frankenkit-503') {
            throw new FrankenKitError(SECRET_DB_MSG, {
              code: 'FRANKENKIT_DB_DOWN',
              statusCode: 503,
            });
          }
          if (mode === 'ok') {
            return { saved: true };
          }
          throw new Error(SECRET_DB_MSG);
        },
      },
      'routes/loader-boom': {
        default: () => null,
        loader: () => {
          throw new Error(SECRET_DB_MSG);
        },
      },
      'routes/custom-503': {
        default: () => null,
        loader: () => new Response(SECRET_DB_MSG, { status: 503, statusText: SECRET_DB_MSG }),
      },
      'routes/render-boom': {
        default: () => null,
      },
      'routes/read-only': {
        default: () => null,
        loader: () => ({ ok: true }),
      },
    },
  };

  return createFrankenKitHandler(
    {
      manifest: MANIFEST,
      modules,
      clientManifest: { entryScript: '/assets/main.js', entryStyles: [], routes: {} },
      base: '/',
      ...(options?.buildMode !== undefined ? { mode: options.buildMode } : {}),
      render: (input) => {
        if (input.match.route?.id === 'routes/render-boom' && input.status === 200) {
          throw new Error(SECRET_DB_MSG);
        }
        if (input.status === 404) {
          return new Response('Custom 404', { status: 404 });
        }
        const msg =
          input.error instanceof Error
            ? input.error.message
            : `status:${String(input.status)}|isProduction:${String(input.isProduction)}`;
        return new Response(msg, {
          status: input.status,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    },
    options?.runtimeMode !== undefined ? { mode: options.runtimeMode } : undefined,
  );
}

describe('@frankenkit/server & @frankenkit/react M6.5.4 production error sanitization', () => {
  it('defaults to production mode when mode is omitted and sanitizes all 5xx paths', async () => {
    const handler = createSanitizationHandler();

    // 1. Native SSR thrown loader error -> 500 sanitized HTML & hydration data
    const loaderSsrRes = await handler(new Request('https://app.example/loader-boom'));
    expect(loaderSsrRes.status).toBe(500);
    const loaderHtml = await loaderSsrRes.text();
    expect(loaderHtml).toContain('Internal Server Error');
    expect(loaderHtml).not.toContain('supersecret');
    expect(loaderHtml).not.toContain('/Users/internal');
    expect(loaderHtml).not.toContain('postgres://');

    // 2. Enhanced __frankenkit/data thrown loader error -> 500 sanitized JSON
    const loaderDataRes = await handler(
      new Request('https://app.example/__frankenkit/data?url=%2Floader-boom'),
    );
    expect(loaderDataRes.status).toBe(500);
    expect(await loaderDataRes.json()).toEqual({
      __frankenkitError: true,
      message: 'Internal Server Error',
      status: 500,
    });

    // 3. Native POST thrown action error -> 500 sanitized HTML
    const actionSsrRes = await handler(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
        body: new URLSearchParams({ mode: 'boom' }),
      }),
    );
    expect(actionSsrRes.status).toBe(500);
    const actionHtml = await actionSsrRes.text();
    expect(actionHtml).toContain('Internal Server Error');
    expect(actionHtml).not.toContain('supersecret');

    // 4. Enhanced POST thrown action error & 503 FrankenKitError -> sanitized JSON
    const actionDataRes = await handler(
      new Request('https://app.example/__frankenkit/data?url=%2F', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
        body: new URLSearchParams({ mode: 'frankenkit-503' }),
      }),
    );
    expect(actionDataRes.status).toBe(503);
    expect(await actionDataRes.json()).toEqual({
      __frankenkitError: true,
      message: 'Internal Server Error',
      status: 503,
    });

    // 5. Explicitly returned 5xx Response from loader and action (native & enhanced)
    const customLoader503 = await handler(new Request('https://app.example/custom-503'));
    expect(customLoader503.status).toBe(503);
    expect(await customLoader503.text()).toBe('Internal Server Error');

    const customAction502Native = await handler(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
        body: new URLSearchParams({ mode: 'custom-502' }),
      }),
    );
    expect(customAction502Native.status).toBe(502);
    expect(await customAction502Native.text()).toBe('Internal Server Error');

    const customAction502Data = await handler(
      new Request('https://app.example/__frankenkit/data?url=%2F', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
        body: new URLSearchParams({ mode: 'custom-502' }),
      }),
    );
    expect(customAction502Data.status).toBe(502);
    expect(await customAction502Data.json()).toEqual({
      __frankenkitError: true,
      message: 'Internal Server Error',
      status: 502,
    });

    // 6. React rendering failure -> 500 sanitized HTML (even without _error.tsx via ServerErrorFallback)
    const fallbackHandler = createSanitizationHandler({ omitErrorBoundary: true });
    const renderBoomRes = await fallbackHandler(new Request('https://app.example/render-boom'));
    expect(renderBoomRes.status).toBe(500);
    const renderBoomHtml = await renderBoomRes.text();
    expect(renderBoomHtml).toContain('Internal Server Error');
    expect(renderBoomHtml).not.toContain('supersecret');
    expect(renderBoomHtml).not.toContain('/Users/internal');
  });

  it('preserves 4xx validation, 401, 403, 404, 405, redirects, and loaderData/actionData in production', async () => {
    const handler = createSanitizationHandler({ buildMode: 'production' });

    // 422 validation
    const valRes = await handler(
      new Request('https://app.example/__frankenkit/data?url=%2F', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
        body: new URLSearchParams({ mode: 'validate' }),
      }),
    );
    expect(valRes.status).toBe(422);
    expect(await valRes.json()).toEqual({
      actionData: { errors: { name: 'Required' } },
      loaderData: { 'routes/index': { items: ['a', 'b'] } },
      search: {},
    });

    // 401
    const unauthRes = await handler(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
        body: new URLSearchParams({ mode: 'unauth' }),
      }),
    );
    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.text()).toBe('Unauthorized token');

    // 403 CSRF
    const csrfRes = await handler(new Request('https://app.example/', { method: 'POST' }));
    expect(csrfRes.status).toBe(403);

    // 404 _not-found
    const nfRes = await handler(new Request('https://app.example/does-not-exist'));
    expect(nfRes.status).toBe(404);
    expect(await nfRes.text()).toContain('Custom 404');

    // 405 + Allow
    const methodRes = await handler(
      new Request('https://app.example/read-only', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
      }),
    );
    expect(methodRes.status).toBe(405);
    expect(methodRes.headers.get('allow')).toBe('GET, HEAD');

    // 303 redirect
    const redirRes = await handler(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
        body: new URLSearchParams({ mode: 'redirect' }),
      }),
    );
    expect(redirRes.status).toBe(303);
    expect(redirRes.headers.get('location')).toBe('/read-only');

    // Normal action 200
    const okRes = await handler(
      new Request('https://app.example/__frankenkit/data?url=%2F', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
        body: new URLSearchParams({ mode: 'ok' }),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      actionData: { saved: true },
      loaderData: { 'routes/index': { items: ['a', 'b'] } },
      search: {},
    });
  });

  it('retains diagnostic error messages in explicit development mode', async () => {
    const handler = createSanitizationHandler({
      buildMode: 'production',
      runtimeMode: 'development',
    });

    const loaderSsrRes = await handler(new Request('https://app.example/loader-boom'));
    expect(loaderSsrRes.status).toBe(500);
    expect(await loaderSsrRes.text()).toContain('postgres://admin:supersecret');

    const loaderDataRes = await handler(
      new Request('https://app.example/__frankenkit/data?url=%2Floader-boom'),
    );
    expect(loaderDataRes.status).toBe(500);
    expect(await loaderDataRes.json()).toEqual({
      __frankenkitError: true,
      message: SECRET_DB_MSG,
      status: 500,
    });
  });

  it('sanitizes 5xx Responses from layout loaders on 404-matched URLs in production and preserves them in development', async () => {
    const manifestWithLayoutNotFound: RouteManifest = {
      ...MANIFEST,
      notFounds: [
        {
          id: 'routes/_not-found',
          kind: 'not-found',
          dir: '',
          file: '_not-found.tsx',
          scopePath: '/',
          parentLayoutId: 'routes/_layout',
        },
      ],
    };
    const buildHandler = (mode: FrankenKitServerMode) =>
      createFrankenKitHandler({
        manifest: manifestWithLayoutNotFound,
        modules: {
          layouts: {
            'routes/_layout': {
              default: () => null,
              loader: () =>
                new Response(SECRET_DB_MSG, {
                  status: 503,
                  headers: {
                    'x-db-host': '10.0.0.5',
                    'set-cookie': 'internal_debug=secret',
                  },
                }),
            },
          },
          routes: { 'routes/index': { default: () => null } },
          notFounds: { 'routes/_not-found': { default: () => null } },
        },
        clientManifest: { entryScript: '/assets/main.js', entryStyles: [], routes: {} },
        base: '/',
        mode,
        render: () => new Response('Not Found', { status: 404 }),
      });

    const prodHandler = buildHandler('production');
    const prodRes = await prodHandler(new Request('https://app.example/unmatched-url'));
    expect(prodRes.status).toBe(503);
    expect(await prodRes.text()).toBe('Internal Server Error');
    expect(prodRes.headers.get('x-db-host')).toBeNull();
    expect(prodRes.headers.get('set-cookie')).toBeNull();

    const devHandler = buildHandler('development');
    const devRes = await devHandler(new Request('https://app.example/unmatched-url'));
    expect(devRes.status).toBe(503);
    expect(await devRes.text()).toBe(SECRET_DB_MSG);
    expect(devRes.headers.get('x-db-host')).toBe('10.0.0.5');
    expect(devRes.headers.get('set-cookie')).toBe('internal_debug=secret');
  });

  it('preserves valid 5xx FrankenKitError statusCode for native loader/action errors and fallback responses', async () => {
    const buildHandler = (options: {
      readonly mode: FrankenKitServerMode;
      readonly throwInRender?: boolean;
    }) =>
      createFrankenKitHandler({
        manifest: MANIFEST,
        modules: {
          layouts: { 'routes/_layout': { default: () => null } },
          errors: {
            'routes/_error': {
              default: ({ error }: { readonly error: unknown }) =>
                error instanceof Error ? error.message : 'Error',
            },
          },
          routes: {
            'routes/index': {
              default: () => null,
              action: ({ request }) => {
                if (request.url.includes('ordinary=1')) {
                  throw new Error(SECRET_DB_MSG);
                }
                throw new FrankenKitError(SECRET_DB_MSG, {
                  code: 'FRANKENKIT_UPSTREAM_502',
                  statusCode: 502,
                });
              },
            },
            'routes/loader-boom': {
              default: () => null,
              loader: () => {
                throw new FrankenKitError(SECRET_DB_MSG, {
                  code: 'FRANKENKIT_UPSTREAM_503',
                  statusCode: 503,
                });
              },
            },
          },
        },
        clientManifest: { entryScript: '/assets/main.js', entryStyles: [], routes: {} },
        base: '/',
        mode: options.mode,
        render: (input) => {
          if (options.throwInRender) {
            throw new Error('render failed');
          }
          const msg = input.error instanceof Error ? input.error.message : 'none';
          return new Response(msg, { status: input.status });
        },
      });

    // Production rendered error boundary: preserves 503/502, sanitizes message
    const prodRendered = buildHandler({ mode: 'production' });
    const prodLoader503 = await prodRendered(new Request('https://app.example/loader-boom'));
    expect(prodLoader503.status).toBe(503);
    expect(await prodLoader503.text()).toBe('Internal Server Error');

    const prodAction502 = await prodRendered(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
      }),
    );
    expect(prodAction502.status).toBe(502);
    expect(await prodAction502.text()).toBe('Internal Server Error');

    // Ordinary thrown Error -> 500
    const prodOrdinary = await prodRendered(
      new Request('https://app.example/?ordinary=1', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
      }),
    );
    expect(prodOrdinary.status).toBe(500);
    expect(await prodOrdinary.text()).toBe('Internal Server Error');

    // Enhanced __frankenkit/data still preserves 503
    const prodData503 = await prodRendered(
      new Request('https://app.example/__frankenkit/data?url=%2Floader-boom'),
    );
    expect(prodData503.status).toBe(503);
    expect(await prodData503.json()).toEqual({
      __frankenkitError: true,
      message: 'Internal Server Error',
      status: 503,
    });

    // Development rendered error boundary: preserves 503/502 + diagnostic message
    const devRendered = buildHandler({ mode: 'development' });
    const devLoader503 = await devRendered(new Request('https://app.example/loader-boom'));
    expect(devLoader503.status).toBe(503);
    expect(await devLoader503.text()).toBe(SECRET_DB_MSG);

    const devAction502 = await devRendered(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
      }),
    );
    expect(devAction502.status).toBe(502);
    expect(await devAction502.text()).toBe(SECRET_DB_MSG);

    // Fallback plain-text response when build.render() throws: preserves 503/502
    const prodFallback = buildHandler({ mode: 'production', throwInRender: true });
    const prodFallback503 = await prodFallback(new Request('https://app.example/loader-boom'));
    expect(prodFallback503.status).toBe(503);
    expect(await prodFallback503.text()).toBe('Internal Server Error');

    const prodFallback502 = await prodFallback(
      new Request('https://app.example/', {
        method: 'POST',
        headers: { origin: 'https://app.example' },
      }),
    );
    expect(prodFallback502.status).toBe(502);
    expect(await prodFallback502.text()).toBe('Internal Server Error');

    const devFallback = buildHandler({ mode: 'development', throwInRender: true });
    const devFallback503 = await devFallback(new Request('https://app.example/loader-boom'));
    expect(devFallback503.status).toBe(503);
    expect(await devFallback503.text()).toBe(SECRET_DB_MSG);
  });
});
