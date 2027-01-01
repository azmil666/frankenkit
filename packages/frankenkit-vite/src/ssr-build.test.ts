import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FrankenKitError } from '@frankenkit/core';
import { createFrankenKitHandler } from '@frankenkit/server';
import type { Manifest } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildClientAssetManifest,
  buildProject,
  isClientOnlyFile,
  isServerOnlyFile,
} from './index.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'frankenkit-ssr-build-test-'): Promise<string> {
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

/**
 * Creates a temporary FrankenKit project with `node_modules` linked from `examples/basic`
 * plus `@frankenkit/react` and `@frankenkit/server` workspace packages.
 */
async function createSsrFixtureApp(prefix = 'frankenkit-ssr-app-'): Promise<string> {
  const appDir = await makeTempDir(prefix);
  const repoRoot = path.resolve(import.meta.dirname, '../../..');
  const exampleDir = path.join(repoRoot, 'examples/basic');

  await cp(exampleDir, appDir, {
    recursive: true,
    filter: (src) =>
      !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
  });

  const nmDir = path.join(appDir, 'node_modules');
  await mkdir(nmDir, { recursive: true });
  const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
  const exampleNm = path.join(exampleDir, 'node_modules');
  const entries = await readdir(exampleNm);
  for (const entry of entries) {
    if (entry === '@frankenkit') {
      continue;
    }
    await symlink(path.join(exampleNm, entry), path.join(nmDir, entry), dirSymlinkType);
  }

  const frankenkitScopeDir = path.join(nmDir, '@frankenkit');
  await mkdir(frankenkitScopeDir, { recursive: true });
  await symlink(
    path.join(repoRoot, 'packages/frankenkit-core'),
    path.join(frankenkitScopeDir, 'core'),
    dirSymlinkType,
  );
  await symlink(
    path.join(repoRoot, 'packages/frankenkit-router'),
    path.join(frankenkitScopeDir, 'router'),
    dirSymlinkType,
  );
  await symlink(
    path.join(repoRoot, 'packages/frankenkit-vite'),
    path.join(frankenkitScopeDir, 'vite'),
    dirSymlinkType,
  );
  await symlink(
    path.join(repoRoot, 'packages/frankenkit-server'),
    path.join(frankenkitScopeDir, 'server'),
    dirSymlinkType,
  );
  await symlink(
    path.join(repoRoot, 'packages/frankenkit-react'),
    path.join(frankenkitScopeDir, 'react'),
    dirSymlinkType,
  );

  await writeFile(
    path.join(appDir, 'frankenkit.config.ts'),
    `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  ssr: true,
});
`,
  );

  await writeFile(
    path.join(appDir, 'src/main.tsx'),
    `import { hydrateFrankenKit } from '@frankenkit/react/client';
import routes from 'virtual:frankenkit/routes';
import './index.css';

hydrateFrankenKit({
  manifest: routes.manifest,
  modules: routes.modules,
});
`,
  );

  return appDir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

describe('@frankenkit/vite M5 Phase 5.3 SSR build & boundaries', () => {
  it('builds client and server outputs, generates ClientAssetManifest, and executes real SSR handler', async () => {
    const appDir = await createSsrFixtureApp('frankenkit-ssr-e2e-');

    await writeFile(
      path.join(appDir, 'app/routes/route-style.css'),
      `.ssr-home { color: rgb(10, 20, 30); }\n`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `import './route-style.css';
export default function HomePage() {
  return <main className="ssr-home"><h1>Home SSR</h1></main>;
}
`,
    );
    await mkdir(path.join(appDir, 'app/routes/users'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/users/[id].tsx'),
      `import { useParams } from '@frankenkit/router';
export default function UserPage() {
  const { id } = useParams();
  return <section><h1>User {id}</h1></section>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/_not-found.tsx'),
      `export default function NotFoundPage() {
  return <h1>Custom 404 SSR</h1>;
}
`,
    );

    const result = await buildProject({
      root: appDir,
      base: '/app/',
      logLevel: 'silent',
    });

    expect(result.ssr).toBe(true);
    expect(result.base).toBe('/app/');
    const clientOutDir = result.clientOutDir ?? '';
    const serverEntry = result.serverEntry ?? '';
    expect(clientOutDir).toBe(path.join(result.outDirAbsolute, 'client'));
    expect(serverEntry).toBe(path.join(result.outDirAbsolute, 'server', 'index.js'));

    expect(await fileExists(path.join(clientOutDir, 'index.html'))).toBe(true);
    expect(await fileExists(path.join(clientOutDir, '.vite', 'manifest.json'))).toBe(true);
    expect(await fileExists(serverEntry)).toBe(true);

    // Dynamically import the built server entry and run createFrankenKitHandler
    const serverMod = (await import(pathToFileURL(serverEntry).href)) as {
      default: Parameters<typeof createFrankenKitHandler>[0];
    };
    const serverBuild = serverMod.default;

    expect(serverBuild.base).toBe('/app/');
    expect(serverBuild.clientManifest.entryScript).toMatch(/^\/app\/assets\/.+\.js$/);
    expect(serverBuild.clientManifest.entryStyles.length).toBeGreaterThan(0);
    expect(serverBuild.clientManifest.entryStyles[0]).toMatch(/^\/app\/assets\/.+\.css$/);

    const homeAssets = serverBuild.clientManifest.routes['routes/index'];
    expect(homeAssets).toBeDefined();
    expect(homeAssets?.js[0]).toMatch(/^\/app\/assets\/.+\.js$/);
    expect(homeAssets?.css[0]).toMatch(/^\/app\/assets\/.+\.css$/);

    const handler = createFrankenKitHandler(serverBuild);

    const homeRes = await handler(new Request('http://localhost/app/'));
    expect(homeRes.status).toBe(200);
    expect(homeRes.headers.get('content-type')).toContain('text/html');
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain('Home SSR');
    expect(homeHtml).toContain(serverBuild.clientManifest.entryScript);

    const userRes = await handler(new Request('http://localhost/app/users/42'));
    expect(userRes.status).toBe(200);
    const userHtml = await userRes.text();
    expect(userHtml).toContain('User <!-- -->42');

    const missingRes = await handler(new Request('http://localhost/app/does-not-exist'));
    expect(missingRes.status).toBe(404);
    const missingHtml = await missingRes.text();
    expect(missingHtml).toContain('Custom 404 SSR');
  });

  it('emits multi-layout, leaf, and _not-found CSS without duplicates or unrelated route CSS in a real SSR build', async () => {
    const appDir = await createSsrFixtureApp('frankenkit-ssr-links-real-');

    await mkdir(path.join(appDir, 'app/routes/dashboard'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/root-layout.css'),
      `.root-shell { padding: 8px; }\n`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/dashboard/dash-layout.css'),
      `.dash-shell { display: grid; }\n`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/dashboard/dash-page.css'),
      `.dash-page { color: rgb(1, 2, 3); }\n`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/not-found.css'),
      `.not-found-page { color: rgb(9, 8, 7); }\n`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/other.css'),
      `.other-page { color: rgb(5, 5, 5); }\n`,
    );

    await writeFile(
      path.join(appDir, 'app/routes/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
import './root-layout.css';
export default function RootLayout() {
  return <div className="root-shell"><Outlet /></div>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/dashboard/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
import './dash-layout.css';
export default function DashLayout() {
  return <section className="dash-shell"><Outlet /></section>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/dashboard/index.tsx'),
      `import './dash-page.css';
export default function DashPage() {
  return <h1 className="dash-page">Dashboard</h1>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/_not-found.tsx'),
      `import './not-found.css';
export default function NotFoundPage() {
  return <h1 className="not-found-page">Missing 404</h1>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/other.tsx'),
      `import './other.css';
export default function OtherPage() {
  return <h1 className="other-page">Other</h1>;
}
`,
    );

    const result = await buildProject({
      root: appDir,
      base: '/app/',
      logLevel: 'silent',
    });

    const serverEntry = result.serverEntry ?? '';
    const serverMod = (await import(pathToFileURL(serverEntry).href)) as {
      default: Parameters<typeof createFrankenKitHandler>[0];
    };
    const serverBuild = serverMod.default;
    const { entryStyles, routes } = serverBuild.clientManifest;

    const rootLayoutCss = (routes['routes/_layout']?.css ?? []).filter(
      (c) => !entryStyles.includes(c),
    );
    const dashLayoutCss = (routes['routes/dashboard/_layout']?.css ?? []).filter(
      (c) => !entryStyles.includes(c),
    );
    const dashIndexCss = (routes['routes/dashboard/index']?.css ?? []).filter(
      (c) => !entryStyles.includes(c),
    );
    const notFoundCss = (routes['routes/_not-found']?.css ?? []).filter(
      (c) => !entryStyles.includes(c),
    );
    const otherCss = (routes['routes/other']?.css ?? []).filter((c) => !entryStyles.includes(c));

    expect(rootLayoutCss.length).toBeGreaterThan(0);
    expect(dashLayoutCss.length).toBeGreaterThan(0);
    expect(dashIndexCss.length).toBeGreaterThan(0);
    expect(notFoundCss.length).toBeGreaterThan(0);
    expect(otherCss.length).toBeGreaterThan(0);

    const handler = createFrankenKitHandler(serverBuild);

    const dashRes = await handler(new Request('http://localhost/app/dashboard'));
    expect(dashRes.status).toBe(200);
    const dashHtml = await dashRes.text();
    const dashStylesheets = [...dashHtml.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(new Set(dashStylesheets).size).toBe(dashStylesheets.length);
    for (const css of [...rootLayoutCss, ...dashLayoutCss, ...dashIndexCss]) {
      expect(dashStylesheets).toContain(css);
    }
    for (const css of otherCss) {
      expect(dashStylesheets).not.toContain(css);
    }
    for (const css of notFoundCss) {
      expect(dashStylesheets).not.toContain(css);
    }

    const nfRes = await handler(new Request('http://localhost/app/no-such-page'));
    expect(nfRes.status).toBe(404);
    const nfHtml = await nfRes.text();
    const nfStylesheets = [...nfHtml.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(new Set(nfStylesheets).size).toBe(nfStylesheets.length);
    for (const css of [...rootLayoutCss, ...notFoundCss]) {
      expect(nfStylesheets).toContain(css);
    }
    for (const css of [...dashIndexCss, ...otherCss]) {
      expect(nfStylesheets).not.toContain(css);
    }
  });

  it('maps transitive CSS and modulepreload dependencies in buildClientAssetManifest', () => {
    const viteManifest: Manifest = {
      'index.html': {
        file: 'assets/main-abc.js',
        isEntry: true,
        css: ['assets/main-abc.css'],
        imports: ['_shared-123.js'],
      },
      '_shared-123.js': {
        file: 'assets/shared-123.js',
        css: ['assets/shared-123.css'],
      },
      'app/routes/index.tsx': {
        file: 'assets/index-route.js',
        isDynamicEntry: true,
        css: ['assets/index-route.css'],
        imports: ['_shared-123.js'],
      },
    };

    const clientManifest = buildClientAssetManifest({
      viteManifest,
      routeManifest: {
        routes: [
          {
            id: 'index',
            file: 'index.tsx',
            path: '/',
            segments: [],
            layoutIds: [],
            errorIds: [],
            score: [0],
          },
        ],
        layouts: [],
        errors: [],
        notFounds: [],
      },
      projectRoot: '/project',
      routesDirAbsolute: '/project/app/routes',
      base: '/sub',
    });

    expect(clientManifest.entryScript).toBe('/sub/assets/main-abc.js');
    expect(clientManifest.entryStyles).toEqual([
      '/sub/assets/main-abc.css',
      '/sub/assets/shared-123.css',
    ]);
    expect(clientManifest.routes['index']).toEqual({
      js: ['/sub/assets/index-route.js'],
      css: ['/sub/assets/index-route.css', '/sub/assets/shared-123.css'],
      preloads: ['/sub/assets/shared-123.js'],
    });
  });

  it('blocks frankenkit/server-only and *.server.* imports in client builds (direct, transitive, aliased, query)', async () => {
    expect(isServerOnlyFile('db.server.ts')).toBe(true);
    expect(isServerOnlyFile('./db.server.ts?v=123')).toBe(true);
    expect(isServerOnlyFile('server.ts')).toBe(false);
    expect(isClientOnlyFile('widget.client.tsx')).toBe(true);
    expect(isClientOnlyFile('client.ts')).toBe(false);

    // 1. Direct frankenkit/server-only in route
    const app1 = await createSsrFixtureApp('frankenkit-boundary-server-only-');
    await writeFile(
      path.join(app1, 'app/routes/index.tsx'),
      `import 'frankenkit/server-only';
export default function Home() { return <h1>Home</h1>; }
`,
    );
    await expect(buildProject({ root: app1, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });

    // 2. Transitive *.server.ts with query string in client route
    const app2 = await createSsrFixtureApp('frankenkit-boundary-dot-server-');
    await writeFile(path.join(app2, 'src/db.server.ts'), `export const secret = 'top-secret';\n`);
    await writeFile(
      path.join(app2, 'src/helper.ts'),
      `export { secret } from './db.server.ts?raw=0';\n`,
    );
    await writeFile(
      path.join(app2, 'app/routes/index.tsx'),
      `import { secret } from '../../src/helper.js';
export default function Home() { return <h1>{secret}</h1>; }
`,
    );
    await expect(buildProject({ root: app2, logLevel: 'silent' })).rejects.toBeInstanceOf(
      FrankenKitError,
    );

    // 3. Aliased *.server.ts in vite.config.ts
    const app3 = await createSsrFixtureApp('frankenkit-boundary-alias-');
    await writeFile(path.join(app3, 'src/secret.server.ts'), `export const token = 'abc';\n`);
    await writeFile(
      path.join(app3, 'vite.config.ts'),
      `import path from 'node:path';
import { defineConfig } from 'vite';
import { frankenkit } from '@frankenkit/vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  plugins: [frankenkit({ config: frankenkitConfig })],
  resolve: {
    alias: {
      '@secret': path.resolve(import.meta.dirname, 'src/secret.server.ts'),
    },
  },
});
`,
    );
    await writeFile(
      path.join(app3, 'app/routes/index.tsx'),
      `import { token } from '@secret';
export default function Home() { return <h1>{token}</h1>; }
`,
    );
    await expect(buildProject({ root: app3, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });
  });

  it('allows frankenkit/server-only and *.server.* in SSR and blocks frankenkit/client-only and *.client.* in SSR', async () => {
    // Positive: frankenkit/server-only and *.server.ts succeed in SSR build
    const okApp = await createSsrFixtureApp('frankenkit-boundary-ssr-ok-');
    await writeFile(path.join(okApp, 'src/db.server.ts'), `export const dbOk = 'ok';\n`);
    await writeFile(
      path.join(okApp, 'src/server-entry-ok.ts'),
      `import 'frankenkit/server-only';
export { dbOk } from './db.server.js';
`,
    );
    await writeFile(
      path.join(okApp, 'vite.config.ts'),
      `import path from 'node:path';
import { defineConfig } from 'vite';
import { frankenkit } from '@frankenkit/vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  plugins: [frankenkit({ config: frankenkitConfig })],
  environments: {
    ssr: {
      build: {
        rolldownOptions: {
          input: path.resolve(import.meta.dirname, 'src/server-entry-ok.ts'),
        },
      },
    },
  },
});
`,
    );
    const okResult = await buildProject({ root: okApp, logLevel: 'silent' });
    expect(okResult.ssr).toBe(true);
    const okServerEntry = okResult.serverEntry ?? '';
    const okServerMod = (await import(pathToFileURL(okServerEntry).href)) as { dbOk: string };
    expect(okServerMod.dbOk).toBe('ok');

    // Negative 1: *.client.ts blocked in SSR
    const appDir = await createSsrFixtureApp('frankenkit-boundary-ssr-');
    await writeFile(path.join(appDir, 'src/browser.client.ts'), `export const dom = true;\n`);
    await writeFile(
      path.join(appDir, 'src/server-entry-bad.ts'),
      `import 'frankenkit/server-only';
import './browser.client.js';
export const bad = true;
`,
    );
    await writeFile(
      path.join(appDir, 'vite.config.ts'),
      `import path from 'node:path';
import { defineConfig } from 'vite';
import { frankenkit } from '@frankenkit/vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  plugins: [frankenkit({ config: frankenkitConfig })],
  environments: {
    ssr: {
      build: {
        rolldownOptions: {
          input: path.resolve(import.meta.dirname, 'src/server-entry-bad.ts'),
        },
      },
    },
  },
});
`,
    );

    await expect(buildProject({ root: appDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });

    // Negative 2: frankenkit/client-only blocked in SSR
    const appDir2 = await createSsrFixtureApp('frankenkit-boundary-ssr-client-only-');
    await writeFile(
      path.join(appDir2, 'src/server-entry-client-only.ts'),
      `import 'frankenkit/client-only';
export const bad = true;
`,
    );
    await writeFile(
      path.join(appDir2, 'vite.config.ts'),
      `import path from 'node:path';
import { defineConfig } from 'vite';
import { frankenkit } from '@frankenkit/vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  plugins: [frankenkit({ config: frankenkitConfig })],
  environments: {
    ssr: {
      build: {
        rolldownOptions: {
          input: path.resolve(import.meta.dirname, 'src/server-entry-client-only.ts'),
        },
      },
    },
  },
});
`,
    );

    await expect(buildProject({ root: appDir2, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });
  });

  it('preserves non-SSR buildProject() behavior when ssr is false or omitted', async () => {
    const appDir = await createSsrFixtureApp('frankenkit-non-ssr-regression-');
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  ssr: false,
});
`,
    );

    const result = await buildProject({
      root: appDir,
      logLevel: 'silent',
    });

    expect(result.ssr).toBe(false);
    expect(result.clientOutDir).toBeUndefined();
    expect(result.serverEntry).toBeUndefined();
    expect(await fileExists(path.join(result.outDirAbsolute, 'index.html'))).toBe(true);
    expect(await fileExists(path.join(result.outDirAbsolute, 'server', 'index.js'))).toBe(false);
  });

  it('rejects outDir resolving to projectRoot when ssr is enabled', async () => {
    const appDir = await createSsrFixtureApp('frankenkit-ssr-unsafe-outdir-');
    await expect(
      buildProject({
        root: appDir,
        outDir: '.',
        logLevel: 'silent',
      }),
    ).rejects.toMatchObject({
      code: 'FRANKENKIT_INVALID_CONFIG',
    });
  });

  it('detects multi-dot .server.* and .client.* filenames and blocks multi-dot forbidden modules in Vite builds', async () => {
    const serverCases = [
      'helper.server.ts',
      'helper.server.tsx',
      'helper.server.module.css',
      'helper.server.d.ts',
      'src\\nested\\helper.server.module.css?inline',
    ];
    for (const file of serverCases) {
      expect(isServerOnlyFile(file), file).toBe(true);
      expect(isClientOnlyFile(file), file).toBe(false);
    }

    const clientCases = [
      'helper.client.ts',
      'helper.client.tsx',
      'helper.client.module.css',
      'helper.client.d.ts',
      'src\\nested\\helper.client.module.css#hash',
    ];
    for (const file of clientCases) {
      expect(isClientOnlyFile(file), file).toBe(true);
      expect(isServerOnlyFile(file), file).toBe(false);
    }

    const neutralCases = ['server.ts', 'client.ts', 'my-server.ts', 'client-helper.ts'];
    for (const file of neutralCases) {
      expect(isServerOnlyFile(file), file).toBe(false);
      expect(isClientOnlyFile(file), file).toBe(false);
    }

    const appDir = await createSsrFixtureApp('frankenkit-boundary-multidot-');
    await writeFile(path.join(appDir, 'src/styles.server.module.css'), `.secret { color: red; }\n`);
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `import styles from '../../src/styles.server.module.css';
export default function Home() { return <h1 className={styles['secret']}>Hi</h1>; }
`,
    );

    await expect(buildProject({ root: appDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });
  });

  it('supports custom outDir, emptyOutDir safety, sourcemap/minify, explicit vite.config.ts wiring, and nested layout/boundary manifest entries', async () => {
    const appDir = await createSsrFixtureApp('frankenkit-ssr-advanced-');

    await writeFile(
      path.join(appDir, 'vite.config.ts'),
      `import { defineConfig } from 'vite';
import { frankenkit } from '@frankenkit/vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  plugins: [frankenkit({ config: frankenkitConfig })],
});
`,
    );

    await mkdir(path.join(appDir, 'app/routes/dashboard'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
export default function RootLayout() { return <div data-root="1"><Outlet /></div>; }
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/_error.tsx'),
      `export default function RootError() { return <h1>Root Error</h1>; }
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/_not-found.tsx'),
      `export default function RootNotFound() { return <h1>Root 404</h1>; }
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/dashboard/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
export default function DashboardLayout() { return <section><Outlet /></section>; }
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/dashboard/index.tsx'),
      `export default function DashboardPage() { return <h2>Dashboard</h2>; }
`,
    );

    const externalOutDir = await makeTempDir('frankenkit-ssr-external-out-');
    const sentinelFile = path.join(externalOutDir, 'keep-me.txt');
    await writeFile(sentinelFile, 'do-not-delete\n');

    const result = await buildProject({
      root: appDir,
      outDir: externalOutDir,
      sourcemap: true,
      minify: false,
      logLevel: 'silent',
    });

    expect(result.ssr).toBe(true);
    expect(result.outDirAbsolute).toBe(externalOutDir);
    expect(result.clientOutDir).toBe(path.join(externalOutDir, 'client'));
    expect(result.serverEntry).toBe(path.join(externalOutDir, 'server', 'index.js'));

    // External outDir sentinel preserved when emptyOutDir is undefined
    expect(await fileExists(sentinelFile)).toBe(true);

    // Sourcemaps emitted in both client and server outputs, and minify: false preserves readable formatting
    const clientAssets = await readdir(path.join(result.clientOutDir ?? '', 'assets'));
    expect(clientAssets.some((f) => f.endsWith('.js.map'))).toBe(true);
    const serverDir = path.dirname(result.serverEntry ?? '');
    const serverFiles = await readdir(serverDir);
    expect(serverFiles.some((f) => f.endsWith('.js.map'))).toBe(true);
    const serverCode = await readFile(result.serverEntry ?? '', 'utf8');
    expect(serverCode).toContain('var clientManifest =');
    const serverAssets = await readdir(path.join(serverDir, 'assets'));
    const dashboardServerChunk = serverAssets.find(
      (f) => f.startsWith('dashboard-') && f.endsWith('.js'),
    );
    expect(dashboardServerChunk).toBeDefined();
    const dashboardServerCode = await readFile(
      path.join(serverDir, 'assets', dashboardServerChunk ?? ''),
      'utf8',
    );
    expect(dashboardServerCode).toContain('DashboardPage');

    // Real generated ClientAssetManifest contains nested layouts and boundaries
    const serverMod = (await import(pathToFileURL(result.serverEntry ?? '').href)) as {
      default: Parameters<typeof createFrankenKitHandler>[0];
    };
    const { routes } = serverMod.default.clientManifest;
    expect(routes['routes/_layout']?.js[0]).toMatch(/^\/assets\/.+\.js$/);
    expect(routes['routes/dashboard/_layout']?.js[0]).toMatch(/^\/assets\/.+\.js$/);
    expect(routes['routes/dashboard/index']?.js[0]).toMatch(/^\/assets\/.+\.js$/);
    expect(routes['routes/_error']?.js[0]).toMatch(/^\/assets\/.+\.js$/);
    expect(routes['routes/_not-found']?.js[0]).toMatch(/^\/assets\/.+\.js$/);
  });

  it('respects explicit buildProject({ ssr }) overrides when vite.config.ts is present', async () => {
    const appDir = await createSsrFixtureApp('frankenkit-ssr-override-');

    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  ssr: false,
});
`,
    );
    await writeFile(
      path.join(appDir, 'vite.config.ts'),
      `import { frankenkit } from '@frankenkit/vite';
import { defineConfig } from 'vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  base: '/custom/',
  plugins: [frankenkit({ config: { ...frankenkitConfig, ssr: false } })],
});
`,
    );

    // 1. Omitted ssr option preserves SPA build from frankenkit.config.ts / vite.config.ts
    const defaultSpaResult = await buildProject({ root: appDir, logLevel: 'silent' });
    expect(defaultSpaResult.ssr).toBe(false);
    expect(defaultSpaResult.base).toBe('/custom/');
    expect(await fileExists(path.join(defaultSpaResult.outDirAbsolute, 'index.html'))).toBe(true);

    // 2. Explicit ssr: true overrides vite.config.ts ssr: false while preserving Vite settings (base)
    const forcedSsrResult = await buildProject({
      root: appDir,
      ssr: true,
      logLevel: 'silent',
    });
    expect(forcedSsrResult.ssr).toBe(true);
    expect(forcedSsrResult.base).toBe('/custom/');
    expect(forcedSsrResult.clientOutDir).toBe(path.join(forcedSsrResult.outDirAbsolute, 'client'));
    expect(forcedSsrResult.serverEntry).toBe(
      path.join(forcedSsrResult.outDirAbsolute, 'server', 'index.js'),
    );
    expect(await fileExists(forcedSsrResult.serverEntry ?? '')).toBe(true);

    // 3. Explicit ssr: false overrides vite.config.ts / frankenkit.config.ts ssr: true
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  ssr: true,
});
`,
    );
    await writeFile(
      path.join(appDir, 'vite.config.ts'),
      `import { frankenkit } from '@frankenkit/vite';
import { defineConfig } from 'vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  base: '/custom/',
  plugins: [frankenkit({ config: frankenkitConfig })],
});
`,
    );

    const forcedSpaResult = await buildProject({
      root: appDir,
      outDir: 'dist-spa',
      ssr: false,
      logLevel: 'silent',
    });
    expect(forcedSpaResult.ssr).toBe(false);
    expect(forcedSpaResult.base).toBe('/custom/');
    expect(forcedSpaResult.clientOutDir).toBeUndefined();
    expect(forcedSpaResult.serverEntry).toBeUndefined();
    expect(await fileExists(path.join(forcedSpaResult.outDirAbsolute, 'index.html'))).toBe(true);
    expect(
      await fileExists(path.join(forcedSpaResult.outDirAbsolute, 'client', 'index.html')),
    ).toBe(false);
  });

  it('bundles API routes and middleware into SSR server output while keeping client output isolated', async () => {
    const appDir = await createSsrFixtureApp('frankenkit-m7-2-isolation-');

    await writeFile(
      path.join(appDir, 'app/routes/_middleware.ts'),
      `export default async function mw(_ctx: unknown, next: () => Promise<Response>) {
  const marker = '__MIDDLEWARE_SECRET_ONLY__';
  const res = await next();
  res.headers.set('x-mw', marker);
  return res;
}
`,
    );
    await mkdir(path.join(appDir, 'app/routes/api/items'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/api/items/route.ts'),
      `export const csrf = false;
export function GET() {
  return Response.json({ token: '__API_SECRET_ONLY__' });
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `export async function loader() {
  const secret = process.env['LOADER_SECRET_KEY'] ?? 'fallback';
  return { secret };
}
export default function HomePage() {
  const pub = import.meta.env.VITE_PUBLIC_LABEL ?? 'frankenkit';
  const mode = process.env.NODE_ENV;
  return <main>{pub}:{mode}</main>;
}
`,
    );

    const result = await buildProject({ root: appDir, logLevel: 'silent' });
    expect(result.ssr).toBe(true);

    const serverMod = (await import(pathToFileURL(result.serverEntry ?? '').href)) as {
      default: {
        serverRoutes?: {
          apiRoutes: ReadonlyArray<{ readonly id: string; readonly path: string }>;
          middlewares: ReadonlyArray<{ readonly id: string; readonly scopePath: string }>;
          modules: {
            apiRoutes: Record<string, () => Promise<{ GET?: () => Response; csrf?: boolean }>>;
            middlewares: Record<string, () => Promise<{ default?: unknown }>>;
          };
        };
      };
    };

    const serverRoutes = serverMod.default.serverRoutes;
    expect(serverRoutes?.apiRoutes.map((r) => r.path)).toEqual(['/api/items']);
    expect(serverRoutes?.middlewares.map((m) => m.scopePath)).toEqual(['/']);

    const apiMod = await serverRoutes?.modules.apiRoutes['routes/api/items/route']?.();
    expect(apiMod?.csrf).toBe(false);
    expect(typeof apiMod?.GET).toBe('function');

    const mwMod = await serverRoutes?.modules.middlewares['routes/_middleware']?.();
    expect(typeof mwMod?.default).toBe('function');

    // Inspect every emitted client JS file to prove zero API/middleware/loader secret leakage
    const clientAssetsDir = path.join(result.clientOutDir ?? '', 'assets');
    const clientAssetFiles = await readdir(clientAssetsDir);
    for (const file of clientAssetFiles) {
      if (!file.endsWith('.js')) {
        continue;
      }
      const code = await readFile(path.join(clientAssetsDir, file), 'utf8');
      expect(code).not.toContain('__API_SECRET_ONLY__');
      expect(code).not.toContain('__MIDDLEWARE_SECRET_ONLY__');
      expect(code).not.toContain('LOADER_SECRET_KEY');
    }
  });

  it('rejects server routes in ssr: false, client imports of route/middleware, invalid csrf exports, and client process.env secrets', async () => {
    // 1. ssr: false with route.ts -> FRANKENKIT_SSR_REQUIRED
    const spaDir = await createSsrFixtureApp('frankenkit-m7-2-spa-err-');
    await writeFile(
      path.join(spaDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';\nexport default defineConfig({ ssr: false });\n`,
    );
    await mkdir(path.join(spaDir, 'app/routes/api/ping'), { recursive: true });
    await writeFile(
      path.join(spaDir, 'app/routes/api/ping/route.ts'),
      `export function GET() { return new Response('ok'); }\n`,
    );
    await expect(buildProject({ root: spaDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_SSR_REQUIRED',
    });

    // 2. Client import of _middleware.ts -> FRANKENKIT_BOUNDARY_VIOLATION
    const importMwDir = await createSsrFixtureApp('frankenkit-m7-2-import-mw-');
    await writeFile(
      path.join(importMwDir, 'app/routes/_middleware.ts'),
      `export default async function mw(_ctx: unknown, next: () => Promise<Response>) { return next(); }\n`,
    );
    await writeFile(
      path.join(importMwDir, 'app/routes/index.tsx'),
      `import mw from './_middleware';\nexport default function Home() { return <div>{String(Boolean(mw))}</div>; }\n`,
    );
    await expect(buildProject({ root: importMwDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });

    // 3. Client process.env.SECRET -> FRANKENKIT_BOUNDARY_VIOLATION
    const envLeakDir = await createSsrFixtureApp('frankenkit-m7-2-env-leak-');
    await writeFile(
      path.join(envLeakDir, 'app/routes/index.tsx'),
      `export default function Home() { return <div>{process.env.DATABASE_URL}</div>; }\n`,
    );
    await expect(buildProject({ root: envLeakDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });

    // 4. Non-boolean csrf export in route.ts -> FRANKENKIT_INVALID_ROUTE_CONFIG
    const badCsrfDir = await createSsrFixtureApp('frankenkit-m7-2-bad-csrf-');
    await mkdir(path.join(badCsrfDir, 'app/routes/api/bad'), { recursive: true });
    await writeFile(
      path.join(badCsrfDir, 'app/routes/api/bad/route.ts'),
      `export const csrf = 'false';\nexport function GET() { return new Response('ok'); }\n`,
    );
    await expect(buildProject({ root: badCsrfDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_INVALID_ROUTE_CONFIG',
    });
  });

  it('redacts stripped loader/action/server code from emitted client .map sourcesContent while keeping valid client source maps', async () => {
    const appDir = await createSsrFixtureApp('frankenkit-m9-2-sourcemap-');

    await writeFile(
      path.join(appDir, 'src/db.server.ts'),
      `import 'frankenkit/server-only';
export const SERVER_MOD_MARKER = 'M92_SERVER_ONLY_MODULE_MARKER';
export function querySecret(): string {
  return SERVER_MOD_MARKER;
}
`,
    );

    await writeFile(
      path.join(appDir, 'src/ClientWidget.tsx'),
      `export function ClientWidget() {
  return <main data-testid="client-marker">M92_CLIENT_VISIBLE_UI</main>;
}
`,
    );

    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `import { querySecret } from '../../src/db.server.js';
import { ClientWidget } from '../../src/ClientWidget.js';

export async function loader() {
  const secret = 'M92_LOADER_BODY_MARKER_' + querySecret();
  return { secret };
}

export async function action() {
  return { token: 'M92_ACTION_BODY_MARKER' };
}

export default function HomePage() {
  return <ClientWidget />;
}
`,
    );

    // 1. Default production build omits .map files completely
    const defaultBuild = await buildProject({
      root: appDir,
      outDir: 'dist-default',
      logLevel: 'silent',
    });
    const defaultClientAssets = await readdir(path.join(defaultBuild.clientOutDir ?? '', 'assets'));
    expect(defaultClientAssets.some((f) => f.endsWith('.map'))).toBe(false);

    // 2. Build with sourcemap: true emits valid client .map files with zero server-only code
    const mapBuild = await buildProject({
      root: appDir,
      outDir: 'dist-maps',
      sourcemap: true,
      logLevel: 'silent',
    });
    const mapClientAssetsDir = path.join(mapBuild.clientOutDir ?? '', 'assets');
    const mapClientAssets = await readdir(mapClientAssetsDir);
    const jsFiles = mapClientAssets.filter((f) => f.endsWith('.js'));
    const mapFiles = mapClientAssets.filter((f) => f.endsWith('.js.map'));
    expect(jsFiles.length).toBeGreaterThan(0);
    expect(mapFiles.length).toBeGreaterThan(0);

    for (const jsFile of jsFiles) {
      const code = await readFile(path.join(mapClientAssetsDir, jsFile), 'utf8');
      expect(code).not.toContain('M92_LOADER_BODY_MARKER');
      expect(code).not.toContain('M92_ACTION_BODY_MARKER');
      expect(code).not.toContain('M92_SERVER_ONLY_MODULE_MARKER');
    }

    let foundClientSourceInMap = false;
    for (const mapFile of mapFiles) {
      const rawMap = await readFile(path.join(mapClientAssetsDir, mapFile), 'utf8');
      expect(rawMap).not.toContain('M92_LOADER_BODY_MARKER');
      expect(rawMap).not.toContain('M92_ACTION_BODY_MARKER');
      expect(rawMap).not.toContain('M92_SERVER_ONLY_MODULE_MARKER');

      const parsed = JSON.parse(rawMap) as {
        readonly version: number;
        readonly sources: readonly string[];
        readonly sourcesContent?: readonly (string | null)[];
        readonly mappings: string;
      };
      expect(parsed.version).toBe(3);
      expect(parsed.sources.length).toBeGreaterThan(0);
      expect(parsed.mappings.length).toBeGreaterThan(0);
      if (
        parsed.sourcesContent?.some(
          (c) => typeof c === 'string' && c.includes('M92_CLIENT_VISIBLE_UI'),
        )
      ) {
        foundClientSourceInMap = true;
      }
    }
    expect(foundClientSourceInMap).toBe(true);
  });

  it('blocks computed process["env"], globalThis.process.env, env destructuring, destructured csrf, and export * bypasses while preserving valid usage', async () => {
    // 1. process['env'].SECRET -> FRANKENKIT_BOUNDARY_VIOLATION
    const computedEnvDir = await createSsrFixtureApp('frankenkit-m9-2-computed-env-');
    await writeFile(
      path.join(computedEnvDir, 'app/routes/index.tsx'),
      `export default function Home() { return <div>{process['env'].SECRET_KEY}</div>; }\n`,
    );
    await expect(buildProject({ root: computedEnvDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });

    // 2. globalThis.process.env.SECRET -> FRANKENKIT_BOUNDARY_VIOLATION
    const globalEnvDir = await createSsrFixtureApp('frankenkit-m9-2-global-env-');
    await writeFile(
      path.join(globalEnvDir, 'app/routes/index.tsx'),
      `export default function Home() { return <div>{globalThis.process.env.SECRET_KEY}</div>; }\n`,
    );
    await expect(buildProject({ root: globalEnvDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });

    // 3. const { env } = process -> FRANKENKIT_BOUNDARY_VIOLATION
    const destructEnvDir = await createSsrFixtureApp('frankenkit-m9-2-destruct-env-');
    await writeFile(
      path.join(destructEnvDir, 'app/routes/index.tsx'),
      `export default function Home() { const { env } = process; return <div>{env['SECRET_KEY']}</div>; }\n`,
    );
    await expect(buildProject({ root: destructEnvDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });

    // 4. export const { csrf } = { csrf: false } in route.ts -> FRANKENKIT_INVALID_ROUTE_CONFIG
    const destructCsrfDir = await createSsrFixtureApp('frankenkit-m9-2-destruct-csrf-');
    await mkdir(path.join(destructCsrfDir, 'app/routes/api/destruct'), { recursive: true });
    await writeFile(
      path.join(destructCsrfDir, 'app/routes/api/destruct/route.ts'),
      `export const { csrf } = { csrf: false };\nexport function GET() { return new Response('ok'); }\n`,
    );
    await expect(buildProject({ root: destructCsrfDir, logLevel: 'silent' })).rejects.toMatchObject(
      {
        code: 'FRANKENKIT_INVALID_ROUTE_CONFIG',
      },
    );

    // 5. export * from './other' in route.ts -> FRANKENKIT_INVALID_ROUTE_CONFIG
    const starApiDir = await createSsrFixtureApp('frankenkit-m9-2-star-api-');
    await mkdir(path.join(starApiDir, 'app/routes/api/star'), { recursive: true });
    await writeFile(
      path.join(starApiDir, 'app/routes/api/star/other.ts'),
      `export const csrf = false;\nexport function GET() { return new Response('ok'); }\n`,
    );
    await writeFile(
      path.join(starApiDir, 'app/routes/api/star/route.ts'),
      `export * from './other.js';\n`,
    );
    await expect(buildProject({ root: starApiDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_INVALID_ROUTE_CONFIG',
    });

    // 6. Indirect re-export chain of *.server.ts into client module -> FRANKENKIT_BOUNDARY_VIOLATION
    const chainDir = await createSsrFixtureApp('frankenkit-m9-2-reexport-chain-');
    await writeFile(path.join(chainDir, 'src/secret.server.ts'), `export const k = 'SECRET';\n`);
    await writeFile(path.join(chainDir, 'src/barrel.ts'), `export * from './secret.server.js';\n`);
    await writeFile(
      path.join(chainDir, 'app/routes/index.tsx'),
      `import { k } from '../../src/barrel.js';\nexport default function Home() { return <div>{k}</div>; }\n`,
    );
    await expect(buildProject({ root: chainDir, logLevel: 'silent' })).rejects.toMatchObject({
      code: 'FRANKENKIT_BOUNDARY_VIOLATION',
    });

    // 7. Valid NODE_ENV variants (computed and globalThis) + shared client re-export + valid server-only usage succeed
    const validDir = await createSsrFixtureApp('frankenkit-m9-2-valid-');
    await writeFile(path.join(validDir, 'src/shared-val.ts'), `export const sharedVal = 'OK';\n`);
    await writeFile(
      path.join(validDir, 'src/shared-barrel.ts'),
      `export * from './shared-val.js';\n`,
    );
    await writeFile(
      path.join(validDir, 'src/server-only.server.ts'),
      `import 'frankenkit/server-only';\nexport function readServerEnv() { return process['env']['SECRET'] ?? 'srv'; }\n`,
    );
    await writeFile(
      path.join(validDir, 'app/routes/index.tsx'),
      `import { sharedVal } from '../../src/shared-barrel.js';
import { readServerEnv } from '../../src/server-only.server.js';
export function loader() { return { srv: readServerEnv() }; }
export default function Home() {
  const m1 = process['env']['NODE_ENV'];
  const m2 = globalThis.process.env.NODE_ENV;
  return <main>{sharedVal}:{m1}:{m2}</main>;
}
`,
    );
    const validRes = await buildProject({ root: validDir, logLevel: 'silent' });
    expect(validRes.ssr).toBe(true);
  });
});
