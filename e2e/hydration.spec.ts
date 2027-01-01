import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { expect, test } from '@playwright/test';
import { build as viteBuild } from 'vite';
import type { RouteManifest } from '../packages/frankenkit-router/dist/index.js';
import { createFrankenKitHandler } from '../packages/frankenkit-server/dist/index.js';
import { createFrankenKitServerRenderer } from '../packages/frankenkit-react/dist/server/index.js';

const tempDirs: string[] = [];
const httpServers: Server[] = [];

test.afterEach(async () => {
  await Promise.all(
    httpServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => {
            if (err) reject(err);
            else resolve();
          });
        }),
    ),
  );
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

test('real browser hydrates SSR HTML via hydrateFrankenKit() with zero warnings and supports client navigation', async ({
  page,
}) => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-hydration-e2e-'));
  tempDirs.push(workDir);

  await symlink(
    path.resolve(import.meta.dirname, '../examples/basic/node_modules'),
    path.join(workDir, 'node_modules'),
  );
  await writeFile(path.join(workDir, 'package.json'), '{"type":"module"}\n', 'utf8');

  // Shared route components compiled for both browser client bundle and SSR test handler
  await writeFile(
    path.join(workDir, 'shared-routes.ts'),
    `import { createElement, useState, type ReactElement } from 'react';
    import { Link, Outlet, useParams } from '@frankenkit/router';

    export function RootLayout(): ReactElement {
      return createElement(
        'div',
        null,
        createElement(
          'nav',
          null,
          createElement(Link, { to: '/' }, 'Home'),
          createElement(Link, { to: '/users/[id]', params: { id: 'ada' } }, 'Ada'),
        ),
        createElement(Outlet, null),
      );
    }

    export function HomePage(): ReactElement {
      const [count, setCount] = useState(0);
      return createElement(
        'main',
        null,
        createElement('h1', { 'data-testid': 'heading' }, 'SSR Home'),
        createElement(
          'button',
          {
            'data-testid': 'counter',
            type: 'button',
            onClick: () => setCount((c) => c + 1),
          },
          'Count:' + String(count),
        ),
      );
    }

    export function UserPage(): ReactElement {
      const params = useParams();
      return createElement('h1', { 'data-testid': 'heading' }, 'User:' + (params['id'] ?? ''));
    }\n`,
    'utf8',
  );

  await writeFile(
    path.join(workDir, 'client-entry.tsx'),
    `import { hydrateFrankenKit } from '@frankenkit/react/client';
    import type { RouteManifest } from '@frankenkit/router';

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
      errors: [],
      notFounds: [],
    };

    void hydrateFrankenKit({
      manifest,
      modules: {
        routes: {
          'routes/index': async () => ({ default: (await import('./shared-routes.js')).HomePage }),
          'routes/users/[id]': async () => ({ default: (await import('./shared-routes.js')).UserPage }),
        },
        layouts: {
          'routes/_layout': async () => ({ default: (await import('./shared-routes.js')).RootLayout }),
        },
      },
    });\n`,
    'utf8',
  );

  const prevNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    await viteBuild({
      root: workDir,
      logLevel: 'silent',
      resolve: {
        alias: {
          '@frankenkit/react/client': path.resolve(
            import.meta.dirname,
            '../packages/frankenkit-react/dist/client/index.js',
          ),
          '@frankenkit/router': path.resolve(
            import.meta.dirname,
            '../packages/frankenkit-router/dist/index.js',
          ),
          '@frankenkit/core': path.resolve(
            import.meta.dirname,
            '../packages/frankenkit-core/dist/index.js',
          ),
        },
      },
      build: {
        outDir: 'dist',
        manifest: true,
        rollupOptions: {
          input: path.join(workDir, 'client-entry.tsx'),
        },
      },
    });
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = prevNodeEnv;
    }
  }

  const manifestRaw = await readFile(path.join(workDir, 'dist/.vite/manifest.json'), 'utf8');
  const viteManifest = JSON.parse(manifestRaw) as Record<string, { readonly file: string }>;
  const entryFile = viteManifest['client-entry.tsx']?.file;
  if (!entryFile) {
    throw new Error('Missing client-entry.tsx in Vite manifest.');
  }

  const shared = (await import(path.join(workDir, 'shared-routes.ts'))) as {
    RootLayout: () => never;
    HomePage: () => never;
    UserPage: () => never;
  };

  const routeManifest: RouteManifest = {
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

  const handler = createFrankenKitHandler({
    manifest: routeManifest,
    modules: {
      routes: {
        'routes/index': { default: shared.HomePage },
        'routes/users/[id]': { default: shared.UserPage },
      },
      layouts: {
        'routes/_layout': { default: shared.RootLayout },
      },
    },
    clientManifest: {
      entryScript: `/${entryFile}`,
      entryStyles: [],
      routes: {},
    },
    base: '/',
    render: createFrankenKitServerRenderer({ manifest: routeManifest }),
  });

  const server = createServer((req, res) => {
    void (async () => {
      const reqUrl = `http://127.0.0.1${req.url ?? '/'}`;
      const pathname = new URL(reqUrl).pathname;
      if (pathname.startsWith('/assets/')) {
        const assetPath = path.join(workDir, 'dist', pathname);
        const content = await readFile(assetPath, 'utf8');
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(content);
        return;
      }

      const webRes = await handler(new Request(reqUrl));
      res.writeHead(webRes.status, Object.fromEntries(webRes.headers.entries()));
      if (webRes.body) {
        Readable.fromWeb(webRes.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
      } else {
        res.end();
      }
    })();
  });
  httpServers.push(server);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind hydration E2E server.');
  }
  const baseUrl = `http://127.0.0.1:${String(addr.port)}`;

  const pageErrors: Error[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  await page.goto(`${baseUrl}/`);
  await expect(page.getByTestId('heading')).toHaveText('SSR Home');
  await expect(page.getByTestId('counter')).toHaveText('Count:0');

  // Verify hydration attached interactive event handlers
  await page.getByTestId('counter').click();
  await expect(page.getByTestId('counter')).toHaveText('Count:1');

  // Verify client navigation after hydration
  await page.getByRole('link', { name: 'Ada' }).click();
  await expect(page).toHaveURL(/\/users\/ada$/);
  await expect(page.getByTestId('heading')).toHaveText('User:ada');

  // Verify browser history remains active when hydrating a URL with query string and hash fragment
  await page.goto(`${baseUrl}/users/ada?tab=bio#section-2`);
  await expect(page.getByTestId('heading')).toHaveText('User:ada');
  await expect(page).toHaveURL(/\/users\/ada\?tab=bio#section-2$/);

  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(`${baseUrl}/`);
  await expect(page.getByTestId('heading')).toHaveText('SSR Home');

  await page.goBack();
  await expect(page).toHaveURL(/\/users\/ada\?tab=bio#section-2$/);
  await expect(page.getByTestId('heading')).toHaveText('User:ada');

  await page.goForward();
  await expect(page).toHaveURL(`${baseUrl}/`);
  await expect(page.getByTestId('heading')).toHaveText('SSR Home');

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('real browser hydrates loader 404 and 500 _error.tsx with router hooks and preserved layouts without mismatch', async ({
  page,
}) => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-hydration-errors-e2e-'));
  tempDirs.push(workDir);

  await symlink(
    path.resolve(import.meta.dirname, '../examples/basic/node_modules'),
    path.join(workDir, 'node_modules'),
  );
  await writeFile(path.join(workDir, 'package.json'), '{"type":"module"}\n', 'utf8');

  await writeFile(
    path.join(workDir, 'shared-routes.ts'),
    `import { createElement, type ReactElement } from 'react';
    import { Link, Outlet, useLocation } from '@frankenkit/router';

    export function RootLayout(): ReactElement {
      return createElement(
        'div',
        { 'data-testid': 'root-layout' },
        createElement(
          'nav',
          null,
          createElement(Link, { to: '/' }, 'Home'),
          createElement(Link, { to: '/items/[id]', params: { id: 'missing' } }, 'MissingItem'),
          createElement(Link, { to: '/boom' }, 'Boom'),
        ),
        createElement(Outlet, null),
      );
    }

    export function HomePage(): ReactElement {
      return createElement('h1', { 'data-testid': 'heading' }, 'Home OK');
    }

    export function ItemPage(): ReactElement {
      return createElement('h1', { 'data-testid': 'item-leaf' }, 'Item Leaf Should Not Appear');
    }

    export function NotFoundPage(): ReactElement {
      return createElement('h1', { 'data-testid': 'not-found' }, 'Custom Not Found 404');
    }

    export function ErrorPage({ error }: { readonly error: unknown }): ReactElement {
      const location = useLocation();
      const message = error instanceof Error ? error.message : 'Unknown error';
      return createElement(
        'section',
        { 'data-testid': 'custom-error' },
        createElement('p', { 'data-testid': 'error-message' }, message),
        createElement('p', { 'data-testid': 'error-location' }, location.pathname),
        createElement(Link, { to: '/', 'data-testid': 'error-home-link' }, 'Back Home'),
      );
    }\n`,
    'utf8',
  );

  await writeFile(
    path.join(workDir, 'client-entry.tsx'),
    `import { hydrateFrankenKit } from '@frankenkit/react/client';
    import type { RouteManifest } from '@frankenkit/router';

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
          notFoundId: 'routes/_not-found',
          isIndex: true,
        },
        {
          id: 'routes/items/[id]',
          path: '/items/[id]',
          file: 'items/[id].tsx',
          segments: [
            { kind: 'static', value: 'items' },
            { kind: 'dynamic', name: 'id' },
          ],
          paramNames: ['id'],
          parentId: 'routes/_layout',
          layoutIds: ['routes/_layout'],
          errorId: 'routes/_error',
          notFoundId: 'routes/_not-found',
          isIndex: false,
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
      ],
    };

    void hydrateFrankenKit({
      manifest,
      modules: {
        routes: {
          'routes/index': async () => ({ default: (await import('./shared-routes.js')).HomePage }),
          'routes/items/[id]': async () => ({ default: (await import('./shared-routes.js')).ItemPage }),
          'routes/boom': async () => ({ default: (await import('./shared-routes.js')).ItemPage }),
        },
        layouts: {
          'routes/_layout': async () => ({ default: (await import('./shared-routes.js')).RootLayout }),
        },
        errors: {
          'routes/_error': async () => ({ default: (await import('./shared-routes.js')).ErrorPage }),
        },
        notFounds: {
          'routes/_not-found': async () => ({ default: (await import('./shared-routes.js')).NotFoundPage }),
        },
      },
      dataLoading: false,
    });\n`,
    'utf8',
  );

  const prevNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  try {
    await viteBuild({
      root: workDir,
      logLevel: 'silent',
      resolve: {
        alias: {
          '@frankenkit/react/client': path.resolve(
            import.meta.dirname,
            '../packages/frankenkit-react/dist/client/index.js',
          ),
          '@frankenkit/router': path.resolve(
            import.meta.dirname,
            '../packages/frankenkit-router/dist/index.js',
          ),
          '@frankenkit/core': path.resolve(
            import.meta.dirname,
            '../packages/frankenkit-core/dist/index.js',
          ),
        },
      },
      build: {
        outDir: 'dist',
        manifest: true,
        rollupOptions: {
          input: path.join(workDir, 'client-entry.tsx'),
        },
      },
    });
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = prevNodeEnv;
    }
  }

  const manifestRaw = await readFile(path.join(workDir, 'dist/.vite/manifest.json'), 'utf8');
  const viteManifest = JSON.parse(manifestRaw) as Record<string, { readonly file: string }>;
  const entryFile = viteManifest['client-entry.tsx']?.file;
  if (!entryFile) {
    throw new Error('Missing client-entry.tsx in Vite manifest.');
  }

  const shared = (await import(path.join(workDir, 'shared-routes.ts'))) as {
    RootLayout: () => never;
    HomePage: () => never;
    ItemPage: () => never;
    NotFoundPage: () => never;
    ErrorPage: () => never;
  };

  const routeManifest: RouteManifest = {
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
        notFoundId: 'routes/_not-found',
        isIndex: true,
      },
      {
        id: 'routes/items/[id]',
        path: '/items/[id]',
        file: 'items/[id].tsx',
        segments: [
          { kind: 'static', value: 'items' },
          { kind: 'dynamic', name: 'id' },
        ],
        paramNames: ['id'],
        parentId: 'routes/_layout',
        layoutIds: ['routes/_layout'],
        errorId: 'routes/_error',
        notFoundId: 'routes/_not-found',
        isIndex: false,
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
    ],
  };

  const handler = createFrankenKitHandler({
    manifest: routeManifest,
    modules: {
      routes: {
        'routes/index': { default: shared.HomePage },
        'routes/items/[id]': {
          default: shared.ItemPage,
          loader: () => new Response(null, { status: 404 }),
        },
        'routes/boom': {
          default: shared.ItemPage,
          loader: () => {
            throw new Error('InternalDatabaseSecret');
          },
        },
      },
      layouts: {
        'routes/_layout': { default: shared.RootLayout },
      },
      errors: {
        'routes/_error': { default: shared.ErrorPage },
      },
      notFounds: {
        'routes/_not-found': { default: shared.NotFoundPage },
      },
    },
    clientManifest: {
      entryScript: `/${entryFile}`,
      entryStyles: [],
      routes: {},
    },
    base: '/',
    mode: 'production',
    render: createFrankenKitServerRenderer({ manifest: routeManifest }),
  });

  const server = createServer((req, res) => {
    void (async () => {
      const reqUrl = `http://127.0.0.1${req.url ?? '/'}`;
      const pathname = new URL(reqUrl).pathname;
      if (pathname.startsWith('/assets/')) {
        const assetPath = path.join(workDir, 'dist', pathname);
        const content = await readFile(assetPath, 'utf8');
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(content);
        return;
      }

      const webRes = await handler(new Request(reqUrl));
      res.writeHead(webRes.status, Object.fromEntries(webRes.headers.entries()));
      if (webRes.body) {
        Readable.fromWeb(webRes.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
      } else {
        res.end();
      }
    })();
  });
  httpServers.push(server);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind hydration error E2E server.');
  }
  const baseUrl = `http://127.0.0.1:${String(addr.port)}`;

  const pageErrors: Error[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  // Scenario 1: Loader-generated 404
  const nfResponse = await page.goto(`${baseUrl}/items/missing`);
  expect(nfResponse?.status()).toBe(404);
  await expect(page.getByTestId('root-layout')).toBeVisible();
  await expect(page.getByTestId('not-found')).toHaveText('Custom Not Found 404');
  await expect(page.getByTestId('item-leaf')).toHaveCount(0);
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByTestId('heading')).toHaveText('Home OK');

  // Scenario 2 & 3: Unexpected 500 loader error with custom _error.tsx using useLocation() and <Link>
  const errResponse = await page.goto(`${baseUrl}/boom`);
  expect(errResponse?.status()).toBe(500);
  await expect(page.getByTestId('root-layout')).toBeVisible();
  await expect(page.getByTestId('error-message')).toHaveText('Internal Server Error');
  await expect(page.getByTestId('error-location')).toHaveText('/boom');
  await expect(page.getByTestId('item-leaf')).toHaveCount(0);
  expect(await page.content()).not.toContain('InternalDatabaseSecret');
  await page.getByTestId('error-home-link').click();
  await expect(page.getByTestId('heading')).toHaveText('Home OK');

  expect(pageErrors).toEqual([]);
  const hydrationErrors = consoleErrors.filter((text) =>
    /hydrat|mismatch|didn't match/i.test(text),
  );
  expect(hydrationErrors).toEqual([]);
});
