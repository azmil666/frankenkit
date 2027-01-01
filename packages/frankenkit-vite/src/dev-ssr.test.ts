import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizePath, type DevEnvironment, type EnvironmentModuleNode } from 'vite';
import { collectDevCssForFiles, createHeadInjectionTransform } from './dev-ssr.js';
import { startDevServer, type FrankenKitDevServer } from './index.js';

const tempDirs: string[] = [];
const activeServers: FrankenKitDevServer[] = [];

async function makeTempDir(prefix = 'frankenkit-dev-ssr-test-'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createDevSsrFixtureApp(
  options: { readonly ssr?: boolean; readonly base?: string } = {},
): Promise<string> {
  const appDir = await makeTempDir('frankenkit-dev-ssr-app-');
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
    if (entry === '@frankenkit' || entry === '.vite') {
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

  const ssr = options.ssr ?? true;
  const base = options.base ?? '/';

  await writeFile(
    path.join(appDir, 'frankenkit.config.ts'),
    `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  ssr: ${String(ssr)},
  base: ${JSON.stringify(base)},
  server: {
    host: '127.0.0.1',
  },
});
`,
  );

  await writeFile(
    path.join(appDir, 'vite.config.ts'),
    `import { frankenkit } from '@frankenkit/vite';
import { defineConfig } from 'vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  plugins: [frankenkit({ config: frankenkitConfig })],
  optimizeDeps: {
    noDiscovery: true,
  },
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
  base: ${JSON.stringify(base)},
});
`,
  );

  return appDir;
}

async function waitForCondition(check: () => Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out after ${String(timeoutMs)}ms waiting for condition.`);
}

afterEach(async () => {
  await Promise.all(activeServers.splice(0).map((s) => s.close()));
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

describe('@frankenkit/vite M5 Phase 5.4 Development SSR Runtime', () => {
  it('preserves non-SSR SPA dev behavior when ssr is false', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: false });
    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const res = await fetch(devServer.url);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<div id="root"></div>');
    expect(html).not.toContain('__FRANKENKIT_DATA__');
  });

  it('renders SSR HTML with nested layouts, dynamic params, CSS FOUC prevention, 404, error boundary, redirects, and base path', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true, base: '/app/' });

    await mkdir(path.join(appDir, 'app/routes/dashboard'), { recursive: true });
    await mkdir(path.join(appDir, 'app/routes/users'), { recursive: true });

    await writeFile(path.join(appDir, 'app/routes/layout.css'), `.root-layout { padding: 4px; }\n`);
    await writeFile(path.join(appDir, 'app/routes/dash.css'), `.dash-page { color: blue; }\n`);
    await writeFile(path.join(appDir, 'app/routes/other.css'), `.other-only { color: green; }\n`);

    await writeFile(
      path.join(appDir, 'app/routes/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
import './layout.css';
export default function RootLayout() {
  return <div className="root-layout"><Outlet /></div>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/_error.tsx'),
      `export default function RootError() {
  return <main><h1>Custom Error Boundary</h1></main>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/_not-found.tsx'),
      `export default function NotFound() {
  return <main><h1>Custom 404 Page</h1></main>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/dashboard/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
export default function DashboardLayout() {
  return <section data-dash="1"><Outlet /></section>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/dashboard/index.tsx'),
      `import '../dash.css';
export default function DashboardIndex() {
  return <h1 className="dash-page">Dashboard Home</h1>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/other.tsx'),
      `import './other.css';
export default function OtherPage() {
  return <h1 className="other-only">Other Route</h1>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/users/[id].tsx'),
      `import { useParams } from '@frankenkit/router';
export default function UserPage() {
  const { id } = useParams();
  return <h1>User Profile: {id}</h1>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/go-other.tsx'),
      `import { redirect } from '@frankenkit/server';
export default function GoOther(): never {
  throw redirect('/app/other', 302);
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/boom.tsx'),
      `export default function Boom(): never {
  throw new Error('Route exploded');
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const baseOrigin = `http://${devServer.host}:${String(devServer.port)}`;

    // 1. Nested layout + CSS FOUC prevention + Vite HMR scripts + hydration data
    const dashRes = await fetch(`${baseOrigin}/app/dashboard`);
    expect(dashRes.status).toBe(200);
    const dashHtml = await dashRes.text();
    expect(dashHtml).toContain('Dashboard Home');
    expect(dashHtml).toContain('data-dash="1"');
    expect(dashHtml).toContain('__FRANKENKIT_DATA__');
    expect(dashHtml).toContain('/@vite/client');
    expect(dashHtml).toContain('/app/src/main.tsx');
    expect(dashHtml).toContain('/app/app/routes/layout.css');
    expect(dashHtml).toContain('/app/app/routes/dash.css');
    expect(dashHtml).not.toContain('other.css');

    // Deduplicated stylesheet links
    const layoutCssMatches = dashHtml.match(/app\/routes\/layout\.css/g) ?? [];
    expect(layoutCssMatches).toHaveLength(1);

    // 2. Dynamic params
    const userRes = await fetch(`${baseOrigin}/app/users/42`);
    expect(userRes.status).toBe(200);
    expect(await userRes.text()).toContain('User Profile: <!-- -->42');

    // 3. Not found within base
    const notFoundRes = await fetch(`${baseOrigin}/app/non-existent`);
    expect(notFoundRes.status).toBe(404);
    expect(await notFoundRes.text()).toContain('Custom 404 Page');

    // 4. Outside base returns 404
    const outsideRes = await fetch(`${baseOrigin}/outside-base`);
    expect(outsideRes.status).toBe(404);

    // 5. Redirect before streaming (use a separate group/app or verify boom separately)
    // Note: _error.tsx is present at root, so we test redirect in a dedicated server below.

    // 6. Error boundary
    const boomRes = await fetch(`${baseOrigin}/app/boom`);
    expect(boomRes.status).toBe(500);
    expect(await boomRes.text()).toContain('Custom Error Boundary');
  });

  it('handles redirect responses thrown before streaming begins', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true, base: '/app/' });
    await writeFile(
      path.join(appDir, 'app/routes/go-other.tsx'),
      `import { redirect } from '@frankenkit/server';
export default function GoOther(): never {
  throw redirect('/app/target', 302);
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const baseOrigin = `http://${devServer.host}:${String(devServer.port)}`;
    const redirectRes = await fetch(`${baseOrigin}/app/go-other`, { redirect: 'manual' });
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get('location')).toBe('/app/target');
  });

  it('isolates RequestContext across concurrent SSR requests', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true });
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `import { getRequestContext } from '@frankenkit/server';
export default function Home() {
  const ctx = getRequestContext();
  const tag = ctx.headers.get('x-req-tag') ?? 'none';
  return <main data-tag={tag}>Tag:{tag}</main>;
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const [resA, resB] = await Promise.all([
      fetch(devServer.url, { headers: { 'x-req-tag': 'alpha' } }),
      fetch(devServer.url, { headers: { 'x-req-tag': 'beta' } }),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const [htmlA, htmlB] = await Promise.all([resA.text(), resB.text()]);
    expect(htmlA).toContain('data-tag="alpha"');
    expect(htmlA).not.toContain('beta');
    expect(htmlB).toContain('data-tag="beta"');
    expect(htmlB).not.toContain('alpha');
  });

  it('invalidates SSR and client modules on route, layout, CSS, and not-found updates', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true });
    await writeFile(path.join(appDir, 'app/routes/style.css'), `.home-title { color: red; }\n`);
    await writeFile(
      path.join(appDir, 'app/routes/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
export default function Layout() {
  return <div data-layout="v1"><Outlet /></div>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `import './style.css';
export default function Home() {
  return <h1 className="home-title">Home v1</h1>;
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const initialRes = await fetch(devServer.url);
    const initialHtml = await initialRes.text();
    expect(initialHtml).toContain('data-layout="v1"');
    expect(initialHtml).toContain('Home v1');

    // Update CSS and verify served CSS reflects update
    await writeFile(path.join(appDir, 'app/routes/style.css'), `.home-title { color: purple; }\n`);
    await waitForCondition(async () => {
      const cssRes = await fetch(`${devServer.url}app/routes/style.css`);
      const cssText = await cssRes.text();
      return cssText.includes('purple');
    });

    // Update layout and route modules
    await writeFile(
      path.join(appDir, 'app/routes/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
export default function Layout() {
  return <div data-layout="v2"><Outlet /></div>;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `import './style.css';
export default function Home() {
  return <h1 className="home-title">Home v2</h1>;
}
`,
    );

    await waitForCondition(async () => {
      const res = await fetch(devServer.url);
      const html = await res.text();
      return html.includes('data-layout="v2"') && html.includes('Home v2');
    });

    // Add a new route and verify dual-environment virtual:frankenkit/routes invalidation
    await writeFile(
      path.join(appDir, 'app/routes/added.tsx'),
      `export default function AddedPage() {
  return <h1>Added Route</h1>;
}
`,
    );

    await waitForCondition(async () => {
      const res = await fetch(`${devServer.url}added`);
      return res.status === 200 && (await res.text()).includes('Added Route');
    });
  });

  it('enforces server/client module boundaries in development and handles request cancellation', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true });
    await writeFile(path.join(appDir, 'src/secret.server.ts'), `export const secret = 'srv-ok';\n`);
    await writeFile(path.join(appDir, 'src/widget.client.ts'), `export const clientOnly = true;\n`);

    // 1. Server-only module works in SSR
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `import 'frankenkit/server-only';
import { secret } from '../../src/secret.server.js';
export default function Home() {
  return <h1>Secret:{secret}</h1>;
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const ssrRes = await fetch(devServer.url);
    expect(ssrRes.status).toBe(200);
    expect(await ssrRes.text()).toContain('Secret:<!-- -->srv-ok');

    // 2. Client transform of a *.server.ts module is blocked
    await expect(
      devServer.viteServer.environments.client.transformRequest('/app/routes/index.tsx'),
    ).rejects.toThrow(/Server-only module/i);

    // 3. Client-only module in SSR route is blocked during SSR request
    await writeFile(
      path.join(appDir, 'app/routes/bad-ssr.tsx'),
      `import '../../src/widget.client.js';
export default function BadSsr() {
  return <h1>Should Fail</h1>;
}
`,
    );
    await waitForCondition(async () => {
      const res = await fetch(`${devServer.url}bad-ssr`);
      return res.status === 500;
    });

    // 4. Premature client abort cancels request cleanly without crashing server
    const abortController = new AbortController();
    const fetchPromise = fetch(devServer.url, { signal: abortController.signal }).catch(
      (err: unknown) => err,
    );
    abortController.abort();
    await fetchPromise;

    const afterAbortRes = await fetch(devServer.url);
    expect(afterAbortRes.status).toBe(200);
  });

  it('forwards POST request bodies and headers through dev SSR middleware to route actions', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true, base: '/app/' });
    await writeFile(
      path.join(appDir, 'app/routes/submit.tsx'),
      `import type { ActionArgs, RouteComponentProps } from '@frankenkit/router';

export async function action({ request }: ActionArgs) {
  const fd = await request.formData();
  return {
    name: fd.get('name'),
    method: request.method,
    cookie: request.headers.get('cookie'),
  };
}

export default function SubmitRoute({
  actionData,
}: RouteComponentProps<Record<string, string>, undefined, Record<string, never>, { readonly name?: string; readonly method?: string; readonly cookie?: string }>) {
  return (
    <div>
      {actionData ? \`\${actionData.method}:\${actionData.name}:\${actionData.cookie}\` : 'empty'}
    </div>
  );
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const baseOrigin = `http://${devServer.host}:${String(devServer.port)}`;

    const postRes = await fetch(`${baseOrigin}/app/submit`, {
      method: 'POST',
      headers: {
        origin: baseOrigin,
        cookie: 'dev_sess=42',
      },
      body: new URLSearchParams({ name: 'Ada' }),
    });
    expect(postRes.status).toBe(200);
    const html = await postRes.text();
    expect(html).toContain('POST:Ada:dev_sess=42');

    // Enhanced __frankenkit/data POST through dev SSR middleware
    const dataPostRes = await fetch(
      `${baseOrigin}/app/__frankenkit/data?url=${encodeURIComponent('/app/submit')}`,
      {
        method: 'POST',
        headers: { origin: baseOrigin, cookie: 'dev_sess=99' },
        body: new URLSearchParams({ name: 'Grace' }),
      },
    );
    expect(dataPostRes.status).toBe(200);
    expect(await dataPostRes.json()).toEqual({
      actionData: { name: 'Grace', method: 'POST', cookie: 'dev_sess=99' },
      loaderData: {},
      search: {},
    });
  });

  it('propagates frankenkit.config.ts security settings to dev SSR and enforces CSRF + trustProxy', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true, base: '/app/' });
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  ssr: true,
  base: '/app/',
  security: {
    trustProxy: true,
  },
});
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/submit.tsx'),
      `import type { ActionArgs } from '@frankenkit/router';

export async function action({ request }: ActionArgs) {
  return { url: request.url };
}

export default function SubmitRoute() {
  return <div>submit</div>;
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const baseOrigin = `http://${devServer.host}:${String(devServer.port)}`;

    // Missing Origin/Referer/Sec-Fetch-Site -> 403
    const blockedRes = await fetch(`${baseOrigin}/app/submit`, { method: 'POST' });
    expect(blockedRes.status).toBe(403);

    // Trusted HTTPS proxy termination -> 200 with https://proxy.example in request.url
    const proxyRes = await fetch(
      `${baseOrigin}/app/__frankenkit/data?url=${encodeURIComponent('/app/submit')}`,
      {
        method: 'POST',
        headers: {
          origin: 'https://proxy.example',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'proxy.example',
        },
      },
    );
    expect(proxyRes.status).toBe(200);
    expect(await proxyRes.json()).toEqual({
      actionData: { url: 'https://proxy.example/app/submit' },
      loaderData: {},
      search: {},
    });

    // Conflicting forwarded proto -> 400
    const badProxyRes = await fetch(`${baseOrigin}/app/submit`, {
      method: 'POST',
      headers: {
        origin: 'https://proxy.example',
        'x-forwarded-proto': 'https, http',
      },
    });
    expect(badProxyRes.status).toBe(400);
  });

  it('enforces maxBodyBytes from frankenkit.config.ts in dev SSR for declared and chunked requests', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true, base: '/app/' });
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  ssr: true,
  base: '/app/',
  security: {
    maxBodyBytes: 64,
  },
});
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/submit.tsx'),
      `import type { ActionArgs } from '@frankenkit/router';

export async function action({ request }: ActionArgs) {
  const text = await request.text();
  return { size: text.length };
}

export default function SubmitRoute() {
  return <div>submit</div>;
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const baseOrigin = `http://${devServer.host}:${String(devServer.port)}`;

    // 1. Declared Content-Length > 64 -> 413 + Connection: close
    const declaredOverRes = await fetch(
      `${baseOrigin}/app/__frankenkit/data?url=${encodeURIComponent('/app/submit')}`,
      {
        method: 'POST',
        headers: { origin: baseOrigin, 'content-type': 'text/plain' },
        body: 'x'.repeat(65),
      },
    );
    expect(declaredOverRes.status).toBe(413);
    expect(declaredOverRes.headers.get('connection')?.toLowerCase()).toBe('close');
    expect(await declaredOverRes.json()).toEqual({
      __frankenkitError: true,
      message: 'Payload Too Large',
      status: 413,
    });

    // 2. Normal body <= 64 -> 200
    const okRes = await fetch(
      `${baseOrigin}/app/__frankenkit/data?url=${encodeURIComponent('/app/submit')}`,
      {
        method: 'POST',
        headers: { origin: baseOrigin, 'content-type': 'text/plain' },
        body: 'x'.repeat(64),
      },
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({ actionData: { size: 64 } });
  });

  it('preserves diagnostic 5xx error messages in development SSR and __frankenkit/data', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true, base: '/' });
    await writeFile(
      path.join(appDir, 'app/routes/boom.tsx'),
      `export function loader() {
  throw new Error('DevDiagnosticDetail: /app/routes/boom.tsx');
}
export default function Boom() {
  return <div>boom</div>;
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const baseOrigin = `http://${devServer.host}:${String(devServer.port)}`;

    const htmlRes = await fetch(`${baseOrigin}/boom`);
    expect(htmlRes.status).toBe(500);
    expect(await htmlRes.text()).toContain('DevDiagnosticDetail');

    const dataRes = await fetch(
      `${baseOrigin}/__frankenkit/data?url=${encodeURIComponent('/boom')}`,
    );
    expect(dataRes.status).toBe(500);
    expect(await dataRes.json()).toEqual({
      __frankenkitError: true,
      message: 'DevDiagnosticDetail: /app/routes/boom.tsx',
      status: 500,
    });
  });

  it('executes API routes and middleware with identical semantics in SSR dev and production build', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true });
    await writeFile(
      path.join(appDir, 'app/routes/_middleware.ts'),
      `import type { FrankenKitMiddleware } from '@frankenkit/router';
export const middleware: FrankenKitMiddleware = async (ctx, next) => {
  ctx.locals['tag'] = 'mw-active';
  const res = await next();
  const out = new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: new Headers(res.headers),
  });
  out.headers.set('x-mw-tag', String(ctx.locals['tag']));
  return out;
};
export default middleware;
`,
    );
    await mkdir(path.join(appDir, 'app/routes/api/users/[id]'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/api/users/[id]/route.ts'),
      `export async function GET({ params, locals }: { params: Record<string, string>; locals: Record<string, unknown> }) {
  return Response.json({ id: params['id'], tag: locals['tag'] });
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const devOrigin = `http://${devServer.host}:${String(devServer.port)}`;
    const devGet = await fetch(`${devOrigin}/api/users/ada`);
    expect(devGet.status).toBe(200);
    expect(devGet.headers.get('x-mw-tag')).toBe('mw-active');
    expect(await devGet.json()).toEqual({ id: 'ada', tag: 'mw-active' });

    const devOptions = await fetch(`${devOrigin}/api/users/ada`, { method: 'OPTIONS' });
    expect(devOptions.status).toBe(204);
    expect(devOptions.headers.get('allow')).toBe('GET, HEAD, OPTIONS');

    const devHead = await fetch(`${devOrigin}/api/users/ada`, { method: 'HEAD' });
    expect(devHead.status).toBe(200);
    expect(await devHead.text()).toBe('');

    const dev405 = await fetch(`${devOrigin}/api/users/ada`, {
      method: 'POST',
      headers: { origin: devOrigin, 'sec-fetch-site': 'same-origin' },
    });
    expect(dev405.status).toBe(405);
    expect(dev405.headers.get('allow')).toBe('GET, HEAD, OPTIONS');

    await devServer.close();

    // Production parity via buildProject() + createFrankenKitHandler()
    const { buildProject } = await import('./build.js');
    const { createFrankenKitHandler } = await import('@frankenkit/server');
    const prod = await buildProject({ root: appDir, logLevel: 'silent' });
    const serverMod = (await import(pathToFileURL(prod.serverEntry ?? '').href)) as {
      default: Parameters<typeof createFrankenKitHandler>[0];
    };
    const handler = createFrankenKitHandler(serverMod.default);

    const prodGet = await handler(new Request('http://localhost/api/users/ada'));
    expect(prodGet.status).toBe(200);
    expect(prodGet.headers.get('x-mw-tag')).toBe('mw-active');
    expect(await prodGet.json()).toEqual({ id: 'ada', tag: 'mw-active' });

    const prodOptions = await handler(
      new Request('http://localhost/api/users/ada', { method: 'OPTIONS' }),
    );
    expect(prodOptions.status).toBe(204);
    expect(prodOptions.headers.get('allow')).toBe('GET, HEAD, OPTIONS');
  });

  it('routes API OPTIONS to FrankenKit even when user explicitly configures Vite server.cors', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true });
    await writeFile(
      path.join(appDir, 'vite.config.ts'),
      `import { frankenkit } from '@frankenkit/vite';
import { defineConfig } from 'vite';
import frankenkitConfig from './frankenkit.config.js';

export default defineConfig({
  plugins: [frankenkit({ config: frankenkitConfig })],
  server: {
    cors: {
      origin: 'https://allowed.example',
    },
  },
  optimizeDeps: {
    noDiscovery: true,
  },
});
`,
    );
    await mkdir(path.join(appDir, 'app/routes/api/health'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/api/health/route.ts'),
      `export function GET() {
  return Response.json({ ok: true });
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const devOrigin = `http://${devServer.host}:${String(devServer.port)}`;

    const apiOptions = await fetch(`${devOrigin}/api/health`, {
      method: 'OPTIONS',
      headers: { origin: 'https://allowed.example' },
    });
    expect(apiOptions.status).toBe(204);
    expect(apiOptions.headers.get('allow')).toBe('GET, HEAD, OPTIONS');
    expect(apiOptions.headers.get('access-control-allow-origin')).toBeNull();

    const nonApiOptions = await fetch(`${devOrigin}/about`, {
      method: 'OPTIONS',
      headers: { origin: 'https://allowed.example' },
    });
    expect(nonApiOptions.status).toBe(204);
    expect(nonApiOptions.headers.get('access-control-allow-origin')).toBe(
      'https://allowed.example',
    );
  });

  it('normalizes file paths with forward slashes when querying Vite moduleGraph for dev CSS', () => {
    const inputPath = path.join('app', 'routes', '_layout.tsx');
    const expectedKey = normalizePath(path.resolve(inputPath));

    const cssNode = {
      file: normalizePath(path.resolve('app/routes/layout.css')),
      url: '/app/routes/layout.css',
      importedModules: new Set<EnvironmentModuleNode>(),
    } as unknown as EnvironmentModuleNode;

    const layoutNode = {
      file: expectedKey,
      url: '/app/routes/_layout.tsx',
      importedModules: new Set<EnvironmentModuleNode>([cssNode]),
    } as unknown as EnvironmentModuleNode;

    const queriedKeys: string[] = [];
    const mockEnv = {
      moduleGraph: {
        getModulesByFile(file: string) {
          queriedKeys.push(file);
          return file === expectedKey ? new Set([layoutNode]) : undefined;
        },
      },
    } as unknown as DevEnvironment;

    const cssUrls = collectDevCssForFiles(mockEnv, [inputPath], '/app/');
    expect(queriedKeys).toEqual([expectedKey]);
    expect(queriedKeys[0]).not.toContain('\\');
    expect(cssUrls).toEqual(['/app/app/routes/layout.css']);
  });

  it('forwards multi-value Set-Cookie headers in dev SSR matching @frankenkit/node', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true });
    await mkdir(path.join(appDir, 'app/routes/api/cookies'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/api/cookies/route.ts'),
      `export function GET() {
  const headers = new Headers();
  headers.append('set-cookie', 'a=1; Path=/');
  headers.append('set-cookie', 'b=2; HttpOnly');
  headers.set('x-multi', 'ok');
  return new Response('cookie-ok', { status: 201, headers });
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const res = await fetch(`${devServer.url}api/cookies`);
    expect(res.status).toBe(201);
    expect(res.headers.get('x-multi')).toBe('ok');
    expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; HttpOnly']);
    expect(await res.text()).toBe('cookie-ok');
  });

  it('injects Vite head scripts when </head> or multi-byte UTF-8 spans chunk boundaries', async () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const euroBytes = encoder.encode('€');
    expect(euroBytes.length).toBe(3);

    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        // Split 3-byte UTF-8 '€' across chunk 1 and chunk 2, and split '</head>' across chunk 2 and chunk 3
        const b0 = euroBytes[0] ?? 0;
        const b1 = euroBytes[1] ?? 0;
        const b2 = euroBytes[2] ?? 0;
        controller.enqueue(
          new Uint8Array([...encoder.encode('<!doctype html><html><head><title>'), b0, b1]),
        );
        controller.enqueue(new Uint8Array([b2, ...encoder.encode('</title></he')]));
        controller.enqueue(encoder.encode('ad><body>Hello</body></html>'));
        controller.close();
      },
    });

    const transformed = source.pipeThrough(
      createHeadInjectionTransform('<script type="module" src="/@vite/client"></script>'),
    );
    const reader = transformed.getReader();
    let output = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      output += decoder.decode(value, { stream: true });
    }
    output += decoder.decode();

    expect(output).toBe(
      '<!doctype html><html><head><title>€</title><script type="module" src="/@vite/client"></script></head><body>Hello</body></html>',
    );
  });

  it('cancels upstream streaming response on mid-stream client abort and includes cold-start entry CSS', async () => {
    const appDir = await createDevSsrFixtureApp({ ssr: true });
    await writeFile(path.join(appDir, 'src/index.css'), `.cold-start-entry { color: navy; }\n`);
    await mkdir(path.join(appDir, 'app/routes/api/stream'), { recursive: true });
    await writeFile(
      path.join(appDir, 'app/routes/api/stream/route.ts'),
      `export function GET() {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('first-chunk\\n'));
    },
    cancel() {
      (globalThis as Record<string, unknown>).__fkDevStreamCancelled = true;
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/plain' } });
}
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    // 1. Cold-start SSR request includes src/index.css before /src/main.tsx is requested
    const coldRes = await fetch(devServer.url);
    expect(coldRes.status).toBe(200);
    const coldHtml = await coldRes.text();
    expect(coldHtml).toContain('/src/index.css');

    // 2. Mid-stream abort cancels upstream ReadableStream
    const abortCtrl = new AbortController();
    const streamRes = await fetch(`${devServer.url}api/stream`, { signal: abortCtrl.signal });
    const reader = streamRes.body?.getReader();
    const first = await reader?.read();
    expect(new TextDecoder().decode(first?.value)).toBe('first-chunk\n');
    abortCtrl.abort();
    await waitForCondition(() =>
      Promise.resolve(Boolean((globalThis as Record<string, unknown>).__fkDevStreamCancelled)),
    );
  });
});
