// @vitest-environment jsdom
import { act, StrictMode, useEffect, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FrankenKitRouter,
  createRouter,
  Form,
  href,
  Link,
  Outlet,
  parseLocationString,
  useActionData,
  useLoaderData,
  useLocation,
  useNavigate,
  useNavigation,
  useParams,
  useRouteLoaderData,
  useSearch,
  useSubmit,
  type FrankenKitDataResponse,
  type ErrorBoundaryProps,
  type HistoryAdapter,
  type RouteDefinition,
  type RouteManifest,
  type RouteModule,
  type RouteModuleRegistry,
  type RouterLocation,
  type SubmitDataInit,
} from './index.js';

// Enable React 19 act() environment in jsdom
(globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;

function makeRoute(
  id: string,
  segments: RouteDefinition['segments'],
  options?: {
    readonly layoutIds?: readonly string[];
    readonly errorId?: string;
    readonly notFoundId?: string;
    readonly isIndex?: boolean;
  },
): RouteDefinition {
  const path =
    segments.length === 0
      ? '/'
      : `/${segments
          .map((s) =>
            s.kind === 'static' ? s.value : s.kind === 'dynamic' ? `:${s.name}` : `*${s.name}`,
          )
          .join('/')}`;
  const paramNames = segments
    .filter((s) => s.kind !== 'static')
    .map((s) => (s.kind === 'static' ? '' : s.name));

  return {
    id,
    path,
    file: `${id.replace(/^routes\//, '')}.tsx`,
    segments,
    paramNames,
    parentId: options?.layoutIds?.[options.layoutIds.length - 1],
    layoutIds: options?.layoutIds ?? [],
    errorId: options?.errorId,
    notFoundId: options?.notFoundId,
    isIndex: options?.isIndex ?? segments.length === 0,
  };
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  if (root) {
    const activeRoot = root;
    root = undefined;
    act(() => {
      activeRoot.unmount();
    });
  }
  container?.remove();
  container = undefined;
  vi.restoreAllMocks();
});

function renderApp(element: ReactElement): HTMLDivElement {
  if (!container) {
    throw new Error('Test container missing');
  }
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
  return container;
}

