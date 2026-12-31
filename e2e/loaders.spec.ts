import { spawn, type ChildProcess } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const repoRoot = path.resolve(import.meta.dirname, '..');
const ssrExampleDir = path.join(repoRoot, 'examples/ssr');
const cliBin = path.join(repoRoot, 'packages/frankenkit-cli/dist/bin.js');

const tempDirs: string[] = [];
const spawnedChildren: ChildProcess[] = [];

async function createLoaderApp(): Promise<string> {
  const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-e2e-loaders-'));
  tempDirs.push(appDir);

  await cp(ssrExampleDir, appDir, {
    recursive: true,
    filter: (src) =>
      !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
  });

  const nmDir = path.join(appDir, 'node_modules');
  await mkdir(nmDir, { recursive: true });
  const exampleNm = path.join(ssrExampleDir, 'node_modules');
  for (const entry of await readdir(exampleNm)) {
    if (entry === '@frankenkit') continue;
    await symlink(path.join(exampleNm, entry), path.join(nmDir, entry));
  }
  const frankenkitScope = path.join(nmDir, '@frankenkit');
  await mkdir(frankenkitScope, { recursive: true });
  for (const pkg of ['core', 'router', 'vite', 'server', 'react', 'node', 'cli']) {
    await symlink(
      path.join(repoRoot, `packages/frankenkit-${pkg}`),
      path.join(frankenkitScope, pkg),
    );
  }

  await writeFile(
    path.join(appDir, 'src/secret.server.ts'),
    `import 'frankenkit/server-only';
export function getSecretGreeting(name: string): string {
  return 'ServerGreeting:' + name;
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/_layout.tsx'),
    `import { Outlet, useLoaderData, Link } from '@frankenkit/router';

export function loader() {
  return { appTitle: 'FrankenKitLoaders' };
}

export default function RootLayout() {
  const data = useLoaderData<{ readonly appTitle: string }>();
  return (
    <div>
      <header data-testid="layout-title">{data.appTitle}</header>
      <nav>
        <Link to="/" data-testid="nav-home">Home</Link>
        <Link to="/users/[id]" params={{ id: 'ada' }} search={{ tab: 'projects' }} data-testid="nav-ada">Ada</Link>
        <Link to="/protected" data-testid="nav-protected">Protected</Link>
        <Link to="/boom" data-testid="nav-boom">Boom</Link>
      </nav>
      <main>
        <Outlet />
      </main>
    </div>
  );
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/_error.tsx'),
    `import type { ErrorBoundaryProps } from '@frankenkit/router';

export default function ErrorPage({ error }: ErrorBoundaryProps) {
  return (
    <div data-testid="error-boundary">
      {error instanceof Error ? error.message : 'Error'}
    </div>
  );
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/index.tsx'),
    `import { useLoaderData } from '@frankenkit/router';
import { getSecretGreeting } from '../../src/secret.server.js';

export function loader() {
  return { greeting: getSecretGreeting('Home') };
}

export default function HomePage() {
  const data = useLoaderData<{ readonly greeting: string }>();
  return <h1 data-testid="home-greeting">{data.greeting}</h1>;
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/users/[id].tsx'),
    `import { useLoaderData, useSearch, type LoaderArgs, type RawSearchParams } from '@frankenkit/router';
import { getSecretGreeting } from '../../../src/secret.server.js';

export function validateSearch(raw: RawSearchParams) {
  return {
    tab: typeof raw['tab'] === 'string' ? raw['tab'] : 'overview',
  };
}

export function loader({ params, search }: LoaderArgs<{ readonly id: string }, { readonly tab: string }>) {
  return {
    user: getSecretGreeting(params.id),
    tab: search.tab,
  };
}

export default function UserPage() {
  const data = useLoaderData<{ readonly user: string; readonly tab: string }>();
  const search = useSearch<{ readonly tab: string }>();
  return (
    <div data-testid="user-view">
      {data.user}|{search.tab}
    </div>
  );
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/protected.tsx'),
    `import { redirect } from '@frankenkit/server';

export function loader() {
  throw redirect('/login', 302);
}

export default function ProtectedPage() {
  return <div>Protected</div>;
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/login.tsx'),
    `import { useLoaderData } from '@frankenkit/router';

export function loader() {
  return { prompt: 'PleaseLogIn' };
}

export default function LoginPage() {
  const data = useLoaderData<{ readonly prompt: string }>();
  return <h2 data-testid="login-prompt">{data.prompt}</h2>;
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/boom.tsx'),
    `export function loader() {
  throw new Error('ServerLoaderExploded');
}

export default function BoomPage() {
  return <div>Boom</div>;
}
`,
  );

  return appDir;
}

async function runCli(cwd: string, args: readonly string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn('node', [cliBin, ...args], { cwd, stdio: 'pipe' });
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    child.once('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`CLI ${args.join(' ')} failed (${String(code)}): ${stderr}`));
      }
    });
  });
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        const port = addr.port;
        srv.close(() => {
          resolve(port);
        });
      } else {
        srv.close(() => {
          reject(new Error('Failed to get free port'));
        });
      }
    });
    srv.on('error', reject);
  });
}

async function startServer(
  cwd: string,
): Promise<{ readonly child: ChildProcess; readonly url: string }> {
  const port = await getFreePort();
  const child = spawn('node', [cliBin, 'start', '--port', String(port), '--host', '127.0.0.1'], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  spawnedChildren.push(child);

  const url = await new Promise<string>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timed out starting server: ${stdout} ${stderr}`));
    }, 10000);
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      const m = stdout.match(/listening\s*->\s*(http:\/\/\S+)/);
      if (m?.[1]) {
        clearTimeout(timer);
        resolve(m[1].replace(/\/$/, ''));
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
  });

  return { child, url };
}

