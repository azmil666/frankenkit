import { FrankenKitError } from '@frankenkit/core';
import type {
  ApiHandler,
  ApiRouteDefinition,
  LoaderArgs,
  MiddlewareDefinition,
  RouteDefinition,
  RouteManifest,
} from '@frankenkit/router';
import { describe, expect, it, vi } from 'vitest';
import {
  createFrankenKitHandler,
  getRequestContext,
  type ApiRouteModule,
  type FrankenKitServerBuild,
  type ServerMiddlewareModule,
} from './index.js';

const EMPTY_CLIENT_MANIFEST = {
  entryScript: '/assets/main.js',
  entryStyles: [],
  routes: {},
};

const EMPTY_PAGE_MANIFEST: RouteManifest = {
  routes: [],
  layouts: [],
  errors: [],
  notFounds: [],
};

function makeApiRoute(
  id: string,
  path: string,
  segments: ApiRouteDefinition['segments'],
  paramNames: readonly string[] = [],
  middlewareIds: readonly string[] = [],
): ApiRouteDefinition {
  return {
    id,
    path,
    file: `${id.replace(/^routes\//, '')}.ts`,
    segments,
    paramNames,
    middlewareIds,
  };
}

function makeMiddleware(id: string, scopePath: string): MiddlewareDefinition {
  const dir = scopePath === '/' ? '' : scopePath.slice(1);
  return {
    id,
    scopePath,
    dir,
    file: dir ? `${dir}/_middleware.ts` : '_middleware.ts',
  };
}

