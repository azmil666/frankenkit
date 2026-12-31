import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  startDevServer,
  type FrankenKitDevServer,
} from '../packages/frankenkit-vite/dist/index.js';

const tempDirs: string[] = [];
const activeServers: FrankenKitDevServer[] = [];

test.afterEach(async () => {
  await Promise.all(activeServers.splice(0).map((s) => s.close()));
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test('full browser routing, nested layouts, groups, error/not-found, history, and route HMR', async ({
  page,
}) => {
  const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-e2e-'));
  tempDirs.push(appDir);

  const exampleDir = path.resolve(import.meta.dirname, '../examples/basic');
  await cp(exampleDir, appDir, {
    recursive: true,
    filter: (src) =>
      !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
  });
  await symlink(path.join(exampleDir, 'node_modules'), path.join(appDir, 'node_modules'));
  await writeFile(
    path.join(appDir, 'vite.config.ts'),
    `import { frankenkit } from '@frankenkit/vite';
    import { defineConfig } from 'vite';
    import frankenkitConfig from './frankenkit.config.js';
    export default defineConfig({
      cacheDir: ${JSON.stringify(path.join(appDir, '.vite-cache'))},
      plugins: [frankenkit({ config: frankenkitConfig })],
    });\n`,
    'utf8',
  );

  // Add nested layout + dynamic route, route group, _error, _not-found, and throwing route
  await mkdir(path.join(appDir, 'app/routes/docs'), { recursive: true });
  await mkdir(path.join(appDir, 'app/routes/(marketing)'), { recursive: true });

  await writeFile(
    path.join(appDir, 'app/routes/_not-found.tsx'),
    `export default function NotFound() { return <h1 data-testid="not-found">Custom 404</h1>; }\n`,
    'utf8',
  );
  await writeFile(
    path.join(appDir, 'app/routes/_error.tsx'),
    `export default function RootError({ error }: { error: unknown }) {
      return <div data-testid="error-ui">Caught: {error instanceof Error ? error.message : 'err'}</div>;
    }\n`,
    'utf8',
  );
  await writeFile(
    path.join(appDir, 'app/routes/boom.tsx'),
    `export default function Boom(): never { throw new Error('E2EBoom'); }\n`,
    'utf8',
  );
  await writeFile(
    path.join(appDir, 'app/routes/docs/_layout.tsx'),
    `import { Outlet } from '@frankenkit/router';
    export default function DocsLayout() {
      return <div data-testid="docs-layout"><span>DocsSidebar</span><Outlet /></div>;
    }\n`,
    'utf8',
  );
  await writeFile(
    path.join(appDir, 'app/routes/docs/[slug].tsx'),
    `import { useParams } from '@frankenkit/router';
    export default function DocPage() {
      const params = useParams();
      return <h1 data-testid="doc-title">Doc:{params['slug']}</h1>;
    }\n`,
    'utf8',
  );
  await writeFile(
    path.join(appDir, 'app/routes/(marketing)/_layout.tsx'),
    `import { Outlet } from '@frankenkit/router';
    export default function MarketingLayout() {
      return <div data-testid="marketing-layout"><Outlet /></div>;
    }\n`,
    'utf8',
  );
  await writeFile(
    path.join(appDir, 'app/routes/(marketing)/pricing.tsx'),
    `export default function Pricing() { return <h1 data-testid="pricing">Pricing</h1>; }\n`,
    'utf8',
  );

  const pageErrors: Error[] = [];
  page.on('pageerror', (err) => pageErrors.push(err));

  const devServer = await startDevServer({
    root: appDir,
    host: '127.0.0.1',
    port: 0,
    handleSignals: false,
  });
  activeServers.push(devServer);

  // 1. Root route renders inside root _layout.tsx
  await page.goto(devServer.url);
  await expect(page.getByRole('heading', { name: 'FrankenKit Basic Example' })).toBeVisible();

  // 2. Client-side <Link> navigation to /about
  await page.getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('heading', { name: 'About FrankenKit' })).toBeVisible();

  // 3. Browser back & forward
  await page.goBack();
  await expect(page).toHaveURL(devServer.url);
  await expect(page.getByRole('heading', { name: 'FrankenKit Basic Example' })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/about$/);

  // 4. Nested layout + dynamic route
  await page.goto(`${devServer.url}docs/getting-started`);
  await expect(page.getByTestId('docs-layout')).toBeVisible();
  await expect(page.getByTestId('doc-title')).toHaveText('Doc:getting-started');

  // 5. Route group omits (marketing) from URL
  await page.goto(`${devServer.url}pricing`);
  await expect(page.getByTestId('marketing-layout')).toBeVisible();
  await expect(page.getByTestId('pricing')).toHaveText('Pricing');

  // 6. Not-found boundary
  await page.goto(`${devServer.url}does-not-exist`);
  await expect(page.getByTestId('not-found')).toHaveText('Custom 404');

  // 7. Error boundary
  await page.goto(`${devServer.url}boom`);
  await expect(page.getByTestId('error-ui')).toHaveText('Caught: E2EBoom');

  // 8. Live route addition via HMR in an already-mounted session without full reload
  const viteConnected = new Promise<void>((resolve) => {
    const onConsole = (msg: { text(): string }): void => {
      if (msg.text().includes('[vite] connected.')) {
        page.off('console', onConsole);
        resolve();
      }
    };
    page.on('console', onConsole);
  });
  await page.goto(devServer.url);
  await viteConnected;
  await expect(page.getByRole('heading', { name: 'FrankenKit Basic Example' })).toBeVisible();
  await page.evaluate(() => {
    (window as Record<string, unknown>).__frankenkitHmrSession = 'alive';
  });

  await writeFile(
    path.join(appDir, 'app/routes/live.tsx'),
    `export default function LivePage() { return <h1 data-testid="live-page">LiveRouteHMR</h1>; }\n`,
    'utf8',
  );
  await writeFile(
    path.join(appDir, 'app/routes/index.tsx'),
    `import { Link } from '@frankenkit/router';
    export default function HomePage() {
      return (
        <main>
          <h1>FrankenKit Basic Example</h1>
          <Link to="/live">Go Live</Link>
        </main>
      );
    }\n`,
    'utf8',
  );

  await expect(page.getByRole('link', { name: 'Go Live' })).toBeVisible({ timeout: 8000 });
  await expect(async () => {
    await page.getByRole('link', { name: 'Go Live' }).click();
    await expect(page).toHaveURL(/\/live$/, { timeout: 1000 });
    await expect(page.getByTestId('live-page')).toHaveText('LiveRouteHMR', { timeout: 1000 });
  }).toPass({ timeout: 8000 });

  const sessionMarker = await page.evaluate(
    () => (window as Record<string, unknown>).__frankenkitHmrSession,
  );
  expect(sessionMarker).toBe('alive');

  expect(pageErrors).toEqual([]);
});
