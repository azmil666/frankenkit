import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const repoRoot = path.resolve(import.meta.dirname, '..');
const exampleDir = path.join(repoRoot, 'examples/ssr');
const cliBin = path.join(repoRoot, 'packages/frankenkit-cli/dist/bin.js');

const spawnedChildren: ChildProcess[] = [];

async function startCliProcess(
  args: readonly string[],
  readyRegex: RegExp,
): Promise<{ readonly child: ChildProcess; readonly url: string }> {
  const child = spawn('node', [cliBin, ...args], {
    cwd: exampleDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  spawnedChildren.push(child);

  const url = await new Promise<string>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(
        new Error(
          `Timed out waiting for CLI (${args.join(' ')}). stdout=${stdout} stderr=${stderr}`,
        ),
      );
    }, 10000);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      const match = stdout.match(readyRegex);
      if (match?.[1]) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`CLI exited early (${String(code)}): ${stderr}`));
    });
  });

  return { child, url };
}

async function stopCliProcess(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null) {
    return child.exitCode;
  }
  return new Promise<number | null>((resolve) => {
    child.once('exit', (code) => {
      resolve(code);
    });
    child.kill('SIGTERM');
  });
}

test.afterEach(async () => {
  await Promise.all(spawnedChildren.splice(0).map((child) => stopCliProcess(child)));
});

test('examples/ssr dev server renders SSR HTML and hydrates interactive Counter', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  const { child, url } = await startCliProcess(
    ['dev', '--root', exampleDir, '--port', '44111'],
    /->\s*(http:\/\/[^\s]+)/,
  );

  // Verify raw HTTP SSR HTML before browser JS runs
  const rawRes = await fetch(url);
  expect(rawRes.status).toBe(200);
  const rawHtml = await rawRes.text();
  expect(rawHtml).toContain('FrankenKit SSR Example');
  expect(rawHtml).toContain('__FRANKENKIT_DATA__');

  await page.goto(url);
  await page.waitForFunction(
    () => document.documentElement.dataset['frankenkitHydrated'] === 'true',
  );

  const button = page.getByRole('button', { name: 'Count: 0' });
  await button.click();
  await expect(page.getByRole('button', { name: 'Count: 1' })).toBeVisible();

  await page.getByRole('link', { name: 'User Ada' }).click();
  await expect(page.getByRole('heading', { name: 'User Profile' })).toBeVisible();
  await expect(page.getByText('ada', { exact: true })).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);

  await stopCliProcess(child);
});

test('examples/ssr production build + frankenkit start serves SSR HTML, assets, and hydrates Counter', async ({
  page,
}) => {
  await new Promise<void>((resolve, reject) => {
    const buildChild = spawn('node', [cliBin, 'build', '--root', exampleDir], {
      cwd: exampleDir,
      stdio: 'pipe',
    });
    let stderr = '';
    buildChild.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    buildChild.once('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`frankenkit build failed (${String(code)}): ${stderr}`));
    });
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  const { child, url } = await startCliProcess(
    ['start', '--root', exampleDir, '--port', '44112'],
    /->\s*(http:\/\/[^\s]+)/,
  );

  const rawRes = await fetch(url);
  expect(rawRes.status).toBe(200);
  const rawHtml = await rawRes.text();
  expect(rawHtml).toContain('FrankenKit SSR Example');

  const cssMatch = rawHtml.match(/href="(\/assets\/[^"]+\.css)"/);
  expect(cssMatch?.[1]).toBeDefined();
  const cssRes = await fetch(`${url.replace(/\/$/, '')}${cssMatch?.[1] ?? ''}`);
  expect(cssRes.status).toBe(200);
  expect(cssRes.headers.get('content-type')).toContain('text/css');

  await page.goto(url);
  await page.waitForFunction(
    () => document.documentElement.dataset['frankenkitHydrated'] === 'true',
  );

  await page.getByRole('button', { name: 'Count: 0' }).click();
  await expect(page.getByRole('button', { name: 'Count: 1' })).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);

  await page.goto(`${url}does-not-exist`);
  await expect(page.getByRole('heading', { name: '404 — Page Not Found' })).toBeVisible();
  expect(pageErrors).toEqual([]);

  const exitCode = await stopCliProcess(child);
  expect(exitCode).toBe(0);
});
