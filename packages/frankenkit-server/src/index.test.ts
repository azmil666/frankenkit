import type { RouteManifest, RouteModuleRegistry } from '@frankenkit/router';
import { describe, expect, it } from 'vitest';
import {
  createFrankenKitHandler,
  getRequestContext,
  redirect,
  type FrankenKitServerBuild,
  type ClientAssetManifest,
} from './index.js';

const EMPTY_CLIENT_MANIFEST: ClientAssetManifest = {
  entryScript: '/assets/index.js',
  entryStyles: ['/assets/index.css'],
  routes: {},
};

function createTestBuild(
  render?: FrankenKitServerBuild['render'],
  base = '/',
  overrides?: Partial<RouteModuleRegistry>,
): FrankenKitServerBuild {
  const manifest: RouteManifest = {
    routes: [
      {
        id: 'routes/index',
        path: '/',
        file: 'index.tsx',
        segments: [],
        paramNames: [],
        parentId: 'routes/_layout',
        layoutIds: ['routes/_layout'],
        isIndex: true,
      },
      {
        id: 'routes/users/[id]',
        path: '/users/[id]',
        file: 'users/[id].tsx',
        segments: [
          { kind: 'static', value: 'users' },
          { kind: 'dynamic', name: 'id' },
        ],
        paramNames: ['id'],
        parentId: 'routes/_layout',
        layoutIds: ['routes/_layout'],
        isIndex: false,
      },
    ],
    layouts: [
      {
        id: 'routes/_layout',
        kind: 'layout',
        scopePath: '/',
        dir: '',
        file: '_layout.tsx',
      },
    ],
    errors: [
      {
        id: 'routes/_error',
        kind: 'error',
        scopePath: '/',
        dir: '',
        file: '_error.tsx',
      },
    ],
    notFounds: [
      {
        id: 'routes/_not-found',
        kind: 'not-found',
        scopePath: '/',
        dir: '',
        file: '_not-found.tsx',
      },
    ],
  };

  const modules: RouteModuleRegistry = {
    routes: {
      'routes/index': () => Promise.resolve({ default: () => null }),
      'routes/users/[id]': () => Promise.resolve({ default: () => null }),
      ...overrides?.routes,
    },
    layouts: {
      'routes/_layout': () => Promise.resolve({ default: () => null }),
      ...overrides?.layouts,
    },
    errors: {
      'routes/_error': () => Promise.resolve({ default: () => null }),
      ...overrides?.errors,
    },
    notFounds: {
      'routes/_not-found': () => Promise.resolve({ default: () => null }),
      ...overrides?.notFounds,
    },
  };

  return {
    manifest,
    modules,
    clientManifest: EMPTY_CLIENT_MANIFEST,
    base,
    render,
  };
}

describe('@frankenkit/server', () => {
  it('throws FrankenKitError when getRequestContext() is called outside a request', () => {
    expect(() => getRequestContext()).toThrow(
      'must be called inside an active FrankenKit server request',
    );
  });

  it('creates valid redirect responses and rejects invalid redirect statuses', () => {
    const res = redirect('/login', 303);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/login');

    expect(() => redirect('/login', 200 as 302)).toThrow('Invalid redirect status');
  });

  it('matches routes under root and non-root base and returns 404 for unmatched or out-of-base paths', async () => {
    const handler = createFrankenKitHandler(
      createTestBuild(
        ({ pathname, match, status, base }) =>
          Response.json(
            {
              pathname,
              routeId: match.route?.id ?? null,
              params: match.params,
              status,
              base,
            },
            { status },
          ),
        '/app/',
      ),
    );

    const okRes = await handler(new Request('https://example.com/app/users/ada?tab=bio'));
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      pathname: '/users/ada',
      routeId: 'routes/users/[id]',
      params: { id: 'ada' },
      status: 200,
      base: '/app',
    });

    const notFoundRes = await handler(new Request('https://example.com/app/missing'));
    expect(notFoundRes.status).toBe(404);
    expect(await notFoundRes.json()).toMatchObject({
      pathname: '/missing',
      routeId: null,
      status: 404,
    });

    const outOfBaseRes = await handler(new Request('https://example.com/other/users/ada'));
    expect(outOfBaseRes.status).toBe(404);
  });

  it('isolates AsyncLocalStorage RequestContext across concurrent async requests', async () => {
    const handler = createFrankenKitHandler(
      createTestBuild(async ({ url }) => {
        const ctxBefore = getRequestContext();
        const delayMs = url.searchParams.get('id') === '1' ? 30 : 5;
        ctxBefore.locals['tag'] = url.searchParams.get('id');

        await new Promise((resolve) => setTimeout(resolve, delayMs));

        const ctxAfter = getRequestContext();
        return Response.json({
          id: ctxAfter.locals['tag'],
          url: ctxAfter.url.pathname + ctxAfter.url.search,
          paramId: ctxAfter.params['id'],
        });
      }),
    );

    const [res1, res2] = await Promise.all([
      handler(new Request('https://example.com/users/alice?id=1')),
      handler(new Request('https://example.com/users/bob?id=2')),
    ]);

    expect(await res1.json()).toEqual({
      id: '1',
      url: '/users/alice?id=1',
      paramId: 'alice',
    });
    expect(await res2.json()).toEqual({
      id: '2',
      url: '/users/bob?id=2',
      paramId: 'bob',
    });
  });

  it('handles thrown redirects, missing renderer, render errors, and aborted requests', async () => {
    const noRendererHandler = createFrankenKitHandler(createTestBuild(undefined));
    const noRendererRes = await noRendererHandler(new Request('https://example.com/'));
    expect(noRendererRes.status).toBe(500);
    expect(await noRendererRes.text()).toContain('No SSR renderer configured');

    const redirectHandler = createFrankenKitHandler(
      createTestBuild(() => redirect('/signed-in', 307)),
    );
    const redirectRes = await redirectHandler(new Request('https://example.com/'));
    expect(redirectRes.status).toBe(307);
    expect(redirectRes.headers.get('location')).toBe('/signed-in');

    const errorHandler = createFrankenKitHandler(
      createTestBuild(({ status, error }) => {
        if (status !== 500) {
          throw new Error('BoomInRender');
        }
        return new Response(`ErrorFallback:${error instanceof Error ? error.message : 'unknown'}`, {
          status: 500,
        });
      }),
      { mode: 'development' },
    );
    const errRes = await errorHandler(new Request('https://example.com/'));
    expect(errRes.status).toBe(500);
    expect(await errRes.text()).toBe('ErrorFallback:BoomInRender');

    const controller = new AbortController();
    const abortHandler = createFrankenKitHandler(
      createTestBuild(() => {
        controller.abort();
        throw new Error('AbortedRender');
      }),
    );
    const abortRes = await abortHandler(
      new Request('https://example.com/', { signal: controller.signal }),
    );
    expect(abortRes.status).toBe(499);
  });
});
