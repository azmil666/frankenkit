import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { preview, type PreviewServer } from 'vite';
import { buildProject } from '../packages/frankenkit-vite/dist/index.js';
import { scaffoldProject } from '../packages/create-frankenkit/dist/index.js';

const execFileAsync = promisify(execFile);

const initialNodeEnv = process.env['NODE_ENV'];
const tempDirs: string[] = [];
const previewServers: PreviewServer[] = [];

test.afterEach(async () => {
  await Promise.all(previewServers.splice(0).map((server) => server.close()));
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
  if (initialNodeEnv === undefined) {
    delete process.env['NODE_ENV'];
  } else {
    process.env['NODE_ENV'] = initialNodeEnv;
  }
});

test('production build served by vite preview supports routing, nested refresh, assets, groups, and boundaries', async ({
  page,
}) => {
  const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-prod-e2e-'));
  tempDirs.push(appDir);

  const exampleDir = path.resolve(import.meta.dirname, '../examples/basic');
  await cp(exampleDir, appDir, {
    recursive: true,
    filter: (src) =>
      !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
  });
  await symlink(path.join(exampleDir, 'node_modules'), path.join(appDir, 'node_modules'));

  await mkdir(path.join(appDir, 'public'), { recursive: true });
  await writeFile(path.join(appDir, 'public/robots.txt'), 'User-agent: *\nAllow: /\n', 'utf8');

  await writeFile(
    path.join(appDir, 'src/badge.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="8"/></svg>\n',
    'utf8',
  );
  await writeFile(
    path.join(appDir, 'app/routes/index.tsx'),
    `import badgeUrl from '../../src/badge.svg';
    export default function HomePage() {
      return (
        <main>
          <h1>FrankenKit Basic Example</h1>
          <img data-testid="badge-img" src={badgeUrl} alt="badge" />
        </main>
      );
    }\n`,
    'utf8',
  );

  await mkdir(path.join(appDir, 'app/routes/docs'), { recursive: true });
  await mkdir(path.join(appDir, 'app/routes/(marketing)'), { recursive: true });

  await writeFile(
    path.join(appDir, 'app/routes/_not-found.tsx'),
    `export default function NotFound() { return <h1 data-testid="not-found">Prod 404</h1>; }\n`,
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
    `export default function Boom(): never { throw new Error('ProdBoom'); }\n`,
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

  await buildProject({ root: appDir, logLevel: 'silent' });

  const server = await preview({
    root: appDir,
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'silent',
  });
  previewServers.push(server);

  const previewUrl = server.resolvedUrls?.local[0];
  expect(previewUrl).toBeDefined();
  if (!previewUrl) {
    throw new Error('vite preview did not expose a local URL.');
  }

  const pageErrors: Error[] = [];
  const consoleErrors: string[] = [];
  const failedResponses: string[] = [];

  page.on('pageerror', (err) => pageErrors.push(err));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      failedResponses.push(`${String(res.status())} ${res.url()}`);
    }
  });

  // 1. Load / and verify imported asset
  await page.goto(previewUrl);
  await expect(page.getByRole('heading', { name: 'FrankenKit Basic Example' })).toBeVisible();
  await expect(page.getByTestId('badge-img')).toBeVisible();

  // 2. Navigate to static /about route (loads lazy route chunk)
  await page.getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('heading', { name: 'About FrankenKit' })).toBeVisible();

  // 3. Browser back/forward
  await page.goBack();
  await expect(page).toHaveURL(previewUrl);
  await page.goForward();
  await expect(page).toHaveURL(/\/about$/);

  // 4. Directly open and refresh a nested dynamic route (verifies vite preview SPA fallback)
  await page.goto(`${previewUrl}docs/getting-started`);
  await expect(page.getByTestId('docs-layout')).toBeVisible();
  await expect(page.getByTestId('doc-title')).toHaveText('Doc:getting-started');
  await page.reload();
  await expect(page.getByTestId('docs-layout')).toBeVisible();
  await expect(page.getByTestId('doc-title')).toHaveText('Doc:getting-started');

  // 5. Route group omits (marketing) from URL
  await page.goto(`${previewUrl}pricing`);
  await expect(page.getByTestId('marketing-layout')).toBeVisible();
  await expect(page.getByTestId('pricing')).toHaveText('Pricing');

  // 6. Unknown route renders _not-found.tsx
  await page.goto(`${previewUrl}does-not-exist`);
  await expect(page.getByTestId('not-found')).toHaveText('Prod 404');

  // 7. Public static asset served
  const robotsRes = await page.request.get(`${previewUrl}robots.txt`);
  expect(robotsRes.status()).toBe(200);
  expect(await robotsRes.text()).toContain('User-agent: *');

  // Assert zero console/page/network errors across all normal routes, assets, and 404 fallback
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(failedResponses).toEqual([]);

  // 8. Error boundary renders on throwing route (React logs caught boundary errors to console.error)
  await page.goto(`${previewUrl}boom`);
  await expect(page.getByTestId('error-ui')).toHaveText('Caught: ProdBoom');
  expect(pageErrors).toEqual([]);
  expect(failedResponses).toEqual([]);
});

test('scaffolded project completes typegen -> tsc -> frankenkit build -> vite preview smoke test', async ({
  page,
}) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frankenkit-scaffold-e2e-'));
  tempDirs.push(dir);
  const targetDir = path.join(dir, 'prod-smoke-app');

  await scaffoldProject({ targetDir });
  const exampleNodeModules = path.resolve(import.meta.dirname, '../examples/basic/node_modules');
  await symlink(exampleNodeModules, path.join(targetDir, 'node_modules'));

  const frankenkitBin = path.join(targetDir, 'node_modules/.bin/frankenkit');
  const tscBin = path.join(targetDir, 'node_modules/.bin/tsc');

  await execFileAsync(frankenkitBin, ['typegen'], { cwd: targetDir });
  await execFileAsync(tscBin, ['--noEmit'], { cwd: targetDir });
  await execFileAsync(frankenkitBin, ['build'], { cwd: targetDir });

  const server = await preview({
    root: targetDir,
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'silent',
  });
  previewServers.push(server);

  const previewUrl = server.resolvedUrls?.local[0];
  if (!previewUrl) {
    throw new Error('vite preview did not expose a local URL.');
  }

  const pageErrors: Error[] = [];
  page.on('pageerror', (err) => pageErrors.push(err));

  await page.goto(previewUrl);
  await expect(page.getByRole('heading', { name: 'prod-smoke-app' })).toBeVisible();
  await page.getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('heading', { name: 'About' })).toBeVisible();
  expect(pageErrors).toEqual([]);
});
