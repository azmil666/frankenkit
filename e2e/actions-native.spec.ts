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

async function createNoJsActionApp(): Promise<string> {
  const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-e2e-actions-native-'));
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
    path.join(appDir, 'app/routes/index.tsx'),
    `import { useLoaderData, type ActionArgs, type RouteComponentProps } from '@frankenkit/router';
import { redirect } from '@frankenkit/server';

let submissions = 0;

export function loader() {
  return { count: submissions };
}

export async function action({ request }: ActionArgs) {
  const formData = await request.formData();
  const name = String(formData.get('name') ?? '').trim();
  if (!name) {
    return Response.json({ error: 'Name is required' }, { status: 422 });
  }
  submissions += 1;
  return redirect('/done?name=' + encodeURIComponent(name), 303);
}

export default function FormPage({
  actionData,
}: RouteComponentProps<Record<string, string>, { readonly count: number }, Record<string, never>, { readonly error?: string }>) {
  const data = useLoaderData<{ readonly count: number }>();
  return (
    <section>
      <p data-testid="loader-count">Count:{data.count}</p>
      {actionData?.error ? <p data-testid="form-error">{actionData.error}</p> : null}
      <form method="post" action="/">
        <input name="name" data-testid="name-input" />
        <button type="submit" data-testid="submit-btn">Submit</button>
      </form>
    </section>
  );
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/done.tsx'),
    `import { useLoaderData, type LoaderArgs } from '@frankenkit/router';

export function loader({ url }: LoaderArgs) {
  return { name: url.searchParams.get('name') ?? '' };
}

export default function DonePage() {
  const data = useLoaderData<{ readonly name: string }>();
  return <h1 data-testid="done-heading">Saved:{data.name}</h1>;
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

test.use({ javaScriptEnabled: false });

test.afterEach(async () => {
  await Promise.all(
    spawnedChildren.splice(0).map(
      (child) =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null) {
            resolve();
            return;
          }
          child.once('exit', () => {
            resolve();
          });
          child.kill('SIGTERM');
        }),
    ),
  );
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

test('native HTML POST form works with JavaScript disabled (422 validation HTML and 303 PRG redirect)', async ({
  page,
}) => {
  const appDir = await createNoJsActionApp();
  await runCli(appDir, ['build']);
  const { url } = await startServer(appDir);

  await page.goto(url);
  await expect(page.getByTestId('loader-count')).toHaveText('Count:0');

  // Empty submit -> 422 HTML response with validation error and revalidated loader
  const [validationResponse] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST'),
    page.getByTestId('submit-btn').click(),
  ]);
  expect(validationResponse.status()).toBe(422);
  await expect(page.getByTestId('form-error')).toHaveText('Name is required');
  await expect(page.getByTestId('loader-count')).toHaveText('Count:0');

  // Valid submit -> 303 PRG redirect to /done
  await page.getByTestId('name-input').fill('Ada');
  await page.getByTestId('submit-btn').click();
  await expect(page.getByTestId('done-heading')).toHaveText('Saved:Ada');
  expect(page.url()).toBe(`${url}/done?name=Ada`);
});
