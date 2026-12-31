import { access, cp, mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RouteManifest } from '@frankenkit/router';
import {
  EMPTY_ROUTE_MANIFEST,
  generateVirtualRoutesModule,
  generateVirtualServerRoutesModule,
  startDevServer,
  VIRTUAL_ROUTES_ID,
  VIRTUAL_SERVER_ROUTES_ID,
  type FrankenKitDevServer,
} from './index.js';
import { linkIsolatedNodeModules } from './test-utils.js';

const tempDirs: string[] = [];
const activeServers: FrankenKitDevServer[] = [];

async function makeTempDir(prefix = 'frankenkit-virtual-routes-'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 8000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out after ${String(timeoutMs)}ms waiting for condition.`);
}

async function copyExampleApp(prefix = 'frankenkit-vite-routes-'): Promise<string> {
  const appDir = await makeTempDir(prefix);
  const exampleDir = path.resolve(import.meta.dirname, '../../../examples/basic');
  await cp(exampleDir, appDir, {
    recursive: true,
    filter: (src) =>
      !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
  });
  await linkIsolatedNodeModules(
    path.join(exampleDir, 'node_modules'),
    path.join(appDir, 'node_modules'),
  );
  return appDir;
}

afterEach(async () => {
  await Promise.all(activeServers.splice(0).map((s) => s.close()));
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

describe('virtual:frankenkit/routes & Vite route HMR', () => {
  it('generates deterministic browser-safe virtual module code for manifests and empty manifests', () => {
    const emptyCode = generateVirtualRoutesModule(EMPTY_ROUTE_MANIFEST, '/tmp/my app/app/routes');
    expect(emptyCode).toContain('export const manifest =');
    expect(emptyCode).toContain('routes: {}');
    expect(emptyCode).not.toContain('node:');
    expect(emptyCode).not.toContain('@frankenkit/router/scanner');

    const manifest: RouteManifest = {
      routes: [
        {
          id: 'routes/(marketing)/pricing',
          path: '/pricing',
          file: '(marketing)/pricing.tsx',
          segments: [{ kind: 'static', value: 'pricing' }],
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

    const routesDir = '/tmp/my app/src/pages';
    const expectedRoutesDir = path.resolve(routesDir).split(path.sep).join('/');
    const code = generateVirtualRoutesModule(manifest, routesDir);
    expect(code).toContain(
      `"routes/(marketing)/pricing": () => import("${expectedRoutesDir}/(marketing)/pricing.tsx")`,
    );
    expect(code).toContain(`"routes/_layout": () => import("${expectedRoutesDir}/_layout.tsx")`);
    expect(code).toContain(`"routes/_error": () => import("${expectedRoutesDir}/_error.tsx")`);
    expect(code).toContain(
      `"routes/_not-found": () => import("${expectedRoutesDir}/_not-found.tsx")`,
    );
  });

  it('serves virtual:frankenkit/routes, generates types, updates on add/delete/rapid edits without restart, and recovers from invalid routes', async () => {
    const appDir = await copyExampleApp();
    const logs: string[] = [];
    const devServer = await startDevServer({
      root: appDir,
      host: '127.0.0.1',
      port: 0,
      handleSignals: false,
      log: (m) => logs.push(m),
      logError: (m) => logs.push(m),
    });
    activeServers.push(devServer);

    const restartSpy = vi.spyOn(devServer.viteServer, 'restart');

    // Initial startup generated .frankenkit/types/ and serves virtual:frankenkit/routes
    expect(await fileExists(path.join(appDir, '.frankenkit/types/routes.d.ts'))).toBe(true);
    expect(
      await fileExists(path.join(appDir, '.frankenkit/types/app/routes/+types/index.d.ts')),
    ).toBe(true);

    const initialResult = await devServer.viteServer.transformRequest(VIRTUAL_ROUTES_ID);
    expect(initialResult?.code).toContain('routes/index');
    expect(initialResult?.code).toContain('routes/about');
    expect(initialResult?.code).toContain('() => import(');

    // Add a new route file -> manifest + types update without restarting Vite server
    const contactPath = path.join(appDir, 'app/routes/contact.tsx');
    await writeFile(
      contactPath,
      'export default function Contact() { return "Contact"; }\n',
      'utf8',
    );

    await waitUntil(async () => {
      const hasDecl = await fileExists(
        path.join(appDir, '.frankenkit/types/app/routes/+types/contact.d.ts'),
      );
      if (!hasDecl) return false;
      const res = await devServer.viteServer.transformRequest(VIRTUAL_ROUTES_ID);
      return res?.code.includes('routes/contact') ?? false;
    });
    expect(restartSpy).not.toHaveBeenCalled();

    // Introduce invalid route -> preserves last valid virtual:frankenkit/routes and .frankenkit/types/
    const badPath = path.join(appDir, 'app/routes/[bad-param].tsx');
    await writeFile(badPath, 'export default function Bad() { return null; }\n', 'utf8');

    await waitUntil(async () => {
      return await fileExists(
        path.join(appDir, '.frankenkit/types/app/routes/+types/contact.d.ts'),
      );
    });
    const stillValid = await devServer.viteServer.transformRequest(VIRTUAL_ROUTES_ID);
    expect(stillValid?.code).toContain('routes/contact');
    expect(stillValid?.code).not.toContain('bad-param');

    // Fix invalid route + remove contact + add faq rapidly -> serialized debounce applies final state
    await unlink(badPath);
    await unlink(contactPath);
    await writeFile(
      path.join(appDir, 'app/routes/faq.tsx'),
      'export default function Faq() { return "FAQ"; }\n',
      'utf8',
    );

    await waitUntil(async () => {
      const contactGone = !(await fileExists(
        path.join(appDir, '.frankenkit/types/app/routes/+types/contact.d.ts'),
      ));
      const faqExists = await fileExists(
        path.join(appDir, '.frankenkit/types/app/routes/+types/faq.d.ts'),
      );
      if (!contactGone || !faqExists) return false;
      const res = await devServer.viteServer.transformRequest(VIRTUAL_ROUTES_ID);
      return (
        (res?.code.includes('routes/faq') ?? false) &&
        !(res?.code.includes('routes/contact') ?? true)
      );
    });

    expect(restartSpy).not.toHaveBeenCalled();
  });

  it('supports custom routesDir configured in frankenkit.config.ts', async () => {
    const appDir = await copyExampleApp('frankenkit-custom-routes-dir-');
    await rm(path.join(appDir, 'app'), { recursive: true, force: true });
    await mkdir(path.join(appDir, 'src/pages'), { recursive: true });
    await writeFile(
      path.join(appDir, 'src/pages/index.tsx'),
      'export default function CustomHome() { return "Custom"; }\n',
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';\nexport default defineConfig({ routesDir: 'src/pages', outDir: 'dist' });\n`,
      'utf8',
    );

    const devServer = await startDevServer({
      root: appDir,
      host: '127.0.0.1',
      port: 0,
      handleSignals: false,
    });
    activeServers.push(devServer);

    expect(
      await fileExists(path.join(appDir, '.frankenkit/types/src/pages/+types/index.d.ts')),
    ).toBe(true);
    const res = await devServer.viteServer.transformRequest(VIRTUAL_ROUTES_ID);
    expect(res?.code).toContain('/src/pages/index.tsx');
  });

  it('detects routesDir creation after startup and ignores unrelated files inside routesDir', async () => {
    const appDir = await copyExampleApp('frankenkit-missing-routes-dir-');
    await rm(path.join(appDir, 'app'), { recursive: true, force: true });

    const devServer = await startDevServer({
      root: appDir,
      host: '127.0.0.1',
      port: 0,
      handleSignals: false,
    });
    activeServers.push(devServer);

    const initialRes = await devServer.viteServer.transformRequest(VIRTUAL_ROUTES_ID);
    expect(initialRes?.code).toContain('routes: {}');

    // Create missing app/routes directory and add index.tsx without restarting Vite
    await mkdir(path.join(appDir, 'app/routes'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      'export default function LateHome() { return "LateHome"; }\n',
      'utf8',
    );

    await waitUntil(async () => {
      const hasDecl = await fileExists(
        path.join(appDir, '.frankenkit/types/app/routes/+types/index.d.ts'),
      );
      if (!hasDecl) return false;
      const res = await devServer.viteServer.transformRequest(VIRTUAL_ROUTES_ID);
      return res?.code.includes('routes/index') ?? false;
    });

    // Adding ignored files (.DS_Store, _helper.ts, styles.css) does not break manifest or add routes
    await writeFile(path.join(appDir, 'app/routes/.DS_Store'), 'junk', 'utf8');
    await writeFile(path.join(appDir, 'app/routes/_helper.ts'), 'export const x = 1;\n', 'utf8');
    await writeFile(path.join(appDir, 'app/routes/styles.css'), 'body {}\n', 'utf8');

    // Adding a real nested route still works afterward
    await mkdir(path.join(appDir, 'app/routes/blog'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/blog/post.tsx'),
      'export default function Post() { return "Post"; }\n',
      'utf8',
    );

    await waitUntil(async () => {
      const res = await devServer.viteServer.transformRequest(VIRTUAL_ROUTES_ID);
      return res?.code.includes('routes/blog/post') ?? false;
    });

    const finalRes = await devServer.viteServer.transformRequest(VIRTUAL_ROUTES_ID);
    expect(finalRes?.code).not.toContain('.DS_Store');
    expect(finalRes?.code).not.toContain('_helper');
    expect(finalRes?.code).not.toContain('styles.css');
  });

  it('generates virtual:frankenkit/server-routes and excludes API/middleware metadata from virtual:frankenkit/routes', async () => {
    const manifest: RouteManifest = {
      routes: [
        {
          id: 'routes/index',
          path: '/',
          file: 'index.tsx',
          segments: [],
          paramNames: [],
          parentId: undefined,
          layoutIds: [],
          errorId: undefined,
          notFoundId: undefined,
          middlewareIds: ['routes/_middleware'],
          isIndex: true,
        },
      ],
      layouts: [],
      errors: [],
      notFounds: [],
      apiRoutes: [
        {
          id: 'routes/api/health/route',
          path: '/api/health',
          file: 'api/health/route.ts',
          segments: [
            { kind: 'static', value: 'api' },
            { kind: 'static', value: 'health' },
          ],
          paramNames: [],
          middlewareIds: ['routes/_middleware'],
        },
      ],
      middlewares: [
        {
          id: 'routes/_middleware',
          scopePath: '/',
          dir: '',
          file: '_middleware.ts',
        },
      ],
    };

    const routesCode = generateVirtualRoutesModule(manifest, '/tmp/app/routes');
    expect(routesCode).not.toContain('apiRoutes');
    expect(routesCode).not.toContain('middlewares');
    expect(routesCode).not.toContain('middlewareIds');
    expect(routesCode).not.toContain('api/health/route.ts');
    expect(routesCode).not.toContain('_middleware.ts');

    const serverRoutesCode = generateVirtualServerRoutesModule(manifest, '/tmp/app/routes');
    expect(serverRoutesCode).toContain('"routes/api/health/route"');
    expect(serverRoutesCode).toContain('"routes/_middleware"');
    expect(serverRoutesCode).toContain('/tmp/app/routes/api/health/route.ts');
    expect(serverRoutesCode).toContain('/tmp/app/routes/_middleware.ts');

    const emptyServerRoutesCode = generateVirtualServerRoutesModule(
      EMPTY_ROUTE_MANIFEST,
      '/tmp/app/routes',
    );
    expect(emptyServerRoutesCode).toContain('export const apiRoutes = [];');
    expect(emptyServerRoutesCode).toContain('export const middlewares = [];');

    // Verify SSR dev environment loads virtual:frankenkit/server-routes while client environment blocks it
    const appDir = await copyExampleApp('frankenkit-server-routes-dev-');
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';\nexport default defineConfig({ ssr: true });\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'app/routes/_middleware.ts'),
      `export default async function mw(_ctx: unknown, next: () => Promise<Response>) { return next(); }\n`,
      'utf8',
    );
    await mkdir(path.join(appDir, 'app/routes/api/ping'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/api/ping/route.ts'),
      `export function GET() { return Response.json({ ok: true }); }\n`,
      'utf8',
    );

    const devServer = await startDevServer({
      root: appDir,
      port: 0,
      log: vi.fn(),
      logError: vi.fn(),
    });
    activeServers.push(devServer);

    const ssrRes =
      await devServer.viteServer.environments.ssr.transformRequest(VIRTUAL_SERVER_ROUTES_ID);
    expect(ssrRes?.code).toContain('routes/api/ping/route');
    expect(ssrRes?.code).toContain('routes/_middleware');

    const clientRoutesRes =
      await devServer.viteServer.environments.client.transformRequest(VIRTUAL_ROUTES_ID);
    expect(clientRoutesRes?.code).not.toContain('api/ping/route');
    expect(clientRoutesRes?.code).not.toContain('_middleware');

    await expect(
      devServer.viteServer.environments.client.transformRequest(VIRTUAL_SERVER_ROUTES_ID),
    ).rejects.toThrow('cannot be imported in the client environment');
  });
});