describe('@frankenkit/server M7.3 API dispatch & middleware execution', () => {
  it('dispatches static, dynamic, and catch-all API routes with specificity precedence without build.render', async () => {
    const unmatchedLoader = vi.fn(() => Promise.resolve({ GET: () => new Response('unused') }));
    const apiRoutes: ApiRouteDefinition[] = [
      makeApiRoute(
        'routes/api/files/[...path]/route',
        '/api/files/*path',
        [
          { kind: 'static', value: 'api' },
          { kind: 'static', value: 'files' },
          { kind: 'catch-all', name: 'path' },
        ],
        ['path'],
      ),
      makeApiRoute(
        'routes/api/users/[id]/route',
        '/api/users/:id',
        [
          { kind: 'static', value: 'api' },
          { kind: 'static', value: 'users' },
          { kind: 'dynamic', name: 'id' },
        ],
        ['id'],
      ),
      makeApiRoute('routes/api/users/me/route', '/api/users/me', [
        { kind: 'static', value: 'api' },
        { kind: 'static', value: 'users' },
        { kind: 'static', value: 'me' },
      ]),
    ];

    const dynamicGet: ApiHandler = ({ params, context }) => {
      const ctx = getRequestContext();
      expect(ctx).toBe(context);
      return Response.json({ kind: 'dynamic', id: params['id'] });
    };
    const catchAllGet: ApiHandler = ({ params }) =>
      Response.json({ kind: 'catch-all', path: params['path'] });

    const build: FrankenKitServerBuild = {
      manifest: EMPTY_PAGE_MANIFEST,
      modules: { routes: {}, layouts: {}, errors: {}, notFounds: {} },
      clientManifest: EMPTY_CLIENT_MANIFEST,
      base: '/app',
      serverRoutes: {
        apiRoutes,
        middlewares: [],
        modules: {
          apiRoutes: {
            'routes/api/users/me/route': () =>
              Promise.resolve({
                GET: () => Response.json({ kind: 'static-me' }),
              }),
            'routes/api/users/[id]/route': () => Promise.resolve({ GET: dynamicGet }),
            'routes/api/files/[...path]/route': () => Promise.resolve({ GET: catchAllGet }),
            'routes/api/never/route': unmatchedLoader,
          },
          middlewares: {},
        },
      },
    };

    const handler = createFrankenKitHandler(build);

    const staticRes = await handler(new Request('http://localhost/app/api/users/me'));
    expect(staticRes.status).toBe(200);
    expect(await staticRes.json()).toEqual({ kind: 'static-me' });

    const dynRes = await handler(new Request('http://localhost/app/api/users/ada%2Flovelace'));
    expect(dynRes.status).toBe(200);
    expect(await dynRes.json()).toEqual({ kind: 'dynamic', id: 'ada/lovelace' });

    const catchRes = await handler(new Request('http://localhost/app/api/files/docs/readme.md'));
    expect(catchRes.status).toBe(200);
    expect(await catchRes.json()).toEqual({ kind: 'catch-all', path: 'docs/readme.md' });

    const unmatchedPageRes = await handler(new Request('http://localhost/app/does-not-exist'));
    expect(unmatchedPageRes.status).toBe(404);
    expect(await unmatchedPageRes.text()).toBe('Not Found');

    const malformedRes = await handler(new Request('http://localhost/app/api/users/%E0%A4%A'));
    expect(malformedRes.status).toBe(404);
    expect(await malformedRes.text()).toBe('Not Found');
    expect(unmatchedLoader).not.toHaveBeenCalled();
  });

  it('supports GET, HEAD (explicit & fallback), POST, PUT, PATCH, DELETE, automatic & explicit OPTIONS, and 405 Allow', async () => {
    const apiRoutes: ApiRouteDefinition[] = [
      makeApiRoute('routes/api/items/route', '/api/items', [
        { kind: 'static', value: 'api' },
        { kind: 'static', value: 'items' },
      ]),
      makeApiRoute('routes/api/custom/route', '/api/custom', [
        { kind: 'static', value: 'api' },
        { kind: 'static', value: 'custom' },
      ]),
    ];

    const build: FrankenKitServerBuild = {
      manifest: EMPTY_PAGE_MANIFEST,
      modules: { routes: {}, layouts: {}, errors: {}, notFounds: {} },
      clientManifest: EMPTY_CLIENT_MANIFEST,
      base: '/',
      serverRoutes: {
        apiRoutes,
        middlewares: [],
        modules: {
          apiRoutes: {
            'routes/api/items/route': () =>
              Promise.resolve({
                GET: () => Response.json({ method: 'GET' }, { headers: { 'x-item': '1' } }),
                POST: () => Response.json({ method: 'POST' }, { status: 201 }),
                PUT: () => Response.json({ method: 'PUT' }),
                PATCH: () => Response.json({ method: 'PATCH' }),
                DELETE: () => new Response(null, { status: 204 }),
              }),
            'routes/api/custom/route': () =>
              Promise.resolve({
                GET: () => new Response('get-body'),
                HEAD: () =>
                  new Response('ignored-body', { status: 200, headers: { 'x-head': 'explicit' } }),
                OPTIONS: () =>
                  new Response('custom-options', {
                    status: 200,
                    headers: { allow: 'GET, HEAD, OPTIONS' },
                  }),
              }),
          },
          middlewares: {},
        },
      },
    };

    const handler = createFrankenKitHandler(build);
    const sameOriginHeaders = { origin: 'http://localhost', 'sec-fetch-site': 'same-origin' };

    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const res = await handler(
        new Request('http://localhost/api/items', { method, headers: sameOriginHeaders }),
      );
      expect(res.status).toBe(method === 'POST' ? 201 : method === 'DELETE' ? 204 : 200);
    }

    const headFallback = await handler(
      new Request('http://localhost/api/items', { method: 'HEAD' }),
    );
    expect(headFallback.status).toBe(200);
    expect(headFallback.headers.get('x-item')).toBe('1');
    expect(await headFallback.text()).toBe('');

    const headExplicit = await handler(
      new Request('http://localhost/api/custom', { method: 'HEAD' }),
    );
    expect(headExplicit.status).toBe(200);
    expect(headExplicit.headers.get('x-head')).toBe('explicit');
    expect(await headExplicit.text()).toBe('');

    const autoOptions = await handler(
      new Request('http://localhost/api/items', { method: 'OPTIONS' }),
    );
    expect(autoOptions.status).toBe(204);
    expect(autoOptions.headers.get('allow')).toBe('GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
    expect(autoOptions.headers.get('access-control-allow-origin')).toBeNull();

    const explicitOptions = await handler(
      new Request('http://localhost/api/custom', { method: 'OPTIONS' }),
    );
    expect(explicitOptions.status).toBe(200);
    expect(await explicitOptions.text()).toBe('custom-options');

    const unsupported = await handler(
      new Request('http://localhost/api/custom', { method: 'POST', headers: sameOriginHeaders }),
    );
    expect(unsupported.status).toBe(405);
    expect(unsupported.headers.get('allow')).toBe('GET, HEAD, OPTIONS');
  });

  it('executes middleware root-to-leaf, supports locals/short-circuit/header-cloning, and rejects double next()', async () => {
    const events: string[] = [];
    const apiRoutes: ApiRouteDefinition[] = [
      makeApiRoute(
        'routes/api/items/route',
        '/api/items',
        [
          { kind: 'static', value: 'api' },
          { kind: 'static', value: 'items' },
        ],
        [],
        ['routes/_middleware', 'routes/api/_middleware'],
      ),
      makeApiRoute(
        'routes/api/double-next/route',
        '/api/double-next',
        [
          { kind: 'static', value: 'api' },
          { kind: 'static', value: 'double-next' },
        ],
        [],
        ['routes/api/double-next/_middleware'],
      ),
    ];

    const middlewares: MiddlewareDefinition[] = [
      makeMiddleware('routes/_middleware', '/'),
      makeMiddleware('routes/api/_middleware', '/api'),
      makeMiddleware('routes/api/double-next/_middleware', '/api/double-next'),
    ];

    const mwModules: Record<string, () => Promise<ServerMiddlewareModule>> = {
      'routes/_middleware': () =>
        Promise.resolve({
          default: async (ctx, next) => {
            events.push('root:before');
            ctx.locals['requestId'] = 'req-123';
            const res = await next();
            events.push('root:after');
            const out = new Response(res.body, {
              status: res.status,
              statusText: res.statusText,
              headers: new Headers(res.headers),
            });
            out.headers.set('x-request-id', String(ctx.locals['requestId']));
            return out;
          },
        }),
      'routes/api/_middleware': () =>
        Promise.resolve({
          default: async (ctx, next) => {
            if (ctx.headers.get('x-block') === '1') {
              events.push('api:short-circuit');
              return new Response('Blocked', { status: 401 });
            }
            events.push('api:before');
            const res = await next();
            events.push('api:after');
            return res;
          },
        }),
      'routes/api/double-next/_middleware': () =>
        Promise.resolve({
          default: async (_ctx, next) => {
            await next();
            return next();
          },
        }),
    };

    const itemsGet: ApiHandler = ({ locals }) => {
      events.push('handler');
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`ok:${String(locals['requestId'])}`));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { 'x-inner': 'yes' } });
    };

    const build: FrankenKitServerBuild = {
      manifest: EMPTY_PAGE_MANIFEST,
      modules: { routes: {}, layouts: {}, errors: {}, notFounds: {} },
      clientManifest: EMPTY_CLIENT_MANIFEST,
      base: '/',
      mode: 'development',
      serverRoutes: {
        apiRoutes,
        middlewares,
        modules: {
          apiRoutes: {
            'routes/api/items/route': () => Promise.resolve({ GET: itemsGet }),
            'routes/api/double-next/route': () =>
              Promise.resolve({
                GET: () => new Response('ok'),
              }),
          },
          middlewares: mwModules,
        },
      },
    };

    const handler = createFrankenKitHandler(build);

    const okRes = await handler(new Request('http://localhost/api/items'));
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('x-request-id')).toBe('req-123');
    expect(okRes.headers.get('x-inner')).toBe('yes');
    expect(await okRes.text()).toBe('ok:req-123');
    expect(events).toEqual(['root:before', 'api:before', 'handler', 'api:after', 'root:after']);

    events.length = 0;
    const blockedRes = await handler(
      new Request('http://localhost/api/items', { headers: { 'x-block': '1' } }),
    );
    expect(blockedRes.status).toBe(401);
    expect(blockedRes.headers.get('x-request-id')).toBe('req-123');
    expect(events).toEqual(['root:before', 'api:short-circuit', 'root:after']);

    const doubleRes = await handler(new Request('http://localhost/api/double-next'));
    expect(doubleRes.status).toBe(500);
    expect(await doubleRes.text()).toContain('next() more than once');
  });

  it('enforces CSRF before middleware/handlers, honors csrf: false, enforces body limits, and handles cancellation/5xx sanitization', async () => {
    const mwSpy = vi.fn();
    const handlerSpy = vi.fn();

    const apiRoutes: ApiRouteDefinition[] = [
      makeApiRoute(
        'routes/api/protected/route',
        '/api/protected',
        [
          { kind: 'static', value: 'api' },
          { kind: 'static', value: 'protected' },
        ],
        [],
        ['routes/_middleware'],
      ),
      makeApiRoute(
        'routes/api/webhook/route',
        '/api/webhook',
        [
          { kind: 'static', value: 'api' },
          { kind: 'static', value: 'webhook' },
        ],
        [],
        ['routes/_middleware'],
      ),
      makeApiRoute('routes/api/error/route', '/api/error', [
        { kind: 'static', value: 'api' },
        { kind: 'static', value: 'error' },
      ]),
    ];

    const webhookPost: ApiHandler = async ({ request }) => {
      const text = await request.text();
      handlerSpy();
      return Response.json({ received: text });
    };

    const apiModules: Record<string, () => Promise<ApiRouteModule>> = {
      'routes/api/protected/route': () =>
        Promise.resolve({
          POST: () => {
            handlerSpy();
            return Response.json({ ok: true });
          },
        }),
      'routes/api/webhook/route': () =>
        Promise.resolve({
          csrf: false,
          POST: webhookPost,
        }),
      'routes/api/error/route': () =>
        Promise.resolve({
          GET: () => {
            throw new FrankenKitError('Sensitive DB error', { statusCode: 503 });
          },
        }),
    };

    const build: FrankenKitServerBuild = {
      manifest: EMPTY_PAGE_MANIFEST,
      modules: { routes: {}, layouts: {}, errors: {}, notFounds: {} },
      clientManifest: EMPTY_CLIENT_MANIFEST,
      base: '/',
      mode: 'production',
      security: { maxBodyBytes: 16 },
      serverRoutes: {
        apiRoutes,
        middlewares: [makeMiddleware('routes/_middleware', '/')],
        modules: {
          apiRoutes: apiModules,
          middlewares: {
            'routes/_middleware': () =>
              Promise.resolve({
                default: (ctx, next) => {
                  mwSpy();
                  if (ctx.headers.get('x-throw-on-abort') === '1') {
                    throw new Error('aborted-downstream');
                  }
                  return next();
                },
              }),
          },
        },
      },
    };

    const handler = createFrankenKitHandler(build);

    const csrfBlocked = await handler(
      new Request('http://localhost/api/protected', {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      }),
    );
    expect(csrfBlocked.status).toBe(403);
    expect(mwSpy).not.toHaveBeenCalled();
    expect(handlerSpy).not.toHaveBeenCalled();

    const webhookOk = await handler(
      new Request('http://localhost/api/webhook', {
        method: 'POST',
        headers: { origin: 'https://stripe.example', 'sec-fetch-site': 'cross-site' },
        body: 'ok',
      }),
    );
    expect(webhookOk.status).toBe(200);
    expect(await webhookOk.json()).toEqual({ received: 'ok' });
    expect(mwSpy).toHaveBeenCalledTimes(1);
    expect(handlerSpy).toHaveBeenCalledTimes(1);

    const tooLarge = await handler(
      new Request('http://localhost/api/webhook', {
        method: 'POST',
        headers: { origin: 'https://stripe.example', 'sec-fetch-site': 'cross-site' },
        body: 'x'.repeat(64),
      }),
    );
    expect(tooLarge.status).toBe(413);
    expect(handlerSpy).toHaveBeenCalledTimes(1);

    const errRes = await handler(new Request('http://localhost/api/error'));
    expect(errRes.status).toBe(503);
    expect(await errRes.text()).toBe('Internal Server Error');

    const ac = new AbortController();
    ac.abort();
    const abortRes = await handler(
      new Request('http://localhost/api/protected', {
        headers: { 'x-throw-on-abort': '1' },
        signal: ac.signal,
      }),
    );
    expect(abortRes.status).toBe(499);
  });

  it('integrates page middleware with __frankenkit/data once per request and returns 404 JSON for API targets', async () => {
    const apiMwSpy = vi.fn();
    const apiHandlerSpy = vi.fn();
    const pageMwSpy = vi.fn();

    const pageRoute: RouteDefinition = {
      id: 'routes/dashboard',
      path: '/dashboard',
      file: 'dashboard.tsx',
      segments: [{ kind: 'static', value: 'dashboard' }],
      paramNames: [],
      parentId: undefined,
      layoutIds: [],
      errorId: undefined,
      notFoundId: undefined,
      middlewareIds: ['routes/dashboard/_middleware'],
      isIndex: false,
    };

    const build: FrankenKitServerBuild = {
      manifest: {
        routes: [pageRoute],
        layouts: [],
        errors: [],
        notFounds: [],
      },
      modules: {
        routes: {
          'routes/dashboard': () =>
            Promise.resolve({
              default: () => null,
              loader: ({ context }: LoaderArgs) => ({ userId: context.locals['userId'] }),
            }),
        },
        layouts: {},
        errors: {},
        notFounds: {},
      },
      clientManifest: EMPTY_CLIENT_MANIFEST,
      base: '/app',
      serverRoutes: {
        apiRoutes: [
          makeApiRoute(
            'routes/api/users/route',
            '/api/users',
            [
              { kind: 'static', value: 'api' },
              { kind: 'static', value: 'users' },
            ],
            [],
            ['routes/api/_middleware'],
          ),
        ],
        middlewares: [
          makeMiddleware('routes/dashboard/_middleware', '/dashboard'),
          makeMiddleware('routes/api/_middleware', '/api'),
        ],
        modules: {
          apiRoutes: {
            'routes/api/users/route': () =>
              Promise.resolve({
                GET: () => {
                  apiHandlerSpy();
                  return Response.json({ ok: true });
                },
              }),
          },
          middlewares: {
            'routes/dashboard/_middleware': () =>
              Promise.resolve({
                default: (ctx, next) => {
                  pageMwSpy();
                  if (ctx.headers.get('x-auth') !== 'yes') {
                    return new Response(null, { status: 302, headers: { location: '/app/login' } });
                  }
                  ctx.locals['userId'] = 'ada';
                  return next();
                },
              }),
            'routes/api/_middleware': () =>
              Promise.resolve({
                default: (_ctx, next) => {
                  apiMwSpy();
                  return next();
                },
              }),
          },
        },
      },
    };

    const handler = createFrankenKitHandler(build);

    expect((await handler(new Request('http://localhost/app/__frankenkit/data'))).status).toBe(400);
    expect(
      (
        await handler(
          new Request('http://localhost/app/__frankenkit/data?url=https://evil.example/'),
        )
      ).status,
    ).toBe(400);
    expect(
      (await handler(new Request('http://localhost/app/__frankenkit/data?url=%2Foutside'))).status,
    ).toBe(404);
    expect(pageMwSpy).not.toHaveBeenCalled();

    const apiDataRes = await handler(
      new Request('http://localhost/app/__frankenkit/data?url=%2Fapp%2Fapi%2Fusers'),
    );
    expect(apiDataRes.status).toBe(404);
    expect(await apiDataRes.json()).toEqual({ __frankenkitNotFound: true, status: 404 });
    expect(apiMwSpy).not.toHaveBeenCalled();
    expect(apiHandlerSpy).not.toHaveBeenCalled();

    const unauthData = await handler(
      new Request('http://localhost/app/__frankenkit/data?url=%2Fapp%2Fdashboard'),
    );
    expect(unauthData.status).toBe(200);
    expect(await unauthData.json()).toEqual({
      __frankenkitRedirect: true,
      location: '/app/login',
      status: 302,
    });
    expect(pageMwSpy).toHaveBeenCalledTimes(1);

    const okData = await handler(
      new Request('http://localhost/app/__frankenkit/data?url=%2Fapp%2Fdashboard', {
        headers: { 'x-auth': 'yes' },
      }),
    );
    expect(okData.status).toBe(200);
    expect(await okData.json()).toEqual({
      loaderData: { 'routes/dashboard': { userId: 'ada' } },
      search: {},
    });
    expect(pageMwSpy).toHaveBeenCalledTimes(2);
  });

  it('sanitizes middleware-returned 5xx responses in production for API and page SSR paths while preserving 4xx and dev diagnostics', async () => {
    const apiRoute = makeApiRoute(
      'routes/api/items/route',
      '/api/items',
      [
        { kind: 'static', value: 'api' },
        { kind: 'static', value: 'items' },
      ],
      [],
      ['routes/_middleware'],
    );
    const pageRoute: RouteDefinition = {
      id: 'routes/page',
      path: '/page',
      file: 'page.tsx',
      segments: [{ kind: 'static', value: 'page' }],
      paramNames: [],
      parentId: undefined,
      layoutIds: [],
      errorId: undefined,
      notFoundId: undefined,
      middlewareIds: ['routes/_middleware'],
      isIndex: false,
    };

    const buildBase: FrankenKitServerBuild = {
      manifest: { routes: [pageRoute], layouts: [], errors: [], notFounds: [] },
      modules: {
        routes: { 'routes/page': () => Promise.resolve({ default: () => null }) },
        layouts: {},
        errors: {},
        notFounds: {},
      },
      clientManifest: EMPTY_CLIENT_MANIFEST,
      base: '/',
      render: () => new Response('<html>ok</html>', { status: 200 }),
      serverRoutes: {
        apiRoutes: [apiRoute],
        middlewares: [makeMiddleware('routes/_middleware', '/')],
        modules: {
          apiRoutes: {
            'routes/api/items/route': () =>
              Promise.resolve({ GET: () => Response.json({ ok: true }) }),
          },
          middlewares: {
            'routes/_middleware': () =>
              Promise.resolve({
                default: (ctx, next) => {
                  const mode = ctx.headers.get('x-mw-mode');
                  if (mode === '503') {
                    return new Response('sensitive-secret-body', {
                      status: 503,
                      headers: { 'x-secret': 'leak' },
                    });
                  }
                  if (mode === '422') {
                    return new Response('validation-detail', { status: 422 });
                  }
                  return next();
                },
              }),
          },
        },
      },
    };

    const prodHandler = createFrankenKitHandler({ ...buildBase, mode: 'production' });
    const devHandler = createFrankenKitHandler({ ...buildBase, mode: 'development' });

    const prodApi503 = await prodHandler(
      new Request('http://localhost/api/items', { headers: { 'x-mw-mode': '503' } }),
    );
    expect(prodApi503.status).toBe(503);
    expect(await prodApi503.text()).toBe('Internal Server Error');
    expect(prodApi503.headers.get('x-secret')).toBeNull();

    const prodPage503 = await prodHandler(
      new Request('http://localhost/page', { headers: { 'x-mw-mode': '503' } }),
    );
    expect(prodPage503.status).toBe(503);
    expect(await prodPage503.text()).toBe('Internal Server Error');
    expect(prodPage503.headers.get('x-secret')).toBeNull();

    const prod422 = await prodHandler(
      new Request('http://localhost/api/items', { headers: { 'x-mw-mode': '422' } }),
    );
    expect(prod422.status).toBe(422);
    expect(await prod422.text()).toBe('validation-detail');

    const dev503 = await devHandler(
      new Request('http://localhost/api/items', { headers: { 'x-mw-mode': '503' } }),
    );
    expect(dev503.status).toBe(503);
    expect(await dev503.text()).toBe('sensitive-secret-body');
    expect(dev503.headers.get('x-secret')).toBe('leak');
  });

  it('enforces deterministic middleware next() completion for return, await, unawaited void next(), and downstream rejections', async () => {
    const events: string[] = [];
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    try {
      const apiRoutes: ApiRouteDefinition[] = [
        makeApiRoute(
          'routes/api/return/route',
          '/api/return',
          [
            { kind: 'static', value: 'api' },
            { kind: 'static', value: 'return' },
          ],
          [],
          ['routes/api/return/_middleware'],
        ),
        makeApiRoute(
          'routes/api/await/route',
          '/api/await',
          [
            { kind: 'static', value: 'api' },
            { kind: 'static', value: 'await' },
          ],
          [],
          ['routes/api/await/_middleware'],
        ),
        makeApiRoute(
          'routes/api/unawaited/route',
          '/api/unawaited',
          [
            { kind: 'static', value: 'api' },
            { kind: 'static', value: 'unawaited' },
          ],
          [],
          ['routes/api/unawaited/_middleware'],
        ),
        makeApiRoute(
          'routes/api/unawaited-reject/route',
          '/api/unawaited-reject',
          [
            { kind: 'static', value: 'api' },
            { kind: 'static', value: 'unawaited-reject' },
          ],
          [],
          ['routes/api/unawaited-reject/_middleware'],
        ),
        makeApiRoute(
          'routes/api/unawaited-after-await/route',
          '/api/unawaited-after-await',
          [
            { kind: 'static', value: 'api' },
            { kind: 'static', value: 'unawaited-after-await' },
          ],
          [],
          ['routes/api/unawaited-after-await/_middleware'],
        ),
        makeApiRoute(
          'routes/api/caught-reject/route',
          '/api/caught-reject',
          [
            { kind: 'static', value: 'api' },
            { kind: 'static', value: 'caught-reject' },
          ],
          [],
          ['routes/api/caught-reject/_middleware'],
        ),
      ];

      const build: FrankenKitServerBuild = {
        manifest: EMPTY_PAGE_MANIFEST,
        modules: { routes: {}, layouts: {}, errors: {}, notFounds: {} },
        clientManifest: EMPTY_CLIENT_MANIFEST,
        base: '/',
        mode: 'development',
        serverRoutes: {
          apiRoutes,
          middlewares: [
            makeMiddleware('routes/api/return/_middleware', '/api/return'),
            makeMiddleware('routes/api/await/_middleware', '/api/await'),
            makeMiddleware('routes/api/unawaited/_middleware', '/api/unawaited'),
            makeMiddleware('routes/api/unawaited-reject/_middleware', '/api/unawaited-reject'),
            makeMiddleware(
              'routes/api/unawaited-after-await/_middleware',
              '/api/unawaited-after-await',
            ),
            makeMiddleware('routes/api/caught-reject/_middleware', '/api/caught-reject'),
          ],
          modules: {
            apiRoutes: {
              'routes/api/return/route': () =>
                Promise.resolve({ GET: () => new Response('from-return') }),
              'routes/api/await/route': () =>
                Promise.resolve({ GET: () => new Response('from-await') }),
              'routes/api/unawaited/route': () =>
                Promise.resolve({
                  GET: async () => {
                    await Promise.resolve();
                    events.push('unawaited:downstream-finished');
                    return new Response('ignored');
                  },
                }),
              'routes/api/unawaited-reject/route': () =>
                Promise.resolve({
                  GET: async () => {
                    await Promise.resolve();
                    throw new Error('downstream-boom');
                  },
                }),
              'routes/api/unawaited-after-await/route': () =>
                Promise.resolve({
                  GET: () => {
                    throw new Error('unrelated-await-boom');
                  },
                }),
              'routes/api/caught-reject/route': () =>
                Promise.resolve({
                  GET: () => {
                    throw new Error('recovered-boom');
                  },
                }),
            },
            middlewares: {
              'routes/api/return/_middleware': () =>
                Promise.resolve({ default: (_ctx, next) => next() }),
              'routes/api/await/_middleware': () =>
                Promise.resolve({
                  default: async (_ctx, next) => {
                    const res = await next();
                    return res;
                  },
                }),
              'routes/api/unawaited/_middleware': () =>
                Promise.resolve({
                  default: (_ctx, next) => {
                    void next();
                    events.push('unawaited:mw-returned');
                    return new Response('early');
                  },
                }),
              'routes/api/unawaited-reject/_middleware': () =>
                Promise.resolve({
                  default: (_ctx, next) => {
                    void next();
                    return new Response('early');
                  },
                }),
              'routes/api/unawaited-after-await/_middleware': () =>
                Promise.resolve({
                  default: async (_ctx, next) => {
                    void next();
                    await new Promise<void>((resolve) => {
                      setTimeout(resolve, 10);
                    });
                    return new Response('early');
                  },
                }),
              'routes/api/caught-reject/_middleware': () =>
                Promise.resolve({
                  default: async (_ctx, next) => {
                    try {
                      return await next();
                    } catch {
                      return new Response('recovered', { status: 200 });
                    }
                  },
                }),
            },
          },
        },
      };

      const handler = createFrankenKitHandler(build);

      expect(await (await handler(new Request('http://localhost/api/return'))).text()).toBe(
        'from-return',
      );
      expect(await (await handler(new Request('http://localhost/api/await'))).text()).toBe(
        'from-await',
      );

      const unawaitedRes = await handler(new Request('http://localhost/api/unawaited'));
      expect(unawaitedRes.status).toBe(200);
      expect(await unawaitedRes.text()).toBe('early');
      expect(events).toEqual(['unawaited:mw-returned', 'unawaited:downstream-finished']);

      const rejectRes = await handler(new Request('http://localhost/api/unawaited-reject'));
      expect(rejectRes.status).toBe(500);
      expect(await rejectRes.text()).toBe('downstream-boom');

      const afterAwaitRejectRes = await handler(
        new Request('http://localhost/api/unawaited-after-await'),
      );
      expect(afterAwaitRejectRes.status).toBe(500);
      expect(await afterAwaitRejectRes.text()).toBe('unrelated-await-boom');

      const recoveredRes = await handler(new Request('http://localhost/api/caught-reject'));
      expect(recoveredRes.status).toBe(200);
      expect(await recoveredRes.text()).toBe('recovered');

      await Promise.resolve();
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('handles .then/.catch/.finally chaining, unawaited .then/.finally/.catch, uninvoked .then access, Promise.resolve, and delayed await', async () => {
    const events: string[] = [];
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    try {
      const cases = [
        'return-then',
        'return-catch',
        'return-finally',
        'void-then-reject',
        'void-finally-reject',
        'void-catch-reject',
        'access-then-only',
        'promise-resolve-ok',
        'promise-resolve-reject',
        'delayed-await-reject',
      ] as const;

      const apiRoutes: ApiRouteDefinition[] = cases.map((name) =>
        makeApiRoute(
          `routes/api/${name}/route`,
          `/api/${name}`,
          [
            { kind: 'static', value: 'api' },
            { kind: 'static', value: name },
          ],
          [],
          [`routes/api/${name}/_middleware`],
        ),
      );

      const middlewares: MiddlewareDefinition[] = cases.map((name) =>
        makeMiddleware(`routes/api/${name}/_middleware`, `/api/${name}`),
      );

      const apiModules: Record<string, () => Promise<ApiRouteModule>> = {
        'routes/api/return-then/route': () => Promise.resolve({ GET: () => new Response('base') }),
        'routes/api/return-catch/route': () =>
          Promise.resolve({
            GET: () => {
              throw new Error('boom-catch');
            },
          }),
        'routes/api/return-finally/route': () =>
          Promise.resolve({ GET: () => new Response('finally-ok') }),
        'routes/api/void-then-reject/route': () =>
          Promise.resolve({
            GET: async () => {
              await Promise.resolve();
              throw new Error('boom-void-then');
            },
          }),
        'routes/api/void-finally-reject/route': () =>
          Promise.resolve({
            GET: async () => {
              await Promise.resolve();
              throw new Error('boom-void-finally');
            },
          }),
        'routes/api/void-catch-reject/route': () =>
          Promise.resolve({
            GET: async () => {
              await new Promise<void>((resolve) => {
                setTimeout(resolve, 10);
              });
              events.push('void-catch:downstream-settled');
              throw new Error('boom-void-catch');
            },
          }),
        'routes/api/access-then-only/route': () =>
          Promise.resolve({
            GET: async () => {
              await Promise.resolve();
              throw new Error('boom-access-then');
            },
          }),
        'routes/api/promise-resolve-ok/route': () =>
          Promise.resolve({ GET: () => new Response('assimilated-ok') }),
        'routes/api/promise-resolve-reject/route': () =>
          Promise.resolve({
            GET: () => {
              throw new Error('boom-assimilated');
            },
          }),
        'routes/api/delayed-await-reject/route': () =>
          Promise.resolve({
            GET: () => {
              throw new Error('boom-delayed');
            },
          }),
      };

      const mwModules: Record<string, () => Promise<ServerMiddlewareModule>> = {
        'routes/api/return-then/_middleware': () =>
          Promise.resolve({
            default: (_ctx, next) =>
              next().then(async (res) => new Response(`${await res.text()}:then`)),
          }),
        'routes/api/return-catch/_middleware': () =>
          Promise.resolve({
            default: (_ctx, next) =>
              next().catch((err: unknown) => {
                const msg = err instanceof Error ? err.message : 'err';
                return new Response(`caught:${msg}`, { status: 200 });
              }),
          }),
        'routes/api/return-finally/_middleware': () =>
          Promise.resolve({
            default: (_ctx, next) =>
              next().finally(() => {
                events.push('return-finally:ran');
              }),
          }),
        'routes/api/void-then-reject/_middleware': () =>
          Promise.resolve({
            default: (_ctx, next) => {
              void next().then(() => undefined);
              return new Response('early');
            },
          }),
        'routes/api/void-finally-reject/_middleware': () =>
          Promise.resolve({
            default: (_ctx, next) => {
              void next().finally(() => {
                events.push('void-finally:ran');
              });
              return new Response('early');
            },
          }),
        'routes/api/void-catch-reject/_middleware': () =>
          Promise.resolve({
            default: (_ctx, next) => {
              void next().catch(() => undefined);
              events.push('void-catch:mw-returned');
              return new Response('handled-early');
            },
          }),
        'routes/api/access-then-only/_middleware': () =>
          Promise.resolve({
            default: (_ctx, next) => {
              const p = next();
              expect(typeof p.then).toBe('function');
              return new Response('early');
            },
          }),
        'routes/api/promise-resolve-ok/_middleware': () =>
          Promise.resolve({
            default: (_ctx, next) => Promise.resolve(next()),
          }),
        'routes/api/promise-resolve-reject/_middleware': () =>
          Promise.resolve({
            default: (_ctx, next) => Promise.resolve(next()),
          }),
        'routes/api/delayed-await-reject/_middleware': () =>
          Promise.resolve({
            default: async (_ctx, next) => {
              const saved = next();
              await new Promise<void>((resolve) => {
                setTimeout(resolve, 10);
              });
              return await saved;
            },
          }),
      };

      const build: FrankenKitServerBuild = {
        manifest: EMPTY_PAGE_MANIFEST,
        modules: { routes: {}, layouts: {}, errors: {}, notFounds: {} },
        clientManifest: EMPTY_CLIENT_MANIFEST,
        base: '/',
        mode: 'development',
        serverRoutes: {
          apiRoutes,
          middlewares,
          modules: {
            apiRoutes: apiModules,
            middlewares: mwModules,
          },
        },
      };

      const handler = createFrankenKitHandler(build);

      expect(await (await handler(new Request('http://localhost/api/return-then'))).text()).toBe(
        'base:then',
      );
      expect(await (await handler(new Request('http://localhost/api/return-catch'))).text()).toBe(
        'caught:boom-catch',
      );
      expect(await (await handler(new Request('http://localhost/api/return-finally'))).text()).toBe(
        'finally-ok',
      );
      expect(events).toContain('return-finally:ran');

      const voidThenRes = await handler(new Request('http://localhost/api/void-then-reject'));
      expect(voidThenRes.status).toBe(500);
      expect(await voidThenRes.text()).toBe('boom-void-then');

      const voidFinallyRes = await handler(new Request('http://localhost/api/void-finally-reject'));
      expect(voidFinallyRes.status).toBe(500);
      expect(await voidFinallyRes.text()).toBe('boom-void-finally');
      expect(events).toContain('void-finally:ran');

      const voidCatchRes = await handler(new Request('http://localhost/api/void-catch-reject'));
      expect(voidCatchRes.status).toBe(200);
      expect(await voidCatchRes.text()).toBe('handled-early');
      expect(events.slice(-2)).toEqual(['void-catch:mw-returned', 'void-catch:downstream-settled']);

      const accessThenRes = await handler(new Request('http://localhost/api/access-then-only'));
      expect(accessThenRes.status).toBe(500);
      expect(await accessThenRes.text()).toBe('boom-access-then');

      expect(
        await (await handler(new Request('http://localhost/api/promise-resolve-ok'))).text(),
      ).toBe('assimilated-ok');

      const assimilateRejectRes = await handler(
        new Request('http://localhost/api/promise-resolve-reject'),
      );
      expect(assimilateRejectRes.status).toBe(500);
      expect(await assimilateRejectRes.text()).toBe('boom-assimilated');

      const delayedRejectRes = await handler(
        new Request('http://localhost/api/delayed-await-reject'),
      );
      expect(delayedRejectRes.status).toBe(500);
      expect(await delayedRejectRes.text()).toBe('boom-delayed');

      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('normalizes middleware post-next() Responses on __frankenkit/data, preserves cloned data envelopes, and runs root middleware on 404 routes', async () => {
    const rootMwCalls: string[] = [];
    const pageRoute: RouteDefinition = {
      id: 'routes/page',
      path: '/page',
      file: 'page.tsx',
      segments: [{ kind: 'static', value: 'page' }],
      paramNames: [],
      parentId: undefined,
      layoutIds: [],
      errorId: undefined,
      notFoundId: undefined,
      middlewareIds: ['routes/_middleware'],
      isIndex: false,
    };

    const handler = createFrankenKitHandler({
      manifest: {
        routes: [pageRoute],
        layouts: [],
        errors: [],
        notFounds: [
          {
            id: 'routes/_not-found',
            kind: 'not-found',
            scopePath: '/',
            dir: '',
            file: '_not-found.tsx',
            parentLayoutId: undefined,
          },
        ],
      },
      modules: {
        routes: {
          'routes/page': () =>
            Promise.resolve({
              default: () => null,
              loader: ({ context }: LoaderArgs) => ({
                tag: context.locals['mwTag'],
                ok: true,
              }),
            }),
        },
        layouts: {},
        errors: {},
        notFounds: {
          'routes/_not-found': () => Promise.resolve({ default: () => null }),
        },
      },
      clientManifest: EMPTY_CLIENT_MANIFEST,
      base: '/app',
      render: (input) =>
        new Response(`status:${String(input.status)}`, {
          status: input.status,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      serverRoutes: {
        apiRoutes: [],
        middlewares: [makeMiddleware('routes/_middleware', '/')],
        modules: {
          apiRoutes: {},
          middlewares: {
            'routes/_middleware': () =>
              Promise.resolve({
                default: async (ctx, next) => {
                  rootMwCalls.push(ctx.url.pathname);
                  ctx.locals['mwTag'] = 'root-mw';
                  const mode = ctx.headers.get('x-mw-mode');
                  const res = await next();
                  if (mode === 'post-next-redirect') {
                    return new Response(null, {
                      status: 302,
                      headers: { location: '/app/login' },
                    });
                  }
                  if (mode === 'post-next-unauth') {
                    return new Response('Denied', { status: 401, statusText: 'Unauthorized' });
                  }
                  if (mode === 'post-next-notfound') {
                    return new Response(null, { status: 404 });
                  }
                  const wrapped = new Response(res.body, {
                    status: res.status,
                    statusText: res.statusText,
                    headers: new Headers(res.headers),
                  });
                  wrapped.headers.set('x-mw-wrapped', 'yes');
                  return wrapped;
                },
              }),
          },
        },
      },
    });

    // 1. Middleware calls await next() and returns redirect -> normalized to __frankenkitRedirect
    const redirDataRes = await handler(
      new Request('http://localhost/app/__frankenkit/data?url=%2Fapp%2Fpage', {
        headers: { 'x-mw-mode': 'post-next-redirect' },
      }),
    );
    expect(redirDataRes.status).toBe(200);
    expect(await redirDataRes.json()).toEqual({
      __frankenkitRedirect: true,
      location: '/app/login',
      status: 302,
    });

    // 2. Middleware calls await next() and returns 401 -> normalized to __frankenkitError
    const unauthDataRes = await handler(
      new Request('http://localhost/app/__frankenkit/data?url=%2Fapp%2Fpage', {
        headers: { 'x-mw-mode': 'post-next-unauth' },
      }),
    );
    expect(unauthDataRes.status).toBe(401);
    expect(await unauthDataRes.json()).toEqual({
      __frankenkitError: true,
      message: 'Unauthorized',
      status: 401,
    });

    // 3. Middleware calls await next() and returns 404 -> normalized to __frankenkitNotFound
    const nfDataRes = await handler(
      new Request('http://localhost/app/__frankenkit/data?url=%2Fapp%2Fpage', {
        headers: { 'x-mw-mode': 'post-next-notfound' },
      }),
    );
    expect(nfDataRes.status).toBe(404);
    expect(await nfDataRes.json()).toEqual({ __frankenkitNotFound: true, status: 404 });

    // 4. Middleware calls await next() and wraps/clones the downstream data Response -> preserved without internal header leak
    const wrappedDataRes = await handler(
      new Request('http://localhost/app/__frankenkit/data?url=%2Fapp%2Fpage'),
    );
    expect(wrappedDataRes.status).toBe(200);
    expect(wrappedDataRes.headers.get('x-mw-wrapped')).toBe('yes');
    expect(wrappedDataRes.headers.get('x-frankenkit-data-envelope')).toBeNull();
    expect(await wrappedDataRes.json()).toEqual({
      loaderData: { 'routes/page': { tag: 'root-mw', ok: true } },
      search: {},
    });

    // 5. Unmatched 404 route runs root _middleware.ts on SSR and __frankenkit/data
    const nfSsrRes = await handler(new Request('http://localhost/app/no-such-page'));
    expect(nfSsrRes.status).toBe(404);
    expect(nfSsrRes.headers.get('x-mw-wrapped')).toBe('yes');
    expect(await nfSsrRes.text()).toBe('status:404');
    expect(rootMwCalls).toContain('/app/no-such-page');
  });
});
