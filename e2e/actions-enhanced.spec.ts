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

async function createEnhancedActionApp(): Promise<string> {
  const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-e2e-actions-enhanced-'));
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
    `import {
  Form,
  useActionData,
  useLoaderData,
  useNavigation,
  type ActionArgs,
} from '@frankenkit/router';
import { redirect } from '@frankenkit/server';

let serverCount = 0;

export function loader() {
  return { count: serverCount };
}

export async function action({ request }: ActionArgs) {
  const fd = await request.formData();
  const intent = String(fd.get('intent') ?? '');
  const name = String(fd.get('name') ?? '').trim();

  if (intent === 'save' && !name) {
    return Response.json({ error: 'Name required', intent }, { status: 422 });
  }
  if (intent === 'save') {
    serverCount += 1;
    return { saved: name, intent, count: serverCount };
  }
  if (intent === 'finish') {
    serverCount += 1;
    return redirect('/done?name=' + encodeURIComponent(name || 'Guest'), 303);
  }
  return { saved: 'unknown' };
}

export default function EnhancedFormPage() {
  const loaderData = useLoaderData<{ readonly count: number }>();
  const actionData = useActionData<{
    readonly error?: string;
    readonly saved?: string;
    readonly intent?: string;
  }>();
  const navigation = useNavigation();

  return (
    <section>
      <p data-testid="nav-state">{navigation.state}</p>
      <p data-testid="loader-count">Count:{loaderData.count}</p>
      {actionData?.error ? <p data-testid="form-error">{actionData.error}</p> : null}
      {actionData?.saved ? (
        <p data-testid="form-saved">
          Saved:{actionData.saved}|{actionData.intent}
        </p>
      ) : null}
      <Form method="post" action="/">
        <input name="name" data-testid="name-input" />
        <button type="submit" name="intent" value="save" data-testid="save-btn">
          Save
        </button>
        <button type="submit" name="intent" value="finish" data-testid="finish-btn">
          Finish
        </button>
      </Form>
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
  return <h1 data-testid="done-heading">Done:{data.name}</h1>;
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

async function startCliServer(
  cwd: string,
  subcommand: 'dev' | 'start',
): Promise<{ readonly child: ChildProcess; readonly url: string }> {
  const port = await getFreePort();
  const child = spawn('node', [cliBin, subcommand, '--port', String(port), '--host', '127.0.0.1'], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  spawnedChildren.push(child);

  const url = await new Promise<string>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timed out starting ${subcommand}: ${stdout} ${stderr}`));
    }, 15000);
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      const m = stdout.match(/(?:ready in \d+ms|listening)\s*->\s*(http:\/\/\S+)/);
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

for (const mode of ['dev', 'start'] as const) {
  test(`hydrated <Form> handles 422 validation, submitter name/value, revalidation, and 303 redirect without reload (${mode})`, async ({
    page,
  }) => {
    const appDir = await createEnhancedActionApp();
    if (mode === 'start') {
      await runCli(appDir, ['build']);
    }
    const { url } = await startCliServer(appDir, mode);

    const dataPostUrls: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('__frankenkit/data') && req.method() === 'POST') {
        dataPostUrls.push(req.url());
      }
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('nav-state')).toHaveText('idle');
    await expect(page.getByTestId('loader-count')).toHaveText('Count:0');

    // Marker to prove no full document reload occurs across enhanced submissions & redirect
    await page.evaluate(() => {
      (window as unknown as { __frankenkitNoReload?: boolean }).__frankenkitNoReload = true;
    });

    // 1. Empty submit -> 422 validation response via __frankenkit/data, useActionData() updated, count stays 0
    await page.getByTestId('save-btn').click();
    await expect(page.getByTestId('form-error')).toHaveText('Name required');
    await expect(page.getByTestId('loader-count')).toHaveText('Count:0');
    await expect(page.getByTestId('nav-state')).toHaveText('idle');
    expect(dataPostUrls.length).toBe(1);

    // 2. Valid save -> 200 actionData + revalidated loader Count:1 without full reload
    await page.getByTestId('name-input').fill('Ada');
    await page.getByTestId('save-btn').click();
    await expect(page.getByTestId('form-saved')).toHaveText('Saved:Ada|save');
    await expect(page.getByTestId('loader-count')).toHaveText('Count:1');
    expect(
      await page.evaluate(
        () => (window as unknown as { __frankenkitNoReload?: boolean }).__frankenkitNoReload,
      ),
    ).toBe(true);

    // 3. Finish submitter -> 303 redirect descriptor navigates to /done without full reload
    await page.getByTestId('name-input').fill('Grace');
    await page.getByTestId('finish-btn').click();
    await expect(page.getByTestId('done-heading')).toHaveText('Done:Grace');
    expect(page.url()).toBe(`${url}/done?name=Grace`);
    expect(
      await page.evaluate(
        () => (window as unknown as { __frankenkitNoReload?: boolean }).__frankenkitNoReload,
      ),
    ).toBe(true);
  });
}
