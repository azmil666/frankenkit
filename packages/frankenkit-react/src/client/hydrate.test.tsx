// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import type { Root } from 'react-dom/client';
import {
  Link,
  Outlet,
  useActionData,
  useLoaderData,
  useLocation,
  useParams,
  useRouteLoaderData,
  useSearch,
  type RouteManifest,
  type RouteModuleRegistry,
} from '@frankenkit/router';
import { createFrankenKitHandler, type ClientAssetManifest } from '@frankenkit/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFrankenKitServerRenderer } from '../server/index.js';
import { FRANKENKIT_HYDRATION_DATA_ID, hydrateFrankenKit } from './index.js';

(globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;

const MANIFEST: RouteManifest = {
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
  errors: [],
  notFounds: [],
};

const CLIENT_MANIFEST: ClientAssetManifest = {
  entryScript: '/app/assets/entry.js',
  entryStyles: [],
  routes: {},
};

function RootLayout(): ReactElement {
  return (
    <div data-testid="layout">
      <Link to="/">Home</Link>
      <Outlet />
    </div>
  );
}

function HomePage(): ReactElement {
  return <h1 data-testid="home">HomePage</h1>;
}

function UserPage(): ReactElement {
  const params = useParams();
  return <h1 data-testid="user">User:{params['id']}</h1>;
}

let activeRoot: Root | undefined;

afterEach(() => {
  if (activeRoot) {
    act(() => {
      activeRoot?.unmount();
    });
    activeRoot = undefined;
  }
  document.body.innerHTML = '';
});

describe('@frankenkit/react/client hydrateFrankenKit', () => {
  it('hydrates server-rendered HTML with lazy route preloading, zero warnings, non-root base, and navigation', async () => {
    const serverModules: RouteModuleRegistry = {
      routes: {
        'routes/index': { default: HomePage },
        'routes/users/[id]': { default: UserPage },
      },
      layouts: {
        'routes/_layout': { default: RootLayout },
      },
    };

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules: serverModules,
      clientManifest: CLIENT_MANIFEST,
      base: '/app/',
      render: createFrankenKitServerRenderer({ manifest: MANIFEST }),
    });

    const res = await handler(new Request('https://example.com/app/users/ada'));
    const html = await res.text();

    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const serverRoot = parsed.getElementById('root');
    const serverData = parsed.getElementById(FRANKENKIT_HYDRATION_DATA_ID);
    expect(serverRoot).not.toBeNull();
    expect(serverData).not.toBeNull();

    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.id = 'root';
    container.innerHTML = serverRoot?.innerHTML ?? '';
    document.body.appendChild(container);

    const dataScript = document.createElement('script');
    dataScript.id = FRANKENKIT_HYDRATION_DATA_ID;
    dataScript.type = 'application/json';
    dataScript.textContent = serverData?.textContent ?? '';
    document.body.appendChild(dataScript);

    const lazyModules: RouteModuleRegistry = {
      routes: {
        'routes/index': () => Promise.resolve({ default: HomePage }),
        'routes/users/[id]': () => Promise.resolve({ default: UserPage }),
      },
      layouts: {
        'routes/_layout': () => Promise.resolve({ default: RootLayout }),
      },
    };

    const onRecoverableError = vi.fn();
    await act(async () => {
      activeRoot = await hydrateFrankenKit({
        manifest: MANIFEST,
        modules: lazyModules,
        container,
        hydrationOptions: { onRecoverableError },
        dataLoading: false,
      });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="user"]')?.textContent).toBe('User:ada');

    const homeLink = container.querySelector('a');
    expect(homeLink?.getAttribute('href')).toBe('/app/');
    await act(async () => {
      homeLink?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
      );
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="home"]')?.textContent).toBe('HomePage');
  });

  it('rejects explicitly when preload fails or hydration data/container is missing', async () => {
    await expect(
      hydrateFrankenKit({
        manifest: MANIFEST,
        modules: { routes: {} },
      }),
    ).rejects.toThrow('Missing FrankenKit hydration data');

    const dataScript = document.createElement('script');
    dataScript.id = FRANKENKIT_HYDRATION_DATA_ID;
    dataScript.type = 'application/json';
    dataScript.textContent = JSON.stringify({
      initialUrl: '/users/ada',
      routeId: 'routes/users/[id]',
      params: { id: 'ada' },
      statusCode: 200,
      base: '/',
    });
    document.body.appendChild(dataScript);

    await expect(
      hydrateFrankenKit({
        manifest: MANIFEST,
        modules: { routes: {} },
      }),
    ).rejects.toThrow('Hydration container element "#root" was not found');

    const container = document.createElement('div');
    container.id = 'root';
    document.body.appendChild(container);

    await expect(
      hydrateFrankenKit({
        manifest: MANIFEST,
        modules: {
          routes: {
            'routes/users/[id]': () => Promise.reject(new Error('ChunkLoadBoom')),
          },
          layouts: {
            'routes/_layout': () => Promise.resolve({ default: RootLayout }),
          },
        },
        container,
      }),
    ).rejects.toThrow('Failed to load route module');
  });

  it('restores initial loaderData without refetching and fetches data on subsequent navigation', async () => {
    function LoaderLayout({ children }: { readonly children?: ReactElement }): ReactElement {
      return (
        <div>
          <Outlet />
          {children}
        </div>
      );
    }

    function LoaderHome(): ReactElement {
      const data = useLoaderData<{ readonly title: string }>();
      const layoutData = useRouteLoaderData<{ readonly app: string }>('routes/_layout');
      return (
        <div>
          <span data-testid="home-data">
            {layoutData?.app}:{data.title}
          </span>
          <Link to="/users/[id]" params={{ id: 'ada' }} search={{ tab: 'bio' }}>
            UserLink
          </Link>
        </div>
      );
    }

    function LoaderUser(): ReactElement {
      const data = useLoaderData<{ readonly name: string }>();
      const search = useSearch<{ readonly tab?: string }>();
      return (
        <span data-testid="user-data">
          {data.name}:{search.tab}
        </span>
      );
    }

    const fetchDataSpy = vi.fn((targetUrl: string) => {
      expect(targetUrl).toBe('/app/users/ada?tab=bio');
      return Promise.resolve({
        loaderData: {
          'routes/_layout': { app: 'FrankenKit' },
          'routes/users/[id]': { name: 'Ada' },
        },
        search: { tab: 'bio' },
      });
    });

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules: {
        layouts: {
          'routes/_layout': {
            default: LoaderLayout,
            loader: () => ({ app: 'FrankenKit' }),
          },
        },
        routes: {
          'routes/index': {
            default: LoaderHome,
            loader: () => ({ title: 'HomeSSR' }),
          },
          'routes/users/[id]': {
            default: LoaderUser,
          },
        },
      },
      clientManifest: { entryScript: '/app/assets/main.js', entryStyles: [], routes: {} },
      base: '/app',
      render: createFrankenKitServerRenderer({ manifest: MANIFEST }),
    });

    const res = await handler(new Request('https://example.com/app/'));
    const html = await res.text();
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const serverRoot = parsed.getElementById('root');
    const serverData = parsed.getElementById(FRANKENKIT_HYDRATION_DATA_ID);

    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.id = 'root';
    container.innerHTML = serverRoot?.innerHTML ?? '';
    document.body.appendChild(container);

    const dataScript = document.createElement('script');
    dataScript.id = FRANKENKIT_HYDRATION_DATA_ID;
    dataScript.type = 'application/json';
    dataScript.textContent = serverData?.textContent ?? '';
    document.body.appendChild(dataScript);

    const onRecoverableError = vi.fn();
    await act(async () => {
      activeRoot = await hydrateFrankenKit({
        manifest: MANIFEST,
        modules: {
          layouts: { 'routes/_layout': () => Promise.resolve({ default: LoaderLayout }) },
          routes: {
            'routes/index': () => Promise.resolve({ default: LoaderHome }),
            'routes/users/[id]': () => Promise.resolve({ default: LoaderUser }),
          },
        },
        container,
        hydrationOptions: { onRecoverableError },
        fetchData: fetchDataSpy,
      });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(fetchDataSpy).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="home-data"]')?.textContent).toBe(
      'FrankenKit:HomeSSR',
    );

    const userLink = container.querySelector('a');
    expect(userLink?.getAttribute('href')).toBe('/app/users/ada?tab=bio');
    await act(async () => {
      userLink?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
      );
      await Promise.resolve();
    });

    expect(fetchDataSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="user-data"]')?.textContent).toBe('Ada:bio');
  });

  it('restores initial actionData from #__FRANKENKIT_DATA__ during hydration', async () => {
    function ActionHome(): ReactElement {
      const actionData = useActionData<{ readonly savedName?: string }>();
      return <div data-testid="hydrated-action">{actionData?.savedName ?? 'none'}</div>;
    }

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules: {
        layouts: { 'routes/_layout': { default: RootLayout } },
        routes: {
          'routes/index': {
            default: ActionHome,
            action: () => ({ savedName: 'HydratedAda' }),
          },
        },
      },
      clientManifest: { entryScript: '/app/assets/main.js', entryStyles: [], routes: {} },
      base: '/app',
      render: createFrankenKitServerRenderer({ manifest: MANIFEST }),
    });

    const postRes = await handler(
      new Request('https://example.com/app/', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      }),
    );
    const html = await postRes.text();
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const serverRoot = parsed.getElementById('root');
    const serverData = parsed.getElementById(FRANKENKIT_HYDRATION_DATA_ID);

    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.id = 'root';
    container.innerHTML = serverRoot?.innerHTML ?? '';
    document.body.appendChild(container);

    const dataScript = document.createElement('script');
    dataScript.id = FRANKENKIT_HYDRATION_DATA_ID;
    dataScript.type = 'application/json';
    dataScript.textContent = serverData?.textContent ?? '';
    document.body.appendChild(dataScript);

    const onRecoverableError = vi.fn();
    await act(async () => {
      activeRoot = await hydrateFrankenKit({
        manifest: MANIFEST,
        modules: {
          layouts: { 'routes/_layout': () => Promise.resolve({ default: RootLayout }) },
          routes: { 'routes/index': () => Promise.resolve({ default: ActionHome }) },
        },
        container,
        hydrationOptions: { onRecoverableError },
        dataLoading: false,
      });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="hydrated-action"]')?.textContent).toBe(
      'HydratedAda',
    );
  });

  it('uses browser history and preserves hash and query string during base-path hydration', async () => {
    window.history.replaceState(null, '', '/app/users/42?tab=1#bio');

    const serverModules: RouteModuleRegistry = {
      routes: {
        'routes/index': { default: HomePage },
        'routes/users/[id]': { default: UserPage },
      },
      layouts: {
        'routes/_layout': { default: RootLayout },
      },
    };

    const handler = createFrankenKitHandler({
      manifest: MANIFEST,
      modules: serverModules,
      clientManifest: CLIENT_MANIFEST,
      base: '/app/',
      render: createFrankenKitServerRenderer({ manifest: MANIFEST }),
    });

    const res = await handler(new Request('https://example.com/app/users/42?tab=1'));
    const html = await res.text();
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const serverRoot = parsed.getElementById('root');
    const serverData = parsed.getElementById(FRANKENKIT_HYDRATION_DATA_ID);

    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.id = 'root';
    container.innerHTML = serverRoot?.innerHTML ?? '';
    document.body.appendChild(container);

    const dataScript = document.createElement('script');
    dataScript.id = FRANKENKIT_HYDRATION_DATA_ID;
    dataScript.type = 'application/json';
    dataScript.textContent = serverData?.textContent ?? '';
    document.body.appendChild(dataScript);

    const lazyModules: RouteModuleRegistry = {
      routes: {
        'routes/index': () => Promise.resolve({ default: HomePage }),
        'routes/users/[id]': () => Promise.resolve({ default: UserPage }),
      },
      layouts: {
        'routes/_layout': () => Promise.resolve({ default: RootLayout }),
      },
    };

    const onRecoverableError = vi.fn();
    await act(async () => {
      activeRoot = await hydrateFrankenKit({
        manifest: MANIFEST,
        modules: lazyModules,
        container,
        hydrationOptions: { onRecoverableError },
        dataLoading: false,
      });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/app/users/42');
    expect(window.location.search).toBe('?tab=1');
    expect(window.location.hash).toBe('#bio');
    expect(container.querySelector('[data-testid="user"]')?.textContent).toBe('User:42');

    const homeLink = container.querySelector('a');
    await act(async () => {
      homeLink?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
      );
      await Promise.resolve();
    });

    expect(window.location.pathname).toBe('/app/');
    expect(container.querySelector('[data-testid="home"]')?.textContent).toBe('HomePage');
  });

  it('hydrates loader-generated 404 without replacing _not-found with the leaf route and preserves layouts', async () => {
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
          parentId: 'routes/_layout',
          layoutIds: ['routes/_layout'],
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
      errors: [],
      notFounds: [
        {
          id: 'routes/_not-found',
          kind: 'not-found',
          scopePath: '/',
          dir: '',
          file: '_not-found.tsx',
          parentLayoutId: 'routes/_layout',
        },
      ],
    };

    function NotFoundPage(): ReactElement {
      return <h1 data-testid="not-found-view">Custom 404 Page</h1>;
    }

    window.history.replaceState(null, '', '/users/missing');

    const handler = createFrankenKitHandler({
      manifest,
      modules: {
        layouts: { 'routes/_layout': { default: RootLayout } },
        routes: {
          'routes/index': { default: HomePage },
          'routes/users/[id]': {
            default: UserPage,
            loader: () => new Response(null, { status: 404 }),
          },
        },
        notFounds: { 'routes/_not-found': { default: NotFoundPage } },
      },
      clientManifest: { entryScript: '/assets/entry.js', entryStyles: [], routes: {} },
      base: '/',
      render: createFrankenKitServerRenderer({ manifest }),
    });

    const res = await handler(new Request('https://example.com/users/missing'));
    expect(res.status).toBe(404);
    const html = await res.text();
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const serverRoot = parsed.getElementById('root');
    const serverData = parsed.getElementById(FRANKENKIT_HYDRATION_DATA_ID);

    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.id = 'root';
    container.innerHTML = serverRoot?.innerHTML ?? '';
    document.body.appendChild(container);

    const dataScript = document.createElement('script');
    dataScript.id = FRANKENKIT_HYDRATION_DATA_ID;
    dataScript.type = 'application/json';
    dataScript.textContent = serverData?.textContent ?? '';
    document.body.appendChild(dataScript);

    const onRecoverableError = vi.fn();
    await act(async () => {
      activeRoot = await hydrateFrankenKit({
        manifest,
        modules: {
          layouts: { 'routes/_layout': () => Promise.resolve({ default: RootLayout }) },
          routes: {
            'routes/index': () => Promise.resolve({ default: HomePage }),
            'routes/users/[id]': () => Promise.resolve({ default: UserPage }),
          },
          notFounds: { 'routes/_not-found': () => Promise.resolve({ default: NotFoundPage }) },
        },
        container,
        hydrationOptions: { onRecoverableError },
        dataLoading: false,
      });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="layout"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="not-found-view"]')?.textContent).toBe(
      'Custom 404 Page',
    );
    expect(container.querySelector('[data-testid="user"]')).toBeNull();

    // Navigating away from the 404 view still works normally
    const homeLink = container.querySelector('a');
    await act(async () => {
      homeLink?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
      );
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="home"]')?.textContent).toBe('HomePage');
  });

  it('hydrates unexpected 500 loader error with custom _error.tsx using useLocation() and <Link>', async () => {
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
          errorId: 'routes/_error',
          isIndex: true,
        },
        {
          id: 'routes/boom',
          path: '/boom',
          file: 'boom.tsx',
          segments: [{ kind: 'static', value: 'boom' }],
          paramNames: [],
          parentId: 'routes/_layout',
          layoutIds: ['routes/_layout'],
          errorId: 'routes/_error',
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
          parentLayoutId: 'routes/_layout',
        },
      ],
      notFounds: [],
    };

    function CustomError({ error }: { readonly error: unknown }): ReactElement {
      const location = useLocation();
      return (
        <section data-testid="error-view">
          <p data-testid="error-message">{error instanceof Error ? error.message : 'err'}</p>
          <p data-testid="error-path">{location.pathname}</p>
          <Link to="/" data-testid="error-home-link">
            Return Home
          </Link>
        </section>
      );
    }

    function BoomPage(): ReactElement {
      return <div data-testid="boom-normal">NormalBoom</div>;
    }

    window.history.replaceState(null, '', '/boom');
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const handler = createFrankenKitHandler({
      manifest,
      modules: {
        layouts: { 'routes/_layout': { default: RootLayout } },
        errors: { 'routes/_error': { default: CustomError } },
        routes: {
          'routes/index': { default: HomePage },
          'routes/boom': {
            default: BoomPage,
            loader: () => {
              throw new Error('TopSecretServerCrash');
            },
          },
        },
      },
      clientManifest: { entryScript: '/assets/entry.js', entryStyles: [], routes: {} },
      base: '/',
      mode: 'production',
      render: createFrankenKitServerRenderer({ manifest }),
    });

    const res = await handler(new Request('https://example.com/boom'));
    expect(res.status).toBe(500);
    const html = await res.text();
    expect(html).not.toContain('TopSecretServerCrash');

    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const serverRoot = parsed.getElementById('root');
    const serverData = parsed.getElementById(FRANKENKIT_HYDRATION_DATA_ID);

    document.body.innerHTML = '';
    const container = document.createElement('div');
    container.id = 'root';
    container.innerHTML = serverRoot?.innerHTML ?? '';
    document.body.appendChild(container);

    const dataScript = document.createElement('script');
    dataScript.id = FRANKENKIT_HYDRATION_DATA_ID;
    dataScript.type = 'application/json';
    dataScript.textContent = serverData?.textContent ?? '';
    document.body.appendChild(dataScript);

    const onRecoverableError = vi.fn();
    await act(async () => {
      activeRoot = await hydrateFrankenKit({
        manifest,
        modules: {
          layouts: { 'routes/_layout': () => Promise.resolve({ default: RootLayout }) },
          errors: { 'routes/_error': () => Promise.resolve({ default: CustomError }) },
          routes: {
            'routes/index': () => Promise.resolve({ default: HomePage }),
            'routes/boom': () => Promise.resolve({ default: BoomPage }),
          },
        },
        container,
        hydrationOptions: { onRecoverableError },
        dataLoading: false,
      });
    });

    consoleSpy.mockRestore();
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="layout"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="error-message"]')?.textContent).toBe(
      'Internal Server Error',
    );
    expect(container.querySelector('[data-testid="error-path"]')?.textContent).toBe('/boom');
    expect(container.querySelector('[data-testid="boom-normal"]')).toBeNull();

    // Clicking <Link> inside _error.tsx recovers cleanly
    const homeLink = container.querySelector('[data-testid="error-home-link"]');
    await act(async () => {
      homeLink?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
      );
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="home"]')?.textContent).toBe('HomePage');
  });
});
