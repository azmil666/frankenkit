import { FrankenKitError } from '@frankenkit/core';
import type { LoaderArgs, RouteManifest, RouteModuleRegistry } from '@frankenkit/router';
import { describe, expect, it, vi } from 'vitest';
import {
  createFrankenKitHandler,
  redirect,
  type ClientAssetManifest,
  type ServerRenderInput,
} from './index.js';

const MANIFEST: RouteManifest = {
  routes: [
    {
      id: 'routes/index',
      path: '/',
      file: 'index.tsx',
      segments: [],
      paramNames: [],
      parentId: undefined,
      layoutIds: ['routes/_layout'],
      errorId: 'routes/_error',
      notFoundId: 'routes/_not-found',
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
      parentId: undefined,
      layoutIds: ['routes/_layout'],
      errorId: 'routes/_error',
      notFoundId: 'routes/_not-found',
      isIndex: false,
    },
    {
      id: 'routes/plain',
      path: '/plain',
      file: 'plain.tsx',
      segments: [{ kind: 'static', value: 'plain' }],
      paramNames: [],
      parentId: undefined,
      layoutIds: ['routes/_layout'],
      errorId: 'routes/_error',
      notFoundId: 'routes/_not-found',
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
      parentLayoutId: undefined,
    },
  ],
  errors: [
    {
      id: 'routes/_error',
      kind: 'error',
      scopePath: '/',
      dir: '',
      file: '_error.tsx',
      parentLayoutId: undefined,
    },
  ],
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
};

const CLIENT_MANIFEST: ClientAssetManifest = {
  entryScript: '/assets/main.js',
  entryStyles: [],
  routes: {},
};