describe('@frankenkit/router runtime (Phase 3.2)', () => {
  it('interpolates parameters and preserves query/hash in href()', () => {
    expect(href('/')).toBe('/');
    expect(href('about')).toBe('/about');
    expect(href('about?tab=1#top')).toBe('/about?tab=1#top');
    expect(href('https://example.com/a')).toBe('https://example.com/a');
    expect(href('/users/[userId]', { userId: 'ada lovelace' })).toBe('/users/ada%20lovelace');
    expect(href('/docs/[...slug]?tab=api#install', { slug: 'guide/quick start' })).toBe(
      '/docs/guide/quick%20start?tab=api#install',
    );
    expect(() => href('/users/[userId]')).toThrow('Missing required route parameter "userId"');
  });

  it('initializes on root, static, dynamic, catch-all, unknown routes and preserves query/hash', () => {
    const manifest: RouteManifest = {
      routes: [
        makeRoute('routes/index', []),
        makeRoute('routes/about', [{ kind: 'static', value: 'about' }]),
        makeRoute('routes/users/[userId]', [
          { kind: 'static', value: 'users' },
          { kind: 'dynamic', name: 'userId' },
        ]),
        makeRoute('routes/docs/[...slug]', [
          { kind: 'static', value: 'docs' },
          { kind: 'catch-all', name: 'slug' },
        ]),
      ],
      layouts: [],
      errors: [],
      notFounds: [],
    };

    function HomePage(): ReactElement {
      return <h1>Home</h1>;
    }
    function AboutPage(): ReactElement {
      const loc = useLocation();
      return (
        <div data-testid="about">
          About:{loc.pathname}
          {loc.search}
          {loc.hash}
        </div>
      );
    }
    function UserPage(): ReactElement {
      const params = useParams();
      return <div data-testid="user">User:{params['userId']}</div>;
    }
    function DocsPage(): ReactElement {
      const params = useParams();
      return <div data-testid="docs">Docs:{params['slug']}</div>;
    }

    const modules: RouteModuleRegistry = {
      routes: {
        'routes/index': { default: HomePage },
        'routes/about': { default: AboutPage },
        'routes/users/[userId]': { default: UserPage },
        'routes/docs/[...slug]': { default: DocsPage },
      },
    };

    // Root
    const c1 = renderApp(<FrankenKitRouter manifest={manifest} modules={modules} initialUrl="/" />);
    expect(c1.textContent).toBe('Home');
    act(() => {
      root?.unmount();
      root = undefined;
    });

    // Static with query + hash
    const c2 = renderApp(
      <FrankenKitRouter manifest={manifest} modules={modules} initialUrl="/about?tab=team#bio" />,
    );
    expect(c2.textContent).toBe('About:/about?tab=team#bio');
    act(() => {
      root?.unmount();
      root = undefined;
    });

    // Dynamic encoded
    const c3 = renderApp(
      <FrankenKitRouter manifest={manifest} modules={modules} initialUrl="/users/ada%20lovelace" />,
    );
    expect(c3.textContent).toBe('User:ada lovelace');
    act(() => {
      root?.unmount();
      root = undefined;
    });

    // Catch-all
    const c4 = renderApp(
      <FrankenKitRouter manifest={manifest} modules={modules} initialUrl="/docs/a/b/c" />,
    );
    expect(c4.textContent).toBe('Docs:a/b/c');
    act(() => {
      root?.unmount();
      root = undefined;
    });

    // Unknown fallback
    const c5 = renderApp(
      <FrankenKitRouter manifest={manifest} modules={modules} initialUrl="/missing-page" />,
    );
    expect(c5.textContent).toContain('404');
  });

  it('composes nested layouts, preserves sibling layout state, and isolates sibling route groups', async () => {
    const events: string[] = [];

    const manifest: RouteManifest = {
      routes: [
        makeRoute('routes/(marketing)/about', [{ kind: 'static', value: 'about' }], {
          layoutIds: ['routes/_layout', 'routes/(marketing)/_layout'],
        }),
        makeRoute('routes/(dashboard)/settings', [{ kind: 'static', value: 'settings' }], {
          layoutIds: ['routes/_layout', 'routes/(dashboard)/_layout'],
        }),
        makeRoute('routes/(dashboard)/profile', [{ kind: 'static', value: 'profile' }], {
          layoutIds: ['routes/_layout', 'routes/(dashboard)/_layout'],
        }),
        makeRoute(
          'routes/docs/[slug]',
          [
            { kind: 'static', value: 'docs' },
            { kind: 'dynamic', name: 'slug' },
          ],
          {
            layoutIds: ['routes/_layout', 'routes/docs/_layout'],
          },
        ),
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
        {
          id: 'routes/(marketing)/_layout',
          kind: 'layout',
          scopePath: '/',
          dir: '(marketing)',
          file: '(marketing)/_layout.tsx',
          parentLayoutId: 'routes/_layout',
        },
        {
          id: 'routes/(dashboard)/_layout',
          kind: 'layout',
          scopePath: '/',
          dir: '(dashboard)',
          file: '(dashboard)/_layout.tsx',
          parentLayoutId: 'routes/_layout',
        },
        {
          id: 'routes/docs/_layout',
          kind: 'layout',
          scopePath: '/docs',
          dir: 'docs',
          file: 'docs/_layout.tsx',
          parentLayoutId: 'routes/_layout',
        },
      ],
      errors: [],
      notFounds: [],
    };

    function RootLayout(): ReactElement {
      useEffect(() => {
        events.push('mount:root');
        return () => {
          events.push('unmount:root');
        };
      }, []);
      return (
        <div data-testid="root-layout">
          <Outlet />
        </div>
      );
    }

    function MarketingLayout(): ReactElement {
      useEffect(() => {
        events.push('mount:marketing');
        return () => {
          events.push('unmount:marketing');
        };
      }, []);
      return (
        <div data-testid="marketing-layout">
          <span>Marketing|</span>
          <Outlet />
        </div>
      );
    }

    function DashboardLayout(): ReactElement {
      const [count, setCount] = useState(0);
      useEffect(() => {
        events.push('mount:dashboard');
        return () => {
          events.push('unmount:dashboard');
        };
      }, []);
      return (
        <div data-testid="dashboard-layout">
          <button
            type="button"
            data-testid="dash-inc"
            onClick={() => {
              setCount((c) => c + 1);
            }}
          >
            DashCount:{count}
          </button>
          <Outlet />
        </div>
      );
    }

    function DocsLayout(): ReactElement {
      return (
        <div data-testid="docs-layout">
          <span>DocsShell|</span>
          <Outlet />
        </div>
      );
    }

    const router = createRouter({
      manifest,
      initialUrl: '/about',
      modules: {
        layouts: {
          'routes/_layout': { default: RootLayout },
          'routes/(marketing)/_layout': { default: MarketingLayout },
          'routes/(dashboard)/_layout': { default: DashboardLayout },
          'routes/docs/_layout': { default: DocsLayout },
        },
        routes: {
          'routes/(marketing)/about': { default: () => <span>AboutPage</span> },
          'routes/(dashboard)/settings': { default: () => <span>SettingsPage</span> },
          'routes/(dashboard)/profile': { default: () => <span>ProfilePage</span> },
          'routes/docs/[slug]': {
            default: () => {
              const p = useParams();
              return <span>Doc:{p['slug']}</span>;
            },
          },
        },
      },
    });

    const c = renderApp(<FrankenKitRouter router={router} />);
    expect(c.textContent).toBe('Marketing|AboutPage');
    expect(events).toEqual(['mount:marketing', 'mount:root']);

    // Cross-group navigation: root stays mounted, marketing unmounts, dashboard mounts
    await act(async () => {
      await router.navigate('/settings');
    });
    expect(c.textContent).toContain('DashCount:0SettingsPage');
    expect(events).toEqual([
      'mount:marketing',
      'mount:root',
      'unmount:marketing',
      'mount:dashboard',
    ]);

    // Increment dashboard state, then navigate to sibling /profile -> state is preserved!
    const btn = c.querySelector('[data-testid="dash-inc"]');
    expect(btn).not.toBeNull();
    act(() => {
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(c.textContent).toContain('DashCount:1SettingsPage');

    await act(async () => {
      await router.navigate('/profile');
    });
    expect(c.textContent).toContain('DashCount:1ProfilePage');
    expect(events).toEqual([
      'mount:marketing',
      'mount:root',
      'unmount:marketing',
      'mount:dashboard',
    ]);

    // Nested non-group layout
    await act(async () => {
      await router.navigate('/docs/intro');
    });
    expect(c.textContent).toBe('DocsShell|Doc:intro');

    // Global 404 must NOT inherit marketing or dashboard group layouts
    await act(async () => {
      await router.navigate('/nonexistent');
    });
    expect(c.querySelector('[data-testid="marketing-layout"]')).toBeNull();
    expect(c.querySelector('[data-testid="dashboard-layout"]')).toBeNull();
    expect(c.textContent).toContain('404');
  });

  it('handles Link clicks, push vs replace, popstate, external links, modified clicks, and rapid navigation', async () => {
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    const manifest: RouteManifest = {
      routes: [
        makeRoute('routes/index', []),
        makeRoute('routes/about', [{ kind: 'static', value: 'about' }]),
        makeRoute('routes/slow', [{ kind: 'static', value: 'slow' }]),
        makeRoute('routes/fast', [{ kind: 'static', value: 'fast' }]),
      ],
      layouts: [],
      errors: [],
      notFounds: [],
    };

    let resolveSlow: ((mod: RouteModule) => void) | undefined;

    function HomePage(): ReactElement {
      const navigate = useNavigate();
      return (
        <div>
          <Link to="/about?ref=nav#top">AboutLink</Link>
          <Link to="https://external.example.com" data-testid="ext-link">
            Ext
          </Link>
          <Link to="/about" target="_blank" data-testid="blank-link">
            Blank
          </Link>
          <Link to="/about" download="file.txt" data-testid="dl-link">
            Download
          </Link>
          <button
            type="button"
            data-testid="replace-btn"
            onClick={() => {
              void navigate('/about', { replace: true });
            }}
          >
            Replace
          </button>
        </div>
      );
    }

    const router = createRouter({
      manifest,
      modules: {
        routes: {
          'routes/index': { default: HomePage },
          'routes/about': {
            default: () => {
              const loc = useLocation();
              return (
                <div>
                  About:{loc.pathname}
                  {loc.search}
                  {loc.hash}
                </div>
              );
            },
          },
          'routes/slow': () =>
            new Promise<RouteModule>((resolve) => {
              resolveSlow = resolve;
            }),
          'routes/fast': () => Promise.resolve({ default: () => <div>FastPage</div> }),
        },
      },
    });

    const c = renderApp(<FrankenKitRouter router={router} />);

    // External, target="_blank", download, and ctrl+click must NOT be intercepted
    for (const testId of ['ext-link', 'blank-link', 'dl-link']) {
      const el = c.querySelector(`[data-testid="${testId}"]`);
      const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
      act(() => {
        el?.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(false);
    }

    const internalLink = c.querySelector('a[href="/about?ref=nav#top"]');
    const ctrlClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: true,
    });
    act(() => {
      internalLink?.dispatchEvent(ctrlClick);
    });
    expect(ctrlClick.defaultPrevented).toBe(false);

    // Normal left click IS intercepted and pushes history
    const normalClick = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      internalLink?.dispatchEvent(normalClick);
    });
    expect(normalClick.defaultPrevented).toBe(true);
    expect(pushSpy).toHaveBeenCalledWith(null, '', '/about?ref=nav#top');
    expect(c.textContent).toBe('About:/about?ref=nav#top');

    // Browser popstate back to '/'
    act(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(c.querySelector('a[href="/about?ref=nav#top"]')).not.toBeNull();

    // Replace navigation uses replaceState
    const replaceBtn = c.querySelector('[data-testid="replace-btn"]');
    act(() => {
      replaceBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(replaceSpy).toHaveBeenCalledWith(null, '', '/about');

    // Rapid successive navigations: /slow starts, then /fast completes before /slow resolves
    await act(async () => {
      void router.navigate('/slow');
      await router.navigate('/fast');
    });
    expect(c.textContent).toBe('FastPage');

    // Resolving stale /slow navigation must NOT overwrite /fast
    act(() => {
      resolveSlow?.({ default: () => <div>SlowPage</div> });
    });
    expect(c.textContent).toBe('FastPage');
  });

  it('throws useful FrankenKitError when hooks or Outlet/Link are used outside FrankenKitRouter', () => {
    function BadParams(): ReactElement {
      useParams();
      return <div />;
    }
    function BadLocation(): ReactElement {
      useLocation();
      return <div />;
    }
    function BadNavigate(): ReactElement {
      useNavigate();
      return <div />;
    }

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    for (const Bad of [BadParams, BadLocation, BadNavigate]) {
      expect(() => renderApp(<Bad />)).toThrow('must be used inside <FrankenKitRouter>');
      root = undefined;
    }

    expect(consoleSpy).toHaveBeenCalled();
  });

  it('handles route-level _error.tsx, nested error boundaries, scoped _not-found.tsx, and missing modules', async () => {
    const manifest: RouteManifest = {
      routes: [
        makeRoute('routes/boom', [{ kind: 'static', value: 'boom' }], {
          layoutIds: ['routes/_layout'],
          errorId: 'routes/_error',
        }),
        makeRoute(
          'routes/nested/boom',
          [
            { kind: 'static', value: 'nested' },
            { kind: 'static', value: 'boom' },
          ],
          {
            layoutIds: ['routes/_layout'],
            errorId: 'routes/nested/_error',
          },
        ),
        makeRoute('routes/missing-mod', [{ kind: 'static', value: 'missing-mod' }], {
          layoutIds: ['routes/_layout'],
          errorId: 'routes/_error',
        }),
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
          parentLayoutId: 'routes/_layout',
        },
        {
          id: 'routes/nested/_error',
          kind: 'error',
          scopePath: '/nested',
          dir: 'nested',
          file: 'nested/_error.tsx',
          parentLayoutId: 'routes/_layout',
        },
      ],
      notFounds: [
        {
          id: 'routes/_not-found',
          kind: 'not-found',
          scopePath: '/',
          dir: '',
          file: '_not-found.tsx',
          parentLayoutId: 'routes/_layout',
        },
        {
          id: 'routes/nested/_not-found',
          kind: 'not-found',
          scopePath: '/nested',
          dir: 'nested',
          file: 'nested/_not-found.tsx',
          parentLayoutId: 'routes/_layout',
        },
      ],
    };

    vi.spyOn(console, 'error').mockImplementation(() => {});

    const router = createRouter({
      manifest,
      initialUrl: '/boom',
      modules: {
        layouts: {
          'routes/_layout': {
            default: () => (
              <div data-testid="shell">
                Shell|
                <Outlet />
              </div>
            ),
          },
        },
        errors: {
          'routes/_error': {
            default: ({ error }: ErrorBoundaryProps) => (
              <span>RootErr:{error instanceof Error ? error.message : 'unknown'}</span>
            ),
          },
          'routes/nested/_error': {
            default: ({ error }: ErrorBoundaryProps) => (
              <span>NestedErr:{error instanceof Error ? error.message : 'unknown'}</span>
            ),
          },
        },
        notFounds: {
          'routes/_not-found': { default: () => <span>Root404</span> },
          'routes/nested/_not-found': { default: () => <span>Nested404</span> },
        },
        routes: {
          'routes/boom': {
            default: () => {
              throw new Error('BoomFailure');
            },
          },
          'routes/nested/boom': {
            default: () => {
              throw new Error('NestedFailure');
            },
          },
        },
      },
    });

    const c = renderApp(<FrankenKitRouter router={router} />);
    expect(c.textContent).toBe('Shell|RootErr:BoomFailure');

    await act(async () => {
      await router.navigate('/nested/boom');
    });
    expect(c.textContent).toBe('Shell|NestedErr:NestedFailure');

    // Missing module is caught by boundary safely rather than crashing
    await act(async () => {
      await router.navigate('/missing-mod');
    });
    expect(c.textContent).toContain('Shell|RootErr:Missing route module');

    // Scoped _not-found.tsx
    await act(async () => {
      await router.navigate('/nested/nope');
    });
    expect(c.textContent).toBe('Shell|Nested404');

    await act(async () => {
      await router.navigate('/other-nope');
    });
    expect(c.textContent).toBe('Shell|Root404');
  });

  it('cleans up popstate listeners on unmount and avoids duplicate subscriptions in StrictMode', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const manifest: RouteManifest = {
      routes: [makeRoute('routes/index', [])],
      layouts: [],
      errors: [],
      notFounds: [],
    };

    const router = createRouter({
      manifest,
      modules: {
        routes: { 'routes/index': { default: () => <div>StrictHome</div> } },
      },
    });

    const c = renderApp(
      <StrictMode>
        <FrankenKitRouter router={router} />
      </StrictMode>,
    );
    expect(c.textContent).toBe('StrictHome');

    const popAddsBeforeUnmount = addSpy.mock.calls.filter(([t]) => t === 'popstate').length;
    const popRemovesBeforeUnmount = removeSpy.mock.calls.filter(([t]) => t === 'popstate').length;
    // StrictMode mounts -> cleans up -> remounts, leaving exactly 1 active subscription
    expect(popAddsBeforeUnmount - popRemovesBeforeUnmount).toBe(1);

    act(() => {
      root?.unmount();
      root = undefined;
    });

    const popAddsAfterUnmount = addSpy.mock.calls.filter(([t]) => t === 'popstate').length;
    const popRemovesAfterUnmount = removeSpy.mock.calls.filter(([t]) => t === 'popstate').length;
    expect(popAddsAfterUnmount - popRemovesAfterUnmount).toBe(0);
  });

  it('propagates nested layout errors to ancestor _error.tsx, resets on navigation/reset(), and catches rejected lazy loaders', async () => {
    let shouldThrowInPage = true;
    let shouldThrowInNestedLayout = false;
    const rootEvents: string[] = [];

    const manifest: RouteManifest = {
      routes: [
        makeRoute('routes/index', [], {
          layoutIds: ['routes/_layout'],
          errorId: 'routes/_error',
        }),
        makeRoute(
          'routes/dashboard/settings',
          [
            { kind: 'static', value: 'dashboard' },
            { kind: 'static', value: 'settings' },
          ],
          {
            layoutIds: ['routes/_layout', 'routes/dashboard/_layout'],
            errorId: 'routes/dashboard/_error',
          },
        ),
        makeRoute(
          'routes/dashboard/lazy-fail',
          [
            { kind: 'static', value: 'dashboard' },
            { kind: 'static', value: 'lazy-fail' },
          ],
          {
            layoutIds: ['routes/_layout', 'routes/dashboard/_layout'],
            errorId: 'routes/dashboard/_error',
          },
        ),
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
        {
          id: 'routes/dashboard/_layout',
          kind: 'layout',
          scopePath: '/dashboard',
          dir: 'dashboard',
          file: 'dashboard/_layout.tsx',
          parentLayoutId: 'routes/_layout',
        },
      ],
      errors: [
        {
          id: 'routes/_error',
          kind: 'error',
          scopePath: '/',
          dir: '',
          file: '_error.tsx',
          parentLayoutId: 'routes/_layout',
        },
        {
          id: 'routes/dashboard/_error',
          kind: 'error',
          scopePath: '/dashboard',
          dir: 'dashboard',
          file: 'dashboard/_error.tsx',
          parentLayoutId: 'routes/dashboard/_layout',
        },
      ],
      notFounds: [],
    };

    vi.spyOn(console, 'error').mockImplementation(() => {});

    const router = createRouter({
      manifest,
      initialUrl: '/dashboard/settings',
      modules: {
        layouts: {
          'routes/_layout': {
            default: () => {
              useEffect(() => {
                rootEvents.push('mount:root');
                return () => {
                  rootEvents.push('unmount:root');
                };
              }, []);
              return (
                <div data-testid="root-shell">
                  RootShell|
                  <Outlet />
                </div>
              );
            },
          },
          'routes/dashboard/_layout': {
            default: () => {
              if (shouldThrowInNestedLayout) {
                throw new Error('NestedLayoutBoom');
              }
              return (
                <div data-testid="dash-shell">
                  DashShell|
                  <Outlet />
                </div>
              );
            },
          },
        },
        errors: {
          'routes/_error': {
            default: ({ error }: ErrorBoundaryProps) => (
              <span>RootErr:{error instanceof Error ? error.message : 'unknown'}</span>
            ),
          },
          'routes/dashboard/_error': {
            default: ({ error, reset }: ErrorBoundaryProps) => (
              <div>
                <span>DashErr:{error instanceof Error ? error.message : 'unknown'}</span>
                <button type="button" data-testid="retry-btn" onClick={reset}>
                  Retry
                </button>
              </div>
            ),
          },
        },
        routes: {
          'routes/index': { default: () => <span>HomeOK</span> },
          'routes/dashboard/settings': {
            default: () => {
              if (shouldThrowInPage) {
                throw new Error('TransientPageError');
              }
              return <span>SettingsRecovered</span>;
            },
          },
          'routes/dashboard/lazy-fail': () => Promise.reject(new Error('ChunkLoadFailed')),
        },
      },
    });

    const c = renderApp(<FrankenKitRouter router={router} />);
    // Nested _error.tsx catches page error while outer layouts remain mounted
    expect(c.textContent).toContain('RootShell|DashShell|DashErr:TransientPageError');
    expect(rootEvents).toEqual(['mount:root']);

    // Calling reset() retries the route and recovers once transient error is cleared
    shouldThrowInPage = false;
    const retryBtn = c.querySelector('[data-testid="retry-btn"]');
    expect(retryBtn).not.toBeNull();
    act(() => {
      retryBtn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(c.textContent).toBe('RootShell|DashShell|SettingsRecovered');

    // Rejected lazy route-module loader reaches the nested _error.tsx boundary
    await act(async () => {
      await router.navigate('/dashboard/lazy-fail');
    });
    expect(c.textContent).toContain('RootShell|DashShell|DashErr:Failed to load route module');

    // Navigating away resets the error boundary
    await act(async () => {
      await router.navigate('/');
    });
    expect(c.textContent).toBe('RootShell|HomeOK');

    // Nested layout throwing bubbles to ancestor routes/_error while routes/_layout stays mounted!
    shouldThrowInNestedLayout = true;
    await act(async () => {
      await router.navigate('/dashboard/settings');
    });
    expect(c.textContent).toBe('RootShell|RootErr:NestedLayoutBoom');
    expect(rootEvents).toEqual(['mount:root']);
  });

  it('loads lazy initial route, avoids duplicate history entries, and blocks navigation after dispose()', async () => {
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    const manifest: RouteManifest = {
      routes: [
        makeRoute('routes/index', []),
        makeRoute('routes/about', [{ kind: 'static', value: 'about' }]),
        makeRoute('routes/pending', [{ kind: 'static', value: 'pending' }]),
      ],
      layouts: [],
      errors: [],
      notFounds: [],
    };

    let resolveInitial: ((mod: RouteModule) => void) | undefined;
    let resolvePending: ((mod: RouteModule) => void) | undefined;
    const aboutLoader = vi.fn(() => Promise.resolve({ default: () => <div>AboutLazy</div> }));

    const router = createRouter({
      manifest,
      modules: {
        routes: {
          'routes/index': () =>
            new Promise<RouteModule>((resolve) => {
              resolveInitial = resolve;
            }),
          'routes/about': aboutLoader,
          'routes/pending': () =>
            new Promise<RouteModule>((resolve) => {
              resolvePending = resolve;
            }),
        },
      },
    });

    const c = renderApp(<FrankenKitRouter router={router} />);
    expect(router.getSnapshot().isNavigating).toBe(true);

    // Lazy initial route resolves and renders
    await act(async () => {
      resolveInitial?.({ default: () => <div>InitialLazyReady</div> });
      await Promise.resolve();
    });
    expect(c.textContent).toBe('InitialLazyReady');

    // Duplicate navigation to active URL '/' does not call pushState
    const pushCountBefore = pushSpy.mock.calls.length;
    await act(async () => {
      await router.navigate('/');
    });
    expect(pushSpy.mock.calls.length).toBe(pushCountBefore);

    // Start an in-flight navigation, then dispose before it resolves
    const subSpy = vi.fn();
    router.subscribe(subSpy);
    let navPromise: Promise<void> | undefined;
    act(() => {
      navPromise = router.navigate('/pending');
    });
    const callsBeforeDispose = subSpy.mock.calls.length;

    router.dispose();
    // Repeated dispose() is safe
    router.dispose();

    resolvePending?.({ default: () => <div>PendingAfterDispose</div> });
    await navPromise;

    // In-flight completion after dispose() must not notify subscribers or update snapshot
    expect(subSpy.mock.calls.length).toBe(callsBeforeDispose);
    expect(router.getSnapshot().isNavigating).toBe(true);

    // Navigation after dispose() must not mutate history or invoke loaders
    const pushesAtDispose = pushSpy.mock.calls.length;
    const replacesAtDispose = replaceSpy.mock.calls.length;
    await router.navigate('/about');
    await router.navigate('/about', { replace: true });
    expect(pushSpy.mock.calls.length).toBe(pushesAtDispose);
    expect(replaceSpy.mock.calls.length).toBe(replacesAtDispose);
    expect(aboutLoader).not.toHaveBeenCalled();
  });

  it('supports loader data hooks, stale cancellation, redirects, errors, and popstate during data navigation', async () => {
    const manifest: RouteManifest = {
      routes: [
        makeRoute('routes/index', []),
        makeRoute('routes/users/[id]', [
          { kind: 'static', value: 'users' },
          { kind: 'dynamic', name: 'id' },
        ]),
        makeRoute('routes/protected', [{ kind: 'static', value: 'protected' }]),
        makeRoute('routes/login', [{ kind: 'static', value: 'login' }]),
        makeRoute('routes/boom', [{ kind: 'static', value: 'boom' }]),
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
      notFounds: [],
    };
    for (const r of manifest.routes) {
      Object.assign(r, { layoutIds: ['routes/_layout'], errorId: 'routes/_error' });
    }

    function Layout(): ReactElement {
      const layoutData = useLoaderData<{ readonly shell: string }>();
      return (
        <div>
          <span data-testid="layout-data">{layoutData.shell}</span>
          <Outlet />
        </div>
      );
    }

    function Home(): ReactElement {
      const homeData = useLoaderData<{ readonly greeting: string }>();
      const fromParent = useRouteLoaderData<{ readonly shell: string }>('routes/_layout');
      return (
        <div>
          <span data-testid="home">
            {fromParent?.shell}|{homeData.greeting}
          </span>
          <Link to="https://external.example.com" data-testid="external">
            External
          </Link>
        </div>
      );
    }

    function User(): ReactElement {
      const userData = useLoaderData<{ readonly name: string }>();
      const search = useSearch<{ readonly tab?: string }>();
      return (
        <span data-testid="user">
          {userData.name}:{search.tab}
        </span>
      );
    }

    let resolveSlowUser: ((val: FrankenKitDataResponse) => void) | undefined;
    const abortedUrls: string[] = [];

    const fetchData = vi.fn(
      (targetUrl: string, signal: AbortSignal): Promise<FrankenKitDataResponse> => {
        signal.addEventListener('abort', () => {
          abortedUrls.push(targetUrl);
        });
        if (targetUrl === '/app/users/slow?tab=1') {
          return new Promise<FrankenKitDataResponse>((resolve) => {
            resolveSlowUser = resolve;
          });
        }
        if (targetUrl === '/app/users/fast?tab=2') {
          return Promise.resolve({
            loaderData: {
              'routes/_layout': { shell: 'App' },
              'routes/users/[id]': { name: 'FastUser' },
            },
            search: { tab: '2' },
          });
        }
        if (targetUrl === '/app/protected') {
          return Promise.resolve({
            __frankenkitRedirect: true,
            location: '/app/login',
            status: 302,
          });
        }
        if (targetUrl === '/app/login') {
          return Promise.resolve({
            loaderData: {
              'routes/_layout': { shell: 'App' },
              'routes/login': { msg: 'PleaseSignIn' },
            },
            search: {},
          });
        }
        if (targetUrl === '/app/boom') {
          return Promise.resolve({
            __frankenkitError: true,
            message: 'LoaderFailed',
            status: 500,
          });
        }
        return Promise.resolve({
          loaderData: {
            'routes/_layout': { shell: 'App' },
            'routes/index': { greeting: 'BackHome' },
          },
          search: {},
        });
      },
    );

    let popListener: (() => void) | undefined;
    let currentLoc: RouterLocation = { pathname: '/app/', search: '', hash: '' };
    const historyAdapter: HistoryAdapter = {
      getLocation: () => currentLoc,
      push: (u) => {
        currentLoc = parseLocationString(u);
      },
      replace: (u) => {
        currentLoc = parseLocationString(u);
      },
      subscribe: (fn) => {
        popListener = fn;
        return () => {
          popListener = undefined;
        };
      },
    };

    const router = createRouter({
      manifest,
      base: '/app',
      history: historyAdapter,
      initialLoaderData: {
        'routes/_layout': { shell: 'App' },
        'routes/index': { greeting: 'InitialSSR' },
      },
      initialSearch: {},
      dataLoading: true,
      fetchData,
      modules: {
        layouts: { 'routes/_layout': { default: Layout } },
        errors: {
          'routes/_error': {
            default: ({ error }) => (
              <span data-testid="err">{error instanceof Error ? error.message : 'err'}</span>
            ),
          },
        },
        routes: {
          'routes/index': { default: Home },
          'routes/users/[id]': { default: User },
          'routes/protected': { default: () => <span>Protected</span> },
          'routes/login': {
            default: () => {
              const d = useLoaderData<{ readonly msg: string }>();
              return <span data-testid="login">{d.msg}</span>;
            },
          },
          'routes/boom': { default: () => <span>Boom</span> },
        },
      },
    });

    const c = renderApp(<FrankenKitRouter router={router} />);
    expect(fetchData).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="home"]')?.textContent).toBe('App|InitialSSR');

    // External link does NOT trigger fetchData
    act(() => {
      c.querySelector('[data-testid="external"]')?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
      );
    });
    expect(fetchData).not.toHaveBeenCalled();

    // Rapid navigation: slow request is aborted and its late resolution is ignored
    let slowNav!: Promise<void>;
    let fastNav!: Promise<void>;
    act(() => {
      slowNav = router.navigate('/users/slow?tab=1');
      fastNav = router.navigate('/users/fast?tab=2');
    });
    await act(async () => {
      await fastNav;
    });
    expect(abortedUrls).toContain('/app/users/slow?tab=1');
    expect(c.querySelector('[data-testid="user"]')?.textContent).toBe('FastUser:2');

    // Resolve stale slow response -> must NOT overwrite FastUser
    resolveSlowUser?.({
      loaderData: {
        'routes/_layout': { shell: 'App' },
        'routes/users/[id]': { name: 'StaleUser' },
      },
      search: { tab: '1' },
    });
    await act(async () => {
      await slowNav;
    });
    expect(c.querySelector('[data-testid="user"]')?.textContent).toBe('FastUser:2');

    // Redirect during data navigation
    await act(async () => {
      await router.navigate('/protected');
    });
    expect(currentLoc.pathname).toBe('/app/login');
    expect(c.querySelector('[data-testid="login"]')?.textContent).toBe('PleaseSignIn');

    // Error during data navigation renders _error boundary and clears isNavigating
    await act(async () => {
      await router.navigate('/boom');
    });
    expect(router.getSnapshot().isNavigating).toBe(false);
    expect(c.querySelector('[data-testid="err"]')?.textContent).toBe('LoaderFailed');

    // Browser back (popstate) fetches data for restored location
    currentLoc = { pathname: '/app/', search: '', hash: '' };
    await act(async () => {
      popListener?.();
      await Promise.resolve();
    });
    expect(c.querySelector('[data-testid="home"]')?.textContent).toBe('App|BackHome');
  });

  it('handles router.submit(), useNavigation(), FormData/URLSearchParams/record inputs, and concurrency transitions', async () => {
    const manifest: RouteManifest = {
      routes: [
        makeRoute('routes/index', []),
        makeRoute('routes/done', [{ kind: 'static', value: 'done' }]),
        makeRoute('routes/other', [{ kind: 'static', value: 'other' }]),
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
      notFounds: [],
    };
    for (const r of manifest.routes) {
      Object.assign(r, { layoutIds: ['routes/_layout'], errorId: 'routes/_error' });
    }

    const navStates: string[] = [];
    function Layout(): ReactElement {
      const nav = useNavigation();
      navStates.push(nav.state);
      return (
        <div>
          <span data-testid="nav-state">{nav.state}</span>
          <Outlet />
        </div>
      );
    }

    let currentLoc: RouterLocation = { pathname: '/app/', search: '', hash: '' };
    const historyAdapter: HistoryAdapter = {
      getLocation: () => currentLoc,
      push: (u) => {
        currentLoc = parseLocationString(u);
      },
      replace: (u) => {
        currentLoc = parseLocationString(u);
      },
      subscribe: () => () => {},
    };

    const abortedOps: string[] = [];
    let resolvePendingSubmit: ((res: FrankenKitDataResponse) => void) | undefined;
    let resolvePendingNav: ((res: FrankenKitDataResponse) => void) | undefined;

    const fetchData = vi.fn(
      (targetUrl: string, signal: AbortSignal): Promise<FrankenKitDataResponse> => {
        signal.addEventListener('abort', () => {
          abortedOps.push(`fetch:${targetUrl}`);
        });
        if (targetUrl === '/app/other?slow=1') {
          return new Promise<FrankenKitDataResponse>((resolve) => {
            resolvePendingNav = resolve;
          });
        }
        return Promise.resolve({
          loaderData: {
            'routes/_layout': { ok: true },
            'routes/done': { doneMsg: 'RedirectedDone' },
            'routes/other': { otherMsg: 'NavigatedOther' },
          },
          search: {},
        });
      },
    );

    const submitData = vi.fn(
      (targetUrl: string, init: SubmitDataInit): Promise<FrankenKitDataResponse> => {
        init.signal.addEventListener('abort', () => {
          abortedOps.push(`submit:${init.method}:${targetUrl}`);
        });
        if (init.method === 'PATCH') {
          return new Promise<FrankenKitDataResponse>((resolve) => {
            resolvePendingSubmit = resolve;
          });
        }
        if (init.method === 'DELETE') {
          return Promise.resolve({
            __frankenkitRedirect: true,
            location: '/app/done',
            status: 303,
          });
        }
        return Promise.resolve({
          actionData: { savedMethod: init.method, url: targetUrl },
          loaderData: {
            'routes/_layout': { ok: true },
            'routes/index': { revalidated: init.method },
          },
          search: {},
        });
      },
    );

    const router = createRouter({
      manifest,
      base: '/app',
      history: historyAdapter,
      initialLoaderData: {
        'routes/_layout': { ok: true },
        'routes/index': { revalidated: 'initial' },
      },
      dataLoading: true,
      fetchData,
      submitData,
      modules: {
        layouts: { 'routes/_layout': { default: Layout } },
        errors: {
          'routes/_error': {
            default: ({ error }) => (
              <span data-testid="err">{error instanceof Error ? error.message : 'err'}</span>
            ),
          },
        },
        routes: {
          'routes/index': {
            default: ({ actionData, loaderData }) => {
              const a = actionData as { savedMethod?: string } | undefined;
              const l = loaderData as { revalidated?: string } | undefined;
              return (
                <span data-testid="home">
                  {l?.revalidated}|{a?.savedMethod ?? 'none'}
                </span>
              );
            },
          },
          'routes/done': {
            default: ({ loaderData }) => {
              const l = loaderData as { doneMsg?: string } | undefined;
              return <span data-testid="done">{l?.doneMsg}</span>;
            },
          },
          'routes/other': {
            default: ({ loaderData }) => {
              const l = loaderData as { otherMsg?: string } | undefined;
              return <span data-testid="other">{l?.otherMsg}</span>;
            },
          },
        },
      },
    });

    const c = renderApp(<FrankenKitRouter router={router} />);
    expect(c.querySelector('[data-testid="nav-state"]')?.textContent).toBe('idle');
    expect(c.querySelector('[data-testid="home"]')?.textContent).toBe('initial|none');

    // 1. FormData, URLSearchParams, and plain record across POST & PUT (no duplicate fetchData!)
    const fd = new FormData();
    fd.set('name', 'Ada');
    await act(async () => {
      await router.submit(fd, { method: 'post', action: '/' });
    });
    expect(fetchData).not.toHaveBeenCalled();
    expect(navStates).toContain('submitting');
    expect(c.querySelector('[data-testid="nav-state"]')?.textContent).toBe('idle');
    expect(c.querySelector('[data-testid="home"]')?.textContent).toBe('POST|POST');

    await act(async () => {
      await router.submit(new URLSearchParams({ a: '1' }), { method: 'put', action: '/' });
    });
    expect(c.querySelector('[data-testid="home"]')?.textContent).toBe('PUT|PUT');

    // 2. Overlapping submissions: newer POST supersedes older PATCH
    let slowSub!: Promise<void>;
    let fastSub!: Promise<void>;
    act(() => {
      slowSub = router.submit({ k: '1' }, { method: 'patch', action: '/' });
      fastSub = router.submit({ k: '2' }, { method: 'post', action: '/' });
    });
    await act(async () => {
      await fastSub;
    });
    expect(abortedOps).toContain('submit:PATCH:/app/');
    expect(c.querySelector('[data-testid="home"]')?.textContent).toBe('POST|POST');
    resolvePendingSubmit?.({
      actionData: { savedMethod: 'STALE_PATCH' },
      loaderData: { 'routes/_layout': { ok: true }, 'routes/index': { revalidated: 'STALE' } },
    });
    await act(async () => {
      await slowSub;
    });
    expect(c.querySelector('[data-testid="home"]')?.textContent).toBe('POST|POST');

    // 3. Submission followed by navigation: navigation aborts submission & clears actionData
    let subBeforeNav!: Promise<void>;
    let navAfterSub!: Promise<void>;
    act(() => {
      subBeforeNav = router.submit({ k: '3' }, { method: 'patch', action: '/' });
      navAfterSub = router.navigate('/other');
    });
    await act(async () => {
      await navAfterSub;
    });
    expect(abortedOps).toContain('submit:PATCH:/app/');
    expect(c.querySelector('[data-testid="other"]')?.textContent).toBe('NavigatedOther');
    expect(router.getSnapshot().actionData).toBeUndefined();
    resolvePendingSubmit?.({
      actionData: { savedMethod: 'STALE_PATCH_2' },
      loaderData: { 'routes/_layout': { ok: true }, 'routes/index': { revalidated: 'STALE2' } },
    });
    await act(async () => {
      await subBeforeNav;
    });
    expect(c.querySelector('[data-testid="other"]')?.textContent).toBe('NavigatedOther');

    // 4. Navigation followed by submission: submission aborts navigation
    let slowNav!: Promise<void>;
    let subAfterNav!: Promise<void>;
    act(() => {
      slowNav = router.navigate('/other?slow=1');
      subAfterNav = router.submit({ k: '4' }, { method: 'post', action: '/' });
    });
    await act(async () => {
      await subAfterNav;
    });
    expect(abortedOps).toContain('fetch:/app/other?slow=1');
    expect(c.querySelector('[data-testid="home"]')?.textContent).toBe('POST|POST');
    resolvePendingNav?.({
      loaderData: { 'routes/_layout': { ok: true }, 'routes/other': { otherMsg: 'STALE_NAV' } },
    });
    await act(async () => {
      await slowNav;
    });
    expect(c.querySelector('[data-testid="home"]')?.textContent).toBe('POST|POST');

    // 5. Redirect descriptor after DELETE submission navigates to /app/done
    await act(async () => {
      await router.submit({ id: '1' }, { method: 'delete', action: '/' });
    });
    expect(currentLoc.pathname).toBe('/app/done');
    expect(c.querySelector('[data-testid="done"]')?.textContent).toBe('RedirectedDone');
    expect(router.getSnapshot().actionData).toBeUndefined();
  });

  it('renders <Form>, handles GET/POST/PUT/PATCH/DELETE, submitter FormData, preventDefault, useSubmit, and useActionData', async () => {
    const manifest: RouteManifest = {
      routes: [
        makeRoute('routes/index', []),
        makeRoute('routes/search', [{ kind: 'static', value: 'search' }]),
      ],
      layouts: [],
      errors: [],
      notFounds: [],
    };

    const submitCalls: Array<{
      readonly targetUrl: string;
      readonly method: string;
      readonly body: unknown;
    }> = [];

    const submitData = vi.fn(
      (targetUrl: string, init: SubmitDataInit): Promise<FrankenKitDataResponse> => {
        submitCalls.push({ targetUrl, method: init.method, body: init.body });
        return Promise.resolve({
          actionData: { submitted: init.method, url: targetUrl },
          loaderData: { 'routes/index': { count: submitCalls.length } },
          search: {},
        });
      },
    );

    const callerOnSubmit = vi.fn();
    let preventCallerSubmit = false;

    function HomePage(): ReactElement {
      const actionData = useActionData<{ readonly submitted?: string; readonly url?: string }>();
      const submit = useSubmit();

      return (
        <div>
          <span data-testid="action-data">{actionData?.submitted ?? 'none'}</span>
          <Form
            method="put"
            action="/search"
            className="custom-form"
            data-testid="put-form"
            noValidate
            onSubmit={(e) => {
              callerOnSubmit(e.type);
              if (preventCallerSubmit) {
                e.preventDefault();
              }
            }}
          >
            <input name="title" defaultValue="Ada" />
            <button type="submit" name="intent" value="save" data-testid="save-btn">
              Save
            </button>
          </Form>
          <Form method="get" action="/search" data-testid="get-form">
            <input name="q" defaultValue="cairn" />
          </Form>
          <Form method="delete" data-testid="default-action-form">
            <input name="id" defaultValue="9" />
          </Form>
          <button
            type="button"
            data-testid="prog-submit"
            onClick={() => {
              void submit({ item: 'book' }, { method: 'patch', action: '/' });
            }}
          >
            ProgSubmit
          </button>
        </div>
      );
    }

    function SearchPage(): ReactElement {
      const actionData = useActionData<{ readonly submitted?: string; readonly url?: string }>();
      return (
        <div>
          <span data-testid="search-page">Search</span>
          <span data-testid="search-action-data">{actionData?.submitted ?? 'none'}</span>
        </div>
      );
    }

    const router = createRouter({
      manifest,
      base: '/app',
      initialUrl: '/app/',
      dataLoading: true,
      fetchData: () =>
        Promise.resolve({ loaderData: { 'routes/search': { ok: true } }, search: {} }),
      submitData,
      modules: {
        routes: {
          'routes/index': { default: HomePage },
          'routes/search': { default: SearchPage },
        },
      },
    });

    const c = renderApp(<FrankenKitRouter router={router} />);

    // 1. Native HTML method/action/base/attributes
    const putForm = c.querySelector('[data-testid="put-form"]') as HTMLFormElement;
    const getForm = c.querySelector('[data-testid="get-form"]') as HTMLFormElement;
    const defaultForm = c.querySelector('[data-testid="default-action-form"]') as HTMLFormElement;
    expect(putForm.getAttribute('method')).toBe('post');
    expect(putForm.getAttribute('action')).toBe('/app/search');
    expect(putForm.className).toBe('custom-form');
    expect(putForm.noValidate).toBe(true);
    expect(getForm.getAttribute('method')).toBe('get');
    expect(getForm.getAttribute('action')).toBe('/app/search');
    expect(defaultForm.getAttribute('method')).toBe('post');
    expect(defaultForm.getAttribute('action')).toBe('/app/');

    // 2. Caller preventDefault() stops FrankenKit interception
    preventCallerSubmit = true;
    await act(async () => {
      putForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(callerOnSubmit).toHaveBeenCalledWith('submit');
    expect(submitData).not.toHaveBeenCalled();

    // 3. Enhanced <Form> submission includes submitter name/value and updates useActionData()
    preventCallerSubmit = false;
    const saveBtn = c.querySelector('[data-testid="save-btn"]') as HTMLButtonElement;
    const submitEvt = new Event('submit', { bubbles: true, cancelable: true });
    Object.defineProperty(submitEvt, 'submitter', { value: saveBtn });
    await act(async () => {
      putForm.dispatchEvent(submitEvt);
      await Promise.resolve();
    });
    expect(submitData).toHaveBeenCalledTimes(1);
    expect(submitCalls[0]?.method).toBe('PUT');
    expect(submitCalls[0]?.targetUrl).toBe('/app/search');
    const bodyParams = submitCalls[0]?.body as URLSearchParams;
    expect(bodyParams.get('title')).toBe('Ada');
    expect(bodyParams.get('intent')).toBe('save');
    expect(c.querySelector('[data-testid="search-action-data"]')?.textContent).toBe('PUT');

    // 4. Form without submitter works
    await act(async () => {
      await router.navigate('/');
    });
    const defaultFormAfterNav = c.querySelector(
      '[data-testid="default-action-form"]',
    ) as HTMLFormElement;
    await act(async () => {
      defaultFormAfterNav.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(submitData).toHaveBeenCalledTimes(2);
    expect(submitCalls[1]?.method).toBe('DELETE');
    expect(submitCalls[1]?.targetUrl).toBe('/app/');
    expect(c.querySelector('[data-testid="action-data"]')?.textContent).toBe('DELETE');

    // 5. useSubmit() delegates to router.submit() and updates useActionData()
    const progBtn = c.querySelector('[data-testid="prog-submit"]') as HTMLButtonElement;
    await act(async () => {
      progBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    expect(submitCalls[2]?.method).toBe('PATCH');
    expect(c.querySelector('[data-testid="action-data"]')?.textContent).toBe('PATCH');

    // 6. <Form method="get"> navigates and clears actionData
    const getFormAfterSub = c.querySelector('[data-testid="get-form"]') as HTMLFormElement;
    await act(async () => {
      getFormAfterSub.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(c.querySelector('[data-testid="search-page"]')?.textContent).toBe('Search');
    expect(router.getSnapshot().actionData).toBeUndefined();

    // 7. useSubmit() & useActionData() throw outside <FrankenKitRouter>
    function OutsideSubmit(): ReactElement {
      useSubmit();
      return <div />;
    }
    function OutsideActionData(): ReactElement {
      useActionData();
      return <div />;
    }
    expect(() => renderApp(<OutsideSubmit />)).toThrow(/useSubmit\(\) must be used inside/);
    expect(() => renderApp(<OutsideActionData />)).toThrow(/useActionData\(\) must be used inside/);
  });

  it('skips redundant fetchData calls for hash-only and trailing-slash navigations', async () => {
    const makeHistory = (initialUrl: string): HistoryAdapter => {
      let current = parseLocationString(initialUrl);
      const listeners = new Set<() => void>();
      return {
        getLocation: () => current,
        push: (url: string) => {
          current = parseLocationString(url);
        },
        replace: (url: string) => {
          current = parseLocationString(url);
        },
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      };
    };

    const fetchData = vi.fn(() =>
      Promise.resolve({
        loaderData: { 'routes/about': { title: 'About' } },
        search: {},
      }),
    );
    const manifest: RouteManifest = {
      routes: [
        {
          id: 'routes/about',
          file: 'about.tsx',
          path: '/about',
          segments: [{ kind: 'static', value: 'about' }],
          layoutIds: [],
          errorIds: [],
          paramNames: [],
        },
      ],
      layouts: [],
      errors: [],
      notFounds: [],
    };
    const modules: RouteModuleRegistry = {
      routes: {
        'routes/about': () => Promise.resolve({ default: () => <div>About</div> }),
      },
      layouts: {},
      errors: {},
      notFounds: {},
    };
    const router = createRouter({
      manifest,
      modules,
      history: makeHistory('/about'),
      initialLoaderData: { 'routes/about': { title: 'About' } },
      dataLoading: true,
      fetchData,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fetchData.mockClear();

    await router.navigate('/about#team');
    expect(fetchData).not.toHaveBeenCalled();
    expect(router.getSnapshot().location.hash).toBe('#team');

    await router.navigate('/about/');
    expect(fetchData).not.toHaveBeenCalled();
    expect(router.getSnapshot().location.pathname).toBe('/about/');
  });

  it('disposes owned router on unmount, isolates _not-found RouteIdContext, and runs validateSearch in SPA mode', async () => {
    const makeHistory = (initialUrl: string): HistoryAdapter => {
      let current = parseLocationString(initialUrl);
      return {
        getLocation: () => current,
        push: (url: string) => {
          current = parseLocationString(url);
        },
        replace: (url: string) => {
          current = parseLocationString(url);
        },
        subscribe: () => () => {},
      };
    };
    const manifest: RouteManifest = {
      routes: [
        {
          id: 'routes/items',
          file: 'items.tsx',
          path: '/items',
          segments: [{ kind: 'static', value: 'items' }],
          layoutIds: ['layouts/_layout'],
          errorIds: [],
          paramNames: [],
        },
      ],
      layouts: [{ id: 'layouts/_layout', file: '_layout.tsx', dir: '' }],
      errors: [],
      notFounds: [
        {
          id: 'not-found/root',
          kind: 'not-found',
          scopePath: '/',
          file: '_not-found.tsx',
          dir: '',
          parentLayoutId: 'layouts/_layout',
        },
      ],
    };

    let notFoundLoaderData: unknown = 'sentinel';
    const modules: RouteModuleRegistry = {
      routes: {
        'routes/items': () =>
          Promise.resolve({
            validateSearch: (raw) => ({
              page: Number(raw['page'] ?? '1'),
            }),
            default: () => {
              const search = useSearch<{ readonly page: number }>();
              return <div data-testid="spa-search">{String(search.page)}</div>;
            },
          }),
      },
      layouts: {
        'layouts/_layout': () =>
          Promise.resolve({
            default: () => (
              <div>
                <Outlet />
              </div>
            ),
          }),
      },
      errors: {},
      notFounds: {
        'not-found/root': () =>
          Promise.resolve({
            default: () => {
              notFoundLoaderData = useLoaderData();
              return <div data-testid="nf">Not Found</div>;
            },
          }),
      },
    };

    const ownedContainer = document.createElement('div');
    document.body.appendChild(ownedContainer);
    const ownedRoot = createRoot(ownedContainer);

    act(() => {
      ownedRoot.render(
        <FrankenKitRouter manifest={manifest} modules={modules} initialUrl="/items?page=3" />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(ownedContainer.querySelector('[data-testid="spa-search"]')?.textContent).toBe('3');
    act(() => {
      ownedRoot.unmount();
    });
    ownedContainer.remove();

    // Verify _not-found isolates RouteIdContext from parent layout
    const nfRouter = createRouter({
      manifest,
      modules,
      history: makeHistory('/missing'),
      initialLoaderData: { 'layouts/_layout': { secret: 'layout-only' } },
    });
    const nfContainer = document.createElement('div');
    document.body.appendChild(nfContainer);
    const nfRoot = createRoot(nfContainer);
    act(() => {
      nfRoot.render(<FrankenKitRouter router={nfRouter} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(nfContainer.querySelector('[data-testid="nf"]')?.textContent).toBe('Not Found');
    expect(notFoundLoaderData).toBeUndefined();
    act(() => {
      nfRoot.unmount();
    });
    nfContainer.remove();
  });
});
