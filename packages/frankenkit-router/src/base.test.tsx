// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

(globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;
import {
  FrankenKitRouter,
  createRouter,
  href,
  Link,
  normalizeBase,
  Outlet,
  prependBase,
  stripBase,
  useLocation,
  useParams,
  type HistoryAdapter,
  type RouteManifest,
  type RouteModuleRegistry,
  type RouterLocation,
} from './index.js';
import { parseLocationString } from './router.js';

function createTestHistory(initialUrl: string): HistoryAdapter & { readonly urls: string[] } {
  let current: RouterLocation = parseLocationString(initialUrl);
  const urls: string[] = [initialUrl];
  const listeners = new Set<() => void>();

  return {
    urls,
    getLocation: () => current,
    push(url: string) {
      current = parseLocationString(url);
      urls.push(url);
    },
    replace(url: string) {
      current = parseLocationString(url);
      urls.push(url);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function createFixture(): { manifest: RouteManifest; modules: RouteModuleRegistry } {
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
        id: 'routes/about',
        path: '/about',
        file: 'about.tsx',
        segments: [{ kind: 'static', value: 'about' }],
        paramNames: [],
        parentId: 'routes/_layout',
        layoutIds: ['routes/_layout'],
        isIndex: false,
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
      {
        id: 'routes/docs/[...slug]',
        path: '/docs/[...slug]',
        file: 'docs/[...slug].tsx',
        segments: [
          { kind: 'static', value: 'docs' },
          { kind: 'catch-all', name: 'slug' },
        ],
        paramNames: ['slug'],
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
    errors: [],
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

  function Layout(): ReactElement {
    const loc = useLocation();
    return (
      <div>
        <span data-testid="loc">{`${loc.pathname}${loc.search}${loc.hash}`}</span>
        <Link to="/users/[id]" params={{ id: '42' }}>
          User42
        </Link>
        <Outlet />
      </div>
    );
  }

  function Home(): ReactElement {
    return <h1>Home</h1>;
  }

  function About(): ReactElement {
    return <h1>About</h1>;
  }

  function User(): ReactElement {
    const params = useParams();
    return <h1 data-testid="user">User:{params['id']}</h1>;
  }

  function Docs(): ReactElement {
    const params = useParams();
    return <h1 data-testid="docs">Docs:{params['slug']}</h1>;
  }

  function NotFound(): ReactElement {
    return <h1>NotFound</h1>;
  }

  const modules: RouteModuleRegistry = {
    routes: {
      'routes/index': { default: Home },
      'routes/about': { default: About },
      'routes/users/[id]': { default: User },
      'routes/docs/[...slug]': { default: Docs },
    },
    layouts: {
      'routes/_layout': { default: Layout },
    },
    notFounds: {
      'routes/_not-found': { default: NotFound },
    },
  };

  return { manifest, modules };
}

let activeRoot: Root | undefined;
let activeContainer: HTMLDivElement | undefined;

afterEach(() => {
  if (activeRoot) {
    act(() => {
      activeRoot?.unmount();
    });
    activeRoot = undefined;
  }
  activeContainer?.remove();
  activeContainer = undefined;
});

describe('@frankenkit/router base parity', () => {
  it('normalizes, strips, and prepends base paths without double-prefixing', () => {
    expect(normalizeBase()).toBe('/');
    expect(normalizeBase('/app/')).toBe('/app');
    expect(normalizeBase('app')).toBe('/app');

    expect(stripBase('/about', '/')).toBe('/about');
    expect(stripBase('/app', '/app/')).toBe('/');
    expect(stripBase('/app/', '/app/')).toBe('/');
    expect(stripBase('/app/users/ada', '/app/')).toBe('/users/ada');
    expect(stripBase('/application', '/app/')).toBeUndefined();
    expect(stripBase('/other', '/app/')).toBeUndefined();

    expect(prependBase('/', '/app/')).toBe('/app/');
    expect(prependBase('/?tab=1', '/app/')).toBe('/app/?tab=1');
    expect(prependBase('/about?x=1#top', '/app/')).toBe('/app/about?x=1#top');
    expect(prependBase('/app/about', '/app/')).toBe('/app/about');
    expect(prependBase('https://example.com/a', '/app/')).toBe('https://example.com/a');
  });

  it('matches routes, dynamic params, catch-all routes, trailing slashes, and out-of-base paths consistently', async () => {
    const { manifest, modules } = createFixture();
    const history = createTestHistory('/app/');
    const router = createRouter({ manifest, modules, base: '/app/', history });

    expect(router.getSnapshot().match.route?.id).toBe('routes/index');

    await router.navigate('/users/ada/?tab=profile#bio');
    expect(router.getSnapshot().match.route?.id).toBe('routes/users/[id]');
    expect(router.getSnapshot().match.params).toEqual({ id: 'ada' });
    expect(router.getSnapshot().location).toEqual({
      pathname: '/app/users/ada/',
      search: '?tab=profile',
      hash: '#bio',
    });

    await router.navigate('/app/docs/guides/getting-started');
    expect(router.getSnapshot().match.route?.id).toBe('routes/docs/[...slug]');
    expect(router.getSnapshot().match.params).toEqual({ slug: 'guides/getting-started' });

    const outOfBaseRouter = createRouter({
      manifest,
      modules,
      base: '/app/',
      initialUrl: '/outside/route',
    });
    expect(outOfBaseRouter.getSnapshot().match.isNotFound).toBe(true);
    expect(outOfBaseRouter.getSnapshot().match.route).toBeUndefined();
  });

  it('renders <Link> with base prefix and navigates without double-prefixing', async () => {
    const { manifest, modules } = createFixture();
    const history = createTestHistory('/app/about');
    const router = createRouter({ manifest, modules, base: '/app/', history });

    activeContainer = document.createElement('div');
    document.body.appendChild(activeContainer);
    activeRoot = createRoot(activeContainer);

    act(() => {
      activeRoot?.render(<FrankenKitRouter router={router} />);
    });

    const link = activeContainer.querySelector('a');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe(
      prependBase(href('/users/[id]', { id: '42' }), '/app/'),
    );
    expect(link?.getAttribute('href')).toBe('/app/users/42');

    await act(async () => {
      link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      await Promise.resolve();
    });

    expect(activeContainer.querySelector('[data-testid="user"]')?.textContent).toBe('User:42');
    expect(activeContainer.querySelector('[data-testid="loc"]')?.textContent).toBe('/app/users/42');
  });

  it('preserves relative #hash and ?query targets in prependBase(), buildHref(), and <Link>', async () => {
    expect(prependBase('#section', '/app/')).toBe('#section');
    expect(prependBase('?tab=2', '/app/')).toBe('?tab=2');
    expect(href('/users/[id]', { id: '42' }, { tab: 'bio' })).toBe('/users/42?tab=bio');

    activeContainer = document.createElement('div');
    document.body.appendChild(activeContainer);
    activeRoot = createRoot(activeContainer);

    const innerRouter = createRouter({
      manifest: {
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
      },
      modules: {
        routes: {
          'routes/about': () =>
            Promise.resolve({
              default: () => (
                <div>
                  <Link to="#details">Details</Link>
                </div>
              ),
            }),
        },
        layouts: {},
        errors: {},
        notFounds: {},
      },
      base: '/app/',
      history: createTestHistory('/app/about'),
    });

    act(() => {
      activeRoot?.render(<FrankenKitRouter router={innerRouter} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const hashLink = activeContainer.querySelector('a');
    expect(hashLink?.getAttribute('href')).toBe('#details');

    await act(async () => {
      hashLink?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
      );
      await Promise.resolve();
    });

    expect(innerRouter.getSnapshot().location).toEqual({
      pathname: '/app/about',
      search: '',
      hash: '#details',
    });
  });
});