test.afterEach(async () => {
  await Promise.all(
    spawnedChildren.splice(0).map(
      (child) =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null) {
            resolve();
            return;
          }
          child.once('exit', () => resolve());
          child.kill('SIGTERM');
        }),
    ),
  );
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

test('SSR loaders, hydration without refetch, client __frankenkit/data navigation, redirects, errors, and back/forward', async ({
  page,
}) => {
  const appDir = await createLoaderApp();
  await runCli(appDir, ['build']);
  const { url } = await startServer(appDir);

  const dataRequests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('__frankenkit/data')) {
      dataRequests.push(req.url());
    }
  });

  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  // 1. Initial SSR load renders loader data without issuing __frankenkit/data request
  await page.goto(url, { waitUntil: 'networkidle' });
  await expect(page.getByTestId('layout-title')).toHaveText('FrankenKitLoaders');
  await expect(page.getByTestId('home-greeting')).toHaveText('ServerGreeting:Home');
  expect(dataRequests).toHaveLength(0);

  // Mark window to verify client-side navigation does not full-reload
  await page.evaluate(() => {
    (window as unknown as { __frankenkitNoReload?: boolean }).__frankenkitNoReload = true;
  });

  // 2. Client-side navigation fetches __frankenkit/data and renders dynamic + search data
  await page.getByTestId('nav-ada').click();
  await expect(page.getByTestId('user-view')).toHaveText('ServerGreeting:ada|projects');
  expect(page.url()).toBe(`${url}/users/ada?tab=projects`);
  expect(dataRequests.length).toBe(1);
  expect(dataRequests[0]).toContain('/__frankenkit/data?url=%2Fusers%2Fada%3Ftab%3Dprojects');
  expect(
    await page.evaluate(
      () => (window as unknown as { __frankenkitNoReload?: boolean }).__frankenkitNoReload,
    ),
  ).toBe(true);

  // 3. Browser back fetches data for '/'
  await page.goBack();
  await expect(page.getByTestId('home-greeting')).toHaveText('ServerGreeting:Home');

  // 4. Client navigation to redirecting route follows redirect to /login
  await page.getByTestId('nav-protected').click();
  await expect(page.getByTestId('login-prompt')).toHaveText('PleaseLogIn');
  expect(page.url()).toBe(`${url}/login`);

  // 5. Client navigation to failing loader renders _error.tsx boundary (sanitized in production)
  expect(consoleErrors).toEqual([]);
  await page.getByTestId('nav-boom').click();
  await expect(page.getByTestId('error-boundary')).toHaveText('Internal Server Error');
});
