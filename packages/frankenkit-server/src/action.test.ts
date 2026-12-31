import type { ActionArgs, RouteManifest, RouteModuleRegistry } from '@frankenkit/router';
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
      id: 'routes/read-only',
      path: '/read-only',
      file: 'read-only.tsx',
      segments: [{ kind: 'static', value: 'read-only' }],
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

describe('@frankenkit/server M6.4.1 native actions & form submissions', () => {
  it('executes POST, PUT, PATCH, DELETE actions, parses URL-encoded/JSON/multipart File bodies, and revalidates loaders', async () => {
    let layoutLoadCount = 0;
    let routeLoadCount = 0;
    const seenMethods: string[] = [];

    const modules: RouteModuleRegistry = {
      layouts: {
        'routes/_layout': {
          default: () => null,
          loader: () => {
            layoutLoadCount += 1;
            return { layoutCount: layoutLoadCount };
          },
        },
      },
      routes: {
        'routes/users/[id]': {
          default: () => null,
          validateSearch: (raw) => ({
            mode: typeof raw['mode'] === 'string' ? raw['mode'] : 'std',
          }),
          loader: () => {
            routeLoadCount += 1;
            return { routeCount: routeLoadCount };
          },
          action: async ({
            request,
            params,
            search,
            context,
          }: ActionArgs<Readonly<Record<string, string>>, unknown>) => {
            seenMethods.push(request.method);
            const ct = request.headers.get('content-type') ?? '';
            if (ct.includes('application/x-www-form-urlencoded')) {
              const fd = await request.formData();
              return {
                kind: 'urlencoded',
                name: fd.get('name'),
                id: params['id'],
                search,
                cookie: context.headers.get('cookie'),
              };
            }
            if (ct.includes('multipart/form-data')) {
              const fd = await request.formData();
              const uploaded = fd.get('avatar');
              return {
                kind: 'multipart',
                isFile: uploaded instanceof File,
                fileName: uploaded instanceof File ? uploaded.name : null,
                fileText: uploaded instanceof File ? await uploaded.text() : null,
              };
            }
            if (ct.includes('application/json')) {
              const json = (await request.json()) as { title: string };
              return { kind: 'json', method: request.method, title: json.title };
            }
            return { kind: 'other', method: request.method };
          },
        },
      },
    };

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules,
      clientManifest: CLIENT_MANIFEST,
      base: '/',
      render: (input: ServerRenderInput) =>
        new Response(
          JSON.stringify({
            status: input.status,
            loaderData: input.loaderData,
            actionData: input.actionData,
          }),
          { status: input.status, headers: { 'content-type': 'text/html; charset=utf-8' } },
        ),
    });

    // 1. URL-encoded POST
    const formBody = new URLSearchParams({ name: 'Ada' });
    const postRes = await handler(
      new Request('https://example.com/users/42?mode=edit', {
        method: 'POST',
        headers: {
          origin: 'https://example.com',
          'content-type': 'application/x-www-form-urlencoded',
          cookie: 'session=abc',
        },
        body: formBody,
      }),
    );
    expect(postRes.status).toBe(200);
    expect(postRes.headers.get('content-type')).toContain('text/html');
    const postJson = (await postRes.json()) as {
      loaderData: Record<string, unknown>;
      actionData: unknown;
    };
    expect(postJson.actionData).toEqual({
      kind: 'urlencoded',
      name: 'Ada',
      id: '42',
      search: { mode: 'edit' },
      cookie: 'session=abc',
    });
    expect(postJson.loaderData).toEqual({
      'routes/_layout': { layoutCount: 1 },
      'routes/users/[id]': { routeCount: 1 },
    });

    // 2. Multipart File upload preserves File instance
    const multipart = new FormData();
    multipart.set('avatar', new File(['hello-bytes'], 'avatar.txt', { type: 'text/plain' }));
    const mpRes = await handler(
      new Request('https://example.com/users/42', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
        body: multipart,
      }),
    );
    expect(mpRes.status).toBe(200);
    const mpJson = (await mpRes.json()) as { actionData: unknown };
    expect(mpJson.actionData).toEqual({
      kind: 'multipart',
      isFile: true,
      fileName: 'avatar.txt',
      fileText: 'hello-bytes',
    });

    // 3. PUT / PATCH / DELETE with JSON body
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const res = await handler(
        new Request('https://example.com/users/42', {
          method,
          headers: { origin: 'https://example.com', 'content-type': 'application/json' },
          body: JSON.stringify({ title: `msg-${method}` }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { actionData: unknown };
      expect(body.actionData).toEqual({ kind: 'json', method, title: `msg-${method}` });
    }
    expect(seenMethods).toEqual(['POST', 'POST', 'PUT', 'PATCH', 'DELETE']);
  });

  it('returns 404 for unmatched routes and 405 with accurate Allow header for unsupported methods', async () => {
    const modules: RouteModuleRegistry = {
      layouts: { 'routes/_layout': { default: () => null } },
      routes: {
        'routes/read-only': { default: () => null },
        'routes/index': {
          default: () => null,
          action: () => ({ ok: true }),
        },
      },
      notFounds: { 'routes/_not-found': { default: () => null } },
    };

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules,
      clientManifest: CLIENT_MANIFEST,
      base: '/',
      render: (input) => new Response(`status:${String(input.status)}`, { status: input.status }),
    });

    // Unmatched route on POST -> 404 (not 405)
    const nfRes = await handler(
      new Request('https://example.com/does-not-exist', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    expect(nfRes.status).toBe(404);

    // Matched route without action on POST -> 405 with Allow: GET, HEAD
    const roRes = await handler(
      new Request('https://example.com/read-only', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    expect(roRes.status).toBe(405);
    expect(roRes.headers.get('allow')).toBe('GET, HEAD');

    // Matched route with action on unsupported OPTIONS -> 405 with full Allow
    const optRes = await handler(new Request('https://example.com/', { method: 'OPTIONS' }));
    expect(optRes.status).toBe(405);
    expect(optRes.headers.get('allow')).toBe('GET, HEAD, POST, PUT, PATCH, DELETE');
  });

  it('renders HTML with preserved 400/422 status and revalidated loaders on explicit validation Response.json', async () => {
    let loaderCalls = 0;
    const modules: RouteModuleRegistry = {
      layouts: { 'routes/_layout': { default: () => null } },
      routes: {
        'routes/index': {
          default: () => null,
          loader: () => {
            loaderCalls += 1;
            return { items: ['a', 'b'], calls: loaderCalls };
          },
          action: () => Response.json({ errors: { email: 'Invalid' } }, { status: 422 }),
        },
      },
    };

    const renderSpy = vi.fn(
      (input: ServerRenderInput) =>
        new Response(
          JSON.stringify({
            status: input.status,
            actionData: input.actionData,
            loaderData: input.loaderData,
          }),
          { status: input.status, headers: { 'content-type': 'text/html; charset=utf-8' } },
        ),
    );

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules,
      clientManifest: CLIENT_MANIFEST,
      base: '/',
      render: renderSpy,
    });

    const res = await handler(
      new Request('https://example.com/', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    expect(res.status).toBe(422);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = (await res.json()) as {
      status: number;
      actionData: unknown;
      loaderData: Record<string, unknown>;
    };
    expect(body.status).toBe(422);
    expect(body.actionData).toEqual({ errors: { email: 'Invalid' } });
    expect(body.loaderData).toEqual({ 'routes/index': { items: ['a', 'b'], calls: 1 } });
  });

  it('preserves PRG redirects and skips loader revalidation on 404 or uncaught action errors', async () => {
    let loaderCalls = 0;
    const actionSpy = vi.fn();

    const modules: RouteModuleRegistry = {
      layouts: { 'routes/_layout': { default: () => null } },
      errors: { 'routes/_error': { default: () => null } },
      notFounds: { 'routes/_not-found': { default: () => null } },
      routes: {
        'routes/index': {
          default: () => null,
          loader: () => {
            loaderCalls += 1;
            return { loaded: true };
          },
          action: () => redirect('/done', 303),
        },
        'routes/users/[id]': {
          default: () => null,
          loader: () => {
            loaderCalls += 1;
            return { loaded: true };
          },
          action: ({ params }: ActionArgs) => {
            if (params['id'] === '404') {
              return new Response(null, { status: 404 });
            }
            throw new Error('ActionBoom');
          },
        },
        'routes/read-only': {
          default: () => null,
          loader: () => ({ ok: true }),
          action: actionSpy,
        },
      },
    };

    const handler = createFrankenKitHandler(
      {
        manifest: MANIFEST,
        modules,
        clientManifest: CLIENT_MANIFEST,
        base: '/',
        render: (input) =>
          new Response(
            `status:${String(input.status)}|actionData:${String(input.actionData)}|err:${input.error instanceof Error ? input.error.message : ''}`,
            { status: input.status },
          ),
      },
      { mode: 'development' },
    );

    // Redirect skips render & loader revalidation
    const redirRes = await handler(
      new Request('https://example.com/', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    expect(redirRes.status).toBe(303);
    expect(redirRes.headers.get('location')).toBe('/done');
    expect(loaderCalls).toBe(0);

    // 404 action skips loader revalidation
    const nfRes = await handler(
      new Request('https://example.com/users/404', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    expect(nfRes.status).toBe(404);
    expect(loaderCalls).toBe(0);

    // Uncaught error skips loader revalidation and clears actionData
    const errRes = await handler(
      new Request('https://example.com/users/500', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    expect(errRes.status).toBe(500);
    expect(await errRes.text()).toBe('status:500|actionData:undefined|err:ActionBoom');
    expect(loaderCalls).toBe(0);

    // Ordinary GET and HEAD do not invoke action
    const getRes = await handler(new Request('https://example.com/read-only', { method: 'GET' }));
    const headRes = await handler(new Request('https://example.com/read-only', { method: 'HEAD' }));
    expect(getRes.status).toBe(200);
    expect(headRes.status).toBe(200);
    expect(actionSpy).not.toHaveBeenCalled();
  });

  it('handles enhanced __frankenkit/data mutations, header forwarding (Set-Cookie), revalidation, and errors', async () => {
    let layoutLoadCount = 0;
    let routeLoadCount = 0;

    const modules: RouteModuleRegistry = {
      layouts: {
        'routes/_layout': {
          default: () => null,
          loader: () => {
            layoutLoadCount += 1;
            return { layoutCount: layoutLoadCount };
          },
        },
      },
      routes: {
        'routes/users/[id]': {
          default: () => null,
          validateSearch: (raw) => ({ tab: typeof raw['tab'] === 'string' ? raw['tab'] : 'main' }),
          loader: () => {
            routeLoadCount += 1;
            return { routeCount: routeLoadCount };
          },
          action: async ({ request, params }: ActionArgs) => {
            const fd = await request.formData();
            const mode = fd.get('mode');
            if (mode === 'validate') {
              return Response.json(
                { errors: { name: 'Too short' } },
                {
                  status: 422,
                  headers: {
                    'set-cookie': 'flash=err; Path=/',
                    'x-custom-header': 'preserved',
                  },
                },
              );
            }
            if (mode === 'redirect') {
              return redirect('/app/done', 302);
            }
            if (mode === 'not-found') {
              return new Response(null, { status: 404 });
            }
            if (mode === 'boom') {
              throw new Error('DataActionBoom');
            }
            if (mode === 'unauthorized') {
              return Response.json({ message: 'Denied' }, { status: 401 });
            }
            return { saved: fd.get('name'), id: params['id'], method: request.method };
          },
        },
        'routes/read-only': {
          default: () => null,
        },
      },
    };

    const handler = createFrankenKitHandler(
      {
        manifest: MANIFEST,
        modules,
        clientManifest: CLIENT_MANIFEST,
        base: '/app',
        render: (input) =>
          new Response(`HTML:${String(input.status)}`, {
            status: input.status,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      },
      { mode: 'development' },
    );

    // 1. Native POST validation preserves Set-Cookie + custom headers
    const nativeValRes = await handler(
      new Request('https://example.com/app/users/7', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
        body: new URLSearchParams({ mode: 'validate' }),
      }),
    );
    expect(nativeValRes.status).toBe(422);
    expect(nativeValRes.headers.get('set-cookie')).toContain('flash=err');
    expect(nativeValRes.headers.get('x-custom-header')).toBe('preserved');

    // 2. Enhanced __frankenkit/data POST, PUT, PATCH, DELETE succeed and revalidate active loaders
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await handler(
        new Request(
          'https://example.com/app/__frankenkit/data?url=%2Fapp%2Fusers%2F7%3Ftab%3Dbio',
          {
            method,
            headers: { origin: 'https://example.com' },
            body: new URLSearchParams({ name: 'Ada' }),
          },
        ),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        actionData: { saved: 'Ada', id: '7', method },
        loaderData: {
          'routes/_layout': { layoutCount: layoutLoadCount },
          'routes/users/[id]': { routeCount: routeLoadCount },
        },
        search: { tab: 'bio' },
      });
    }

    // 3. Enhanced 422 validation revalidates loaders and preserves Set-Cookie
    const prevLayoutCalls = layoutLoadCount;
    const dataValRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fusers%2F7', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
        body: new URLSearchParams({ mode: 'validate' }),
      }),
    );
    expect(dataValRes.status).toBe(422);
    expect(dataValRes.headers.get('set-cookie')).toContain('flash=err');
    expect(layoutLoadCount).toBe(prevLayoutCalls + 1);
    expect(await dataValRes.json()).toEqual({
      actionData: { errors: { name: 'Too short' } },
      loaderData: {
        'routes/_layout': { layoutCount: layoutLoadCount },
        'routes/users/[id]': { routeCount: routeLoadCount },
      },
      search: { tab: 'main' },
    });

    // 4. Enhanced redirect descriptor
    const redirRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fusers%2F7', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
        body: new URLSearchParams({ mode: 'redirect' }),
      }),
    );
    expect(redirRes.status).toBe(200);
    expect(await redirRes.json()).toEqual({
      __frankenkitRedirect: true,
      location: '/app/done',
      status: 302,
    });

    // 5. Enhanced 404, 401 non-validation Response, and uncaught error do NOT revalidate loaders
    const callsBeforeErrors = layoutLoadCount;
    const nfRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fusers%2F7', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
        body: new URLSearchParams({ mode: 'not-found' }),
      }),
    );
    expect(nfRes.status).toBe(404);
    expect(await nfRes.json()).toEqual({ __frankenkitNotFound: true, status: 404 });

    const unauthRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fusers%2F7', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
        body: new URLSearchParams({ mode: 'unauthorized' }),
      }),
    );
    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.json()).toEqual({
      __frankenkitError: true,
      message: 'HTTP 401',
      status: 401,
    });

    const boomRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fusers%2F7', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
        body: new URLSearchParams({ mode: 'boom' }),
      }),
    );
    expect(boomRes.status).toBe(500);
    expect(await boomRes.json()).toEqual({
      __frankenkitError: true,
      message: 'DataActionBoom',
      status: 500,
    });
    expect(layoutLoadCount).toBe(callsBeforeErrors);

    // 6. Missing action on __frankenkit/data -> 405 Allow: GET, HEAD; OPTIONS -> 405 full Allow
    const noActionRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fread-only', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    expect(noActionRes.status).toBe(405);
    expect(noActionRes.headers.get('allow')).toBe('GET, HEAD');

    const optRes = await handler(
      new Request('https://example.com/app/__frankenkit/data?url=%2Fapp%2Fusers%2F7', {
        method: 'OPTIONS',
      }),
    );
    expect(optRes.status).toBe(405);
    expect(optRes.headers.get('allow')).toBe('GET, HEAD, POST, PUT, PATCH, DELETE');
  });

  it('rejects non-JSON-serializable actionData (functions, symbols, class instances) on __frankenkit/data', async () => {
    class CustomModel {
      readonly id = 1;
    }

    const cases: Array<{ name: string; value: unknown }> = [
      { name: 'function', value: { handler: () => true } },
      { name: 'symbol', value: { tag: Symbol('x') } },
      { name: 'class instance', value: { model: new CustomModel() } },
    ];

    for (const testCase of cases) {
      const manifest: RouteManifest = {
        routes: [
          {
            id: 'routes/act',
            path: '/act',
            file: 'act.tsx',
            segments: [{ kind: 'static', value: 'act' }],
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
          'routes/act': () =>
            Promise.resolve({
              default: () => null,
              action: () => testCase.value,
            }),
        },
      };
      const devHandler = createFrankenKitHandler(
        {
          manifest,
          modules,
          render: () => new Response('ok'),
        },
        { mode: 'development' },
      );

      const devRes = await devHandler(
        new Request('https://example.com/__frankenkit/data?url=%2Fact', {
          method: 'POST',
          headers: { origin: 'https://example.com' },
        }),
      );
      expect(devRes.status, `dev ${testCase.name}`).toBe(500);
      const devBody = (await devRes.json()) as {
        __frankenkitError?: boolean;
        message?: string;
        status?: number;
      };
      expect(devBody.__frankenkitError).toBe(true);
      expect(devBody.status).toBe(500);
      expect(devBody.message).toContain('actionData');

      const prodHandler = createFrankenKitHandler(
        {
          manifest,
          modules,
          render: () => new Response('ok'),
        },
        { mode: 'production' },
      );

      const prodRes = await prodHandler(
        new Request('https://example.com/__frankenkit/data?url=%2Fact', {
          method: 'POST',
          headers: { origin: 'https://example.com' },
        }),
      );
      expect(prodRes.status, `prod ${testCase.name}`).toBe(500);
      expect(await prodRes.json()).toEqual({
        __frankenkitError: true,
        message: 'Internal Server Error',
        status: 500,
      });
    }
  });
});