describe('@frankenkit/server M6.3 loader execution & __frankenkit/data', () => {
  it('executes parent and child loaders in parallel with LoaderArgs and passes data to SSR render', async () => {
    const order: string[] = [];
    let releaseParent!: () => void;
    const parentGate = new Promise<void>((r) => {
      releaseParent = r;
    });

    const modules: RouteModuleRegistry = {
      layouts: {
        'routes/_layout': {
          default: () => null,
          loader: async ({
            context,
            url,
          }: LoaderArgs<Readonly<Record<string, string>>, unknown>) => {
            order.push('parent:start');
            context.locals['user'] = 'ada';
            await parentGate;
            order.push('parent:end');
            return { appName: 'FrankenKit', path: url.pathname };
          },
        },
      },
      routes: {
        'routes/users/[id]': {
          default: () => null,
          validateSearch: (raw) => ({
            page: typeof raw['page'] === 'string' ? Number(raw['page']) : 1,
          }),
          loader: ({
            params,
            search,
            context,
            request,
          }: LoaderArgs<Readonly<Record<string, string>>, unknown>) => {
            order.push('child:start');
            releaseParent();
            return {
              id: params['id'],
              search,
              method: request.method,
              hasContextUrl: context.url.pathname,
            };
          },
        },
      },
    };

    const renderSpy = vi.fn((input: ServerRenderInput) =>
      Response.json({
        status: input.status,
        loaderData: input.loaderData,
        search: input.search,
      }),
    );

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules,
      clientManifest: CLIENT_MANIFEST,
      base: '/app',
      render: renderSpy,
    });

    const res = await handler(new Request('https://example.com/app/users/42?page=3'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      loaderData: Record<string, unknown>;
      search: unknown;
    };
    expect(body.loaderData).toEqual({
      'routes/_layout': { appName: 'FrankenKit', path: '/app/users/42' },
      'routes/users/[id]': {
        id: '42',
        search: { page: 3 },
        method: 'GET',
        hasContextUrl: '/app/users/42',
      },
    });
    expect(body.search).toEqual({ page: 3 });
    // Child started before parent finished, proving parallel execution
    expect(order.slice(0, 2)).toEqual(['parent:start', 'child:start']);
  });

  it('enforces outermost-to-innermost deterministic precedence for redirects and errors', async () => {
    // 1. Parent redirect beats child error
    const parentRedirectModules: RouteModuleRegistry = {
      layouts: {
        'routes/_layout': {
          default: () => null,
          loader: () => redirect('/app/login', 302),
        },
      },
      routes: {
        'routes/index': {
          default: () => null,
          loader: () => {
            throw new Error('ChildBoom');
          },
        },
      },
    };

    const h1 = createFrankenKitHandler({
      manifest: MANIFEST,
      modules: parentRedirectModules,
      clientManifest: CLIENT_MANIFEST,
      base: '/app',
      render: () => new Response('ok'),
    });

    const ssrRes1 = await h1(new Request('https://example.com/app/'));
    expect(ssrRes1.status).toBe(302);
    expect(ssrRes1.headers.get('location')).toBe('/app/login');

    const dataRes1 = await h1(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2F'),
    );
    expect(dataRes1.status).toBe(200);
    expect(await dataRes1.json()).toEqual({
      __frankenkitRedirect: true,
      location: '/app/login',
      status: 302,
    });

    // 2. Parent error beats child redirect
    const parentErrorModules: RouteModuleRegistry = {
      layouts: {
        'routes/_layout': {
          default: () => null,
          loader: () => {
            throw new FrankenKitError('ParentBoom', { code: 'PARENT_ERR', statusCode: 500 });
          },
        },
      },
      routes: {
        'routes/index': {
          default: () => null,
          loader: () => redirect('/app/other', 302),
        },
      },
    };

    const renderErr = vi.fn((input: ServerRenderInput) =>
      Response.json(
        { status: input.status, err: input.error instanceof Error ? input.error.message : '' },
        { status: input.status },
      ),
    );
    const h2 = createFrankenKitHandler(
      {
        manifest: MANIFEST,
        modules: parentErrorModules,
        clientManifest: CLIENT_MANIFEST,
        base: '/app',
        render: renderErr,
      },
      { mode: 'development' },
    );

    const ssrRes2 = await h2(new Request('https://example.com/app/'));
    expect(ssrRes2.status).toBe(500);
    expect(await ssrRes2.json()).toEqual({ status: 500, err: 'ParentBoom' });

    const dataRes2 = await h2(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2F'),
    );
    expect(dataRes2.status).toBe(500);
    expect(await dataRes2.json()).toEqual({
      __frankenkitError: true,
      message: 'ParentBoom',
      status: 500,
    });
  });

  it('routes loader 404 Response to _not-found on SSR and __frankenkitNotFound on data endpoint', async () => {
    const modules: RouteModuleRegistry = {
      layouts: {
        'routes/_layout': { default: () => null },
      },
      routes: {
        'routes/users/[id]': {
          default: () => null,
          loader: () => new Response(null, { status: 404 }),
        },
      },
      notFounds: {
        'routes/_not-found': { default: () => null },
      },
    };

    const renderSpy = vi.fn(
      (input: ServerRenderInput) =>
        new Response(`NF:${String(input.status)}:${String(input.match.isNotFound)}`, {
          status: input.status,
        }),
    );

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules,
      clientManifest: CLIENT_MANIFEST,
      base: '/',
      render: renderSpy,
    });

    const ssrRes = await handler(new Request('https://example.com/users/missing'));
    expect(ssrRes.status).toBe(404);
    expect(await ssrRes.text()).toBe('NF:404:true');

    const dataRes = await handler(
      new Request('https://example.com/__frankenkit/data?url=%2Fusers%2Fmissing'),
    );
    expect(dataRes.status).toBe(404);
    expect(await dataRes.json()).toEqual({ __frankenkitNotFound: true, status: 404 });
  });

  it('handles routes without loaders and validates __frankenkit/data request edge cases', async () => {
    const modules: RouteModuleRegistry = {
      layouts: { 'routes/_layout': { default: () => null } },
      routes: { 'routes/plain': { default: () => null } },
    };

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules,
      clientManifest: CLIENT_MANIFEST,
      base: '/app',
      render: () => new Response('ok'),
    });

    // Route without loader succeeds
    const plainRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fplain%3Fq%3Dhello'),
    );
    expect(plainRes.status).toBe(200);
    expect(await plainRes.json()).toEqual({
      loaderData: {},
      search: { q: 'hello' },
    });

    // Out-of-base target URL returns 404
    const outOfBaseRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fother'),
    );
    expect(outOfBaseRes.status).toBe(404);

    // Cross-origin target URL returns 400
    const crossOriginRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=https%3A%2F%2Fevil.example%2F'),
    );
    expect(crossOriginRes.status).toBe(400);

    // POST to __frankenkit/data returns 405
    const postRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fplain', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    expect(postRes.status).toBe(405);
  });

  it('rejects non-JSON-serializable loaderData (functions, symbols, class instances) on __frankenkit/data', async () => {
    class CustomBox {
      readonly value = 42;
    }

    const cases: Array<{ name: string; value: unknown }> = [
      { name: 'function', value: { fn: () => 'nope' } },
      { name: 'symbol', value: { sym: Symbol('secret') } },
      { name: 'class instance', value: { box: new CustomBox() } },
    ];

    for (const testCase of cases) {
      const manifest: RouteManifest = {
        routes: [
          {
            id: 'routes/bad',
            path: '/bad',
            file: 'bad.tsx',
            segments: [{ kind: 'static', value: 'bad' }],
            paramNames: [],
            parentId: undefined,
            layoutIds: [],
            errorId: undefined,
            notFoundId: undefined,
            isIndex: false,
          },
        ],
        layouts: [],
        errors: [],
        notFound: [],
      };
      const modules: RouteModuleRegistry = {
        layouts: {},
        errors: {},
        notFound: {},
        routes: {
          'routes/bad': () =>
            Promise.resolve({
              default: () => null,
              loader: () => testCase.value,
            }),
        },
      };
      const devHandler = createFrankenKitHandler(
        {
          manifest,
          modules,
          render: (input) =>
            new Response(input.error instanceof Error ? input.error.message : 'ok', {
              status: input.status,
            }),
        },
        { mode: 'development' },
      );

      const devRes = await devHandler(
        new Request('https://example.com/__frankenkit/data?url=%2Fbad'),
      );
      expect(devRes.status, `dev ${testCase.name}`).toBe(500);
      const devBody = (await devRes.json()) as {
        __frankenkitError?: boolean;
        message?: string;
        status?: number;
      };
      expect(devBody.__frankenkitError).toBe(true);
      expect(devBody.status).toBe(500);
      expect(devBody.message).toContain('loaderData');

      const prodHandler = createFrankenKitHandler(
        {
          manifest,
          modules,
          render: (input) =>
            new Response(input.error instanceof Error ? input.error.message : 'ok', {
              status: input.status,
            }),
        },
        { mode: 'production' },
      );

      const prodRes = await prodHandler(
        new Request('https://example.com/__frankenkit/data?url=%2Fbad'),
      );
      expect(prodRes.status, `prod ${testCase.name}`).toBe(500);
      expect(await prodRes.json()).toEqual({
        __frankenkitError: true,
        message: 'Internal Server Error',
        status: 500,
      });

      // Initial SSR render enforces the exact same assertJsonSerializable contract
      const ssrDevRes = await devHandler(new Request('https://example.com/bad'));
      expect(ssrDevRes.status, `ssr dev ${testCase.name}`).toBe(500);
      expect(await ssrDevRes.text()).toContain('loaderData');

      const ssrProdRes = await prodHandler(new Request('https://example.com/bad'));
      expect(ssrProdRes.status, `ssr prod ${testCase.name}`).toBe(500);
      expect(await ssrProdRes.text()).toBe('Internal Server Error');
    }
  });

  it('forwards Set-Cookie (single and multi-value) and custom headers from 2xx loader Response.json on SSR and __frankenkit/data', async () => {
    const modules: RouteModuleRegistry = {
      layouts: {
        'routes/_layout': {
          default: () => null,
          loader: () => {
            const headers = new Headers();
            headers.append('set-cookie', 'layout_c=1; Path=/');
            headers.set('x-layout-hdr', 'from-layout');
            return Response.json({ app: 'FrankenKit' }, { headers });
          },
        },
      },
      routes: {
        'routes/plain': {
          default: () => null,
          loader: () => {
            const headers = new Headers();
            headers.append('set-cookie', 'leaf_a=alpha; Path=/');
            headers.append('set-cookie', 'leaf_b=beta; HttpOnly');
            headers.set('x-leaf-hdr', 'from-leaf');
            return Response.json({ ok: true }, { headers });
          },
        },
      },
    };

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules,
      clientManifest: CLIENT_MANIFEST,
      base: '/app',
      render: (input) =>
        new Response(JSON.stringify(input.loaderData), {
          status: input.status,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
    });

    const ssrRes = await handler(new Request('https://example.com/app/plain'));
    expect(ssrRes.status).toBe(200);
    expect(ssrRes.headers.get('x-layout-hdr')).toBe('from-layout');
    expect(ssrRes.headers.get('x-leaf-hdr')).toBe('from-leaf');
    expect(ssrRes.headers.getSetCookie()).toEqual([
      'layout_c=1; Path=/',
      'leaf_a=alpha; Path=/',
      'leaf_b=beta; HttpOnly',
    ]);
    expect(await ssrRes.json()).toEqual({
      'routes/_layout': { app: 'FrankenKit' },
      'routes/plain': { ok: true },
    });

    const dataRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fplain'),
    );
    expect(dataRes.status).toBe(200);
    expect(dataRes.headers.get('x-layout-hdr')).toBe('from-layout');
    expect(dataRes.headers.get('x-leaf-hdr')).toBe('from-leaf');
    expect(dataRes.headers.getSetCookie()).toEqual([
      'layout_c=1; Path=/',
      'leaf_a=alpha; Path=/',
      'leaf_b=beta; HttpOnly',
    ]);
    expect(await dataRes.json()).toEqual({
      loaderData: {
        'routes/_layout': { app: 'FrankenKit' },
        'routes/plain': { ok: true },
      },
      search: {},
    });
  });
});
