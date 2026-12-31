import type { RouteManifest, RouteModuleRegistry } from '@frankenkit/router';
import {
  createFrankenKitHandler,
  type FrankenKitServerBuild,
  type ClientAssetManifest,
} from '@frankenkit/server';
import { Suspense, use, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  createFrankenKitServerRenderer,
  parseHydrationData,
  renderFrankenKitToStream,
  serializeHydrationData,
} from './index.js';

const TEST_MANIFEST: RouteManifest = {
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
  notFounds: [],
};

const TEST_CLIENT_MANIFEST: ClientAssetManifest = {
  entryScript: '/app/assets/entry.js',
  entryStyles: ['/app/assets/entry.css', '/app/assets/entry.css'],
  routes: {
    'routes/users/[id]': {
      js: ['/app/assets/user.js'],
      css: ['/app/assets/user.css', 'javascript:alert(1)'],
      preloads: ['/app/assets/user.js', '/app/assets/layout.js'],
    },
  },
};

describe('@frankenkit/react/server', () => {
  it('serializes hydration data safely, escapes adversarial inputs, and rejects unsupported values', () => {
    const escaped = serializeHydrationData({
      initialUrl: '/app/users/1',
      routeId: 'routes/users/[id]',
      params: { id: '</script><script>alert(1)</script>&\u2028\u2029' },
      statusCode: 200,
      base: '/app',
    });

    expect(escaped).not.toContain('</script>');
    expect(escaped).not.toContain('<');
    expect(escaped).not.toContain('>');
    expect(escaped).not.toContain('&');
    expect(escaped).not.toContain('\u2028');
    expect(escaped).not.toContain('\u2029');

    const roundTrip = parseHydrationData(escaped);
    expect(roundTrip.params['id']).toBe('</script><script>alert(1)</script>&\u2028\u2029');

    expect(() =>
      serializeHydrationData({
        initialUrl: '/',
        routeId: null,
        params: { bad: (() => {}) as unknown as string },
        statusCode: 200,
        base: '/',
      }),
    ).toThrow('param "bad" must be a string');

    expect(() => parseHydrationData('{"broken":')).toThrow('Failed to parse');
  });

  it('renders document shell, deduplicated assets, and safe URLs through createFrankenKitHandler', async () => {
    const modules: RouteModuleRegistry = {
      routes: {
        'routes/index': { default: () => <h1>Home</h1> },
        'routes/users/[id]': {
          default: ({ params }) => <h1 data-user={params['id']}>User:{params['id']}</h1>,
        },
      },
      layouts: {
        'routes/_layout': {
          default: () => <div data-layout="root">LayoutContent</div>,
        },
      },
    };

    const build: FrankenKitServerBuild = {
      manifest: TEST_MANIFEST,
      modules,
      clientManifest: TEST_CLIENT_MANIFEST,
      base: '/app/',
      render: createFrankenKitServerRenderer({
        manifest: TEST_MANIFEST,
        title: 'FrankenKit SSR App',
        meta: [
          { name: 'description', content: 'First' },
          { name: 'description', content: 'DuplicateIgnored' },
        ],
      }),
    };

    const handler = createFrankenKitHandler(build);
    const res = await handler(new Request('https://example.com/app/users/ada?tab=bio'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');

    const html = await res.text();
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<title>FrankenKit SSR App</title>');
    expect(html).toContain('content="First"');
    expect(html).not.toContain('DuplicateIgnored');
    expect(html).toContain('href="/app/assets/entry.css"');
    expect(html).toContain('href="/app/assets/user.css"');
    expect(html).not.toContain('javascript:alert(1)');
    expect(html).toContain('rel="modulepreload" href="/app/assets/entry.js"');
    expect(html).toContain('src="/app/assets/entry.js"');
    expect(html).toContain('id="__FRANKENKIT_DATA__"');
    expect(html).toContain('LayoutContent');
  });

  it('streams progressively on onShellReady and waits for Suspense in awaitAllReady mode', async () => {
    let resolveDeferred!: (val: string) => void;
    const deferredPromise = new Promise<string>((r) => {
      resolveDeferred = r;
    });

    function DeferredChild(): ReactElement {
      const value = use(deferredPromise);
      return <span data-deferred>{value}</span>;
    }

    function Page(): ReactElement {
      return (
        <div>
          <span>ShellReady</span>
          <Suspense fallback={<span>Loading...</span>}>
            <DeferredChild />
          </Suspense>
        </div>
      );
    }

    const baseInput = {
      url: new URL('https://example.com/'),
      pathname: '/',
      match: {
        pathname: '/',
        route: TEST_MANIFEST.routes[0],
        params: {},
        layoutIds: [],
        errorId: undefined,
        notFoundRoute: undefined,
        isNotFound: false,
      },
      modules: {
        layouts: {},
        leaf: Page,
        errors: {},
        notFound: undefined,
      },
      status: 200,
      clientManifest: TEST_CLIENT_MANIFEST,
      base: '/',
    };

    // Progressive mode resolves Response BEFORE deferredPromise resolves
    const progRes = await renderFrankenKitToStream({
      ...baseInput,
      request: new Request('https://example.com/'),
    });
    expect(progRes.status).toBe(200);
    const reader = progRes.body?.getReader();
    expect(reader).toBeDefined();
    const decoder = new TextDecoder();
    const firstChunk = await reader?.read();
    const firstHtml = decoder.decode(firstChunk?.value);
    expect(firstHtml).toContain('ShellReady');
    expect(firstHtml).toContain('Loading...');

    resolveDeferred('DeferredLoaded');
    let restHtml = '';
    while (reader) {
      const next = await reader.read();
      if (next.done) break;
      restHtml += decoder.decode(next.value);
    }
    expect(restHtml).toContain('DeferredLoaded');

    // Completed-render mode waits for allReady
    let resolveCrawler!: (val: string) => void;
    const crawlerPromise = new Promise<string>((r) => {
      resolveCrawler = r;
    });
    function CrawlerChild(): ReactElement {
      return <span>{use(crawlerPromise)}</span>;
    }
    function CrawlerPage(): ReactElement {
      return (
        <Suspense fallback={<span>Wait</span>}>
          <CrawlerChild />
        </Suspense>
      );
    }

    let crawlerResolved = false;
    const crawlerResPromise = renderFrankenKitToStream(
      {
        ...baseInput,
        request: new Request('https://example.com/'),
        modules: { ...baseInput.modules, leaf: CrawlerPage },
      },
      { awaitAllReady: true },
    ).then((res) => {
      crawlerResolved = true;
      return res;
    });

    await Promise.resolve();
    expect(crawlerResolved).toBe(false);
    resolveCrawler('CrawlerReady');
    const crawlerRes = await crawlerResPromise;
    expect(await crawlerRes.text()).toContain('CrawlerReady');
  });

  it('handles shell errors with 500, logs post-shell errors, and aborts cleanly on disconnect', async () => {
    const onError = vi.fn();
    const modules: RouteModuleRegistry = {
      routes: {
        'routes/index': {
          default: () => <div>Ok</div>,
        },
      },
      layouts: {
        'routes/_layout': {
          default: () => {
            throw new Error('ShellBoom');
          },
        },
      },
      errors: {
        'routes/_error': {
          default: ({ error }) => (
            <div data-err>{error instanceof Error ? error.message : 'err'}</div>
          ),
        },
      },
    };

    const handler = createFrankenKitHandler(
      {
        manifest: TEST_MANIFEST,
        modules,
        clientManifest: TEST_CLIENT_MANIFEST,
        base: '/',
        render: createFrankenKitServerRenderer({ manifest: TEST_MANIFEST, onError }),
      },
      { mode: 'development' },
    );

    const errRes = await handler(new Request('https://example.com/'));
    expect(errRes.status).toBe(500);
    expect(await errRes.text()).toContain('ShellBoom');
  });

  it('logs post-shell errors via onError after shell has flushed', async () => {
    const onError = vi.fn();
    let rejectDeferred!: (err: Error) => void;
    const failingDeferred = new Promise<string>((_res, rej) => {
      rejectDeferred = rej;
    });
    function PostShellFail(): ReactElement {
      return <span>{use(failingDeferred)}</span>;
    }
    function PostShellPage(): ReactElement {
      return (
        <div>
          <span>ShellOk</span>
          <Suspense fallback={<span>Loading</span>}>
            <PostShellFail />
          </Suspense>
        </div>
      );
    }

    const postShellRes = await renderFrankenKitToStream(
      {
        request: new Request('https://example.com/'),
        url: new URL('https://example.com/'),
        pathname: '/',
        match: {
          pathname: '/',
          route: TEST_MANIFEST.routes[0],
          params: {},
          layoutIds: [],
          errorId: undefined,
          notFoundRoute: undefined,
          isNotFound: false,
        },
        modules: { layouts: {}, leaf: PostShellPage, errors: {}, notFound: undefined },
        status: 200,
        clientManifest: TEST_CLIENT_MANIFEST,
        base: '/',
      },
      { onError },
    );
    expect(postShellRes.status).toBe(200);
    rejectDeferred(new Error('PostShellBoom'));
    await postShellRes.text();
    expect(onError).toHaveBeenCalled();
  });

  it('aborts cleanly before start and mid-stream on disconnect', async () => {
    // Pre-aborted request rejects before starting React render
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      renderFrankenKitToStream({
        request: new Request('https://example.com/', { signal: preAborted.signal }),
        url: new URL('https://example.com/'),
        pathname: '/',
        match: {
          pathname: '/',
          route: TEST_MANIFEST.routes[0],
          params: {},
          layoutIds: [],
          errorId: undefined,
          notFoundRoute: undefined,
          isNotFound: false,
        },
        modules: { layouts: {}, leaf: () => <div>Hi</div>, errors: {}, notFound: undefined },
        status: 200,
        clientManifest: TEST_CLIENT_MANIFEST,
        base: '/',
      }),
    ).rejects.toThrow('aborted');

    // Mid-stream abort cancels remaining render work
    const midController = new AbortController();
    function PendingChild(): ReactElement {
      return <span>{use(new Promise<string>(() => {}))}</span>;
    }
    function PendingPage(): ReactElement {
      return (
        <Suspense fallback={<span>PendingShell</span>}>
          <PendingChild />
        </Suspense>
      );
    }
    const midRes = await renderFrankenKitToStream({
      request: new Request('https://example.com/', { signal: midController.signal }),
      url: new URL('https://example.com/'),
      pathname: '/',
      match: {
        pathname: '/',
        route: TEST_MANIFEST.routes[0],
        params: {},
        layoutIds: [],
        errorId: undefined,
        notFoundRoute: undefined,
        isNotFound: false,
      },
      modules: { layouts: {}, leaf: PendingPage, errors: {}, notFound: undefined },
      status: 200,
      clientManifest: TEST_CLIENT_MANIFEST,
      base: '/',
    });
    midController.abort();
    await expect(midRes.text()).rejects.toThrow('aborted');
  });

  it('serializes loaderData and search into hydration data and rejects non-JSON values', () => {
    const serialized = serializeHydrationData({
      initialUrl: '/users/1?tab=bio',
      routeId: 'routes/users/[id]',
      params: { id: '1' },
      statusCode: 200,
      base: '/',
      loaderData: { 'routes/users/[id]': { name: 'Ada' } },
      search: { tab: 'bio' },
    });
    const parsed = parseHydrationData(serialized);
    expect(parsed.loaderData).toEqual({ 'routes/users/[id]': { name: 'Ada' } });
    expect(parsed.search).toEqual({ tab: 'bio' });

    expect(() =>
      serializeHydrationData({
        initialUrl: '/',
        routeId: 'routes/index',
        params: {},
        statusCode: 200,
        base: '/',
        loaderData: { 'routes/index': { fn: () => 'bad' } },
      }),
    ).toThrow(/Non-JSON-serializable/);

    class CustomClass {
      readonly tag = 'custom';
    }
    expect(() =>
      serializeHydrationData({
        initialUrl: '/',
        routeId: 'routes/index',
        params: {},
        statusCode: 200,
        base: '/',
        loaderData: { 'routes/index': new CustomClass() },
      }),
    ).toThrow(/class instance/i);
  });

  it('renders actionData into SSR HTML and #__FRANKENKIT_DATA__ for native form submissions', async () => {
    const handler = createFrankenKitHandler({
      manifest: TEST_MANIFEST,
      modules: {
        routes: {
          'routes/index': {
            default: ({ actionData }: { readonly actionData?: { readonly saved?: string } }) => (
              <div data-testid="action-out">{actionData?.saved ?? 'none'}</div>
            ),
            action: () => ({ saved: 'SavedFromPost' }),
          },
        },
      },
      clientManifest: TEST_CLIENT_MANIFEST,
      base: '/',
      render: createFrankenKitServerRenderer({ manifest: TEST_MANIFEST }),
    });

    const res = await handler(
      new Request('https://example.com/', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('SavedFromPost');
    const match = html.match(/<script id="__FRANKENKIT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    expect(match?.[1]).toBeDefined();
    const parsed = parseHydrationData(match?.[1] ?? '');
    expect(parsed.actionData).toEqual({ saved: 'SavedFromPost' });
  });

  it('sanitizes 5xx errors in ServerErrorFallback and _error.tsx in production while keeping #__FRANKENKIT_DATA__ clean', async () => {
    const secretErr = 'postgres://admin:secret@10.0.0.1/db at /Users/internal/db.ts:12';
    const modules: RouteModuleRegistry = {
      layouts: {
        'routes/_layout': {
          default: () => <Outlet />,
        },
      },
      routes: {
        'routes/index': {
          default: () => {
            throw new Error(secretErr);
          },
        },
      },
    };

    const prodHandler = createFrankenKitHandler({
      manifest: TEST_MANIFEST,
      modules,
      clientManifest: TEST_CLIENT_MANIFEST,
      base: '/',
      mode: 'production',
      render: createFrankenKitServerRenderer({ manifest: TEST_MANIFEST }),
    });

    const prodRes = await prodHandler(new Request('https://example.com/'));
    expect(prodRes.status).toBe(500);
    const prodHtml = await prodRes.text();
    expect(prodHtml).toContain('Internal Server Error');
    expect(prodHtml).not.toContain('postgres://');
    expect(prodHtml).not.toContain('/Users/internal');

    const match = prodHtml.match(/<script id="__FRANKENKIT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    const hydration = parseHydrationData(match?.[1] ?? '');
    expect(hydration.statusCode).toBe(500);
    expect(JSON.stringify(hydration)).not.toContain('postgres://');
  });

  it('sanitizes 502 and 503 errors in direct renderFrankenKitToStream() calls when isProduction is true', async () => {
    const sensitiveError = new Error(
      'postgres://admin:secret@10.0.0.1/db at /Users/internal/db.ts:99',
    );
    for (const status of [502, 503] as const) {
      const res = await renderFrankenKitToStream(
        {
          request: new Request('https://example.com/'),
          url: new URL('https://example.com/'),
          pathname: '/',
          match: {
            route: TEST_MANIFEST.routes[0],
            params: {},
            layoutIds: ['routes/_layout'],
            errorId: undefined,
            notFoundRoute: undefined,
            isNotFound: false,
          },
          modules: {
            layouts: { 'routes/_layout': () => <Outlet /> },
            leaf: () => <div>Never</div>,
            errors: {},
            notFound: undefined,
          },
          status,
          clientManifest: TEST_CLIENT_MANIFEST,
          base: '/',
          isProduction: true,
          error: sensitiveError,
        },
        { manifest: TEST_MANIFEST },
      );

      expect(res.status).toBe(status);
      const html = await res.text();
      expect(html).toContain('Internal Server Error');
      expect(html).not.toContain('postgres://');
      expect(html).not.toContain('/Users/internal');
      expect(html).not.toContain(sensitiveError.stack ?? 'stack');
    }
  });
});
