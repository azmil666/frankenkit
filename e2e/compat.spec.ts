import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const repoRoot = path.resolve(import.meta.dirname, '..');
const compatDir = path.join(repoRoot, 'compat');
const cliBin = path.join(repoRoot, 'packages/frankenkit-cli/dist/bin.js');

const spawnedChildren: ChildProcess[] = [];

async function runCliOnce(args: readonly string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn('node', [cliBin, ...args], {
      cwd: compatDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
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

async function startCompatServer(): Promise<{
  readonly child: ChildProcess;
  readonly url: string;
}> {
  const child = spawn('node', [cliBin, 'start', '--host', '127.0.0.1', '--port', '43961'], {
    cwd: compatDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  spawnedChildren.push(child);

  const url = await new Promise<string>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timed out waiting for compat server. stdout=${stdout} stderr=${stderr}`));
    }, 10000);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      const match = stdout.match(/->\s*(http:\/\/[^\s]+)/);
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
      reject(new Error(`compat server exited early (${String(code)}): ${stderr}`));
    });
  });

  return { child, url };
}

test.afterEach(async () => {
  await Promise.all(
    spawnedChildren.splice(0).map(
      (child) =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null || child.killed) {
            resolve();
            return;
          }
          child.once('exit', () => resolve());
          child.kill('SIGTERM');
          setTimeout(() => {
            if (child.exitCode === null) child.kill('SIGKILL');
            resolve();
          }, 3000);
        }),
    ),
  );
});

test('hydrates and runs zustand, Radix Dialog, TanStack Query, React Hook Form, lucide-react, CSS Modules, and clsx with zero warnings', async ({
  page,
}) => {
  await runCliOnce(['typegen']);
  await runCliOnce(['build']);
  const { url } = await startCompatServer();

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.text().toLowerCase().includes('hydration')) {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto(`${url}?user=e2euser&count=7`, { waitUntil: 'networkidle' });

  // TanStack Query hydrated server-prefetched data without unnecessary initial refetch
  await expect(page.getByTestId('query-greeting')).toHaveText('Hello e2euser from SSR prefetch');
  await expect(page.getByTestId('query-fetch-status')).toHaveText('fetchStatus:idle');

  // Lucide React icon rendered as SVG with non-zero dimensions
  const iconBox = await page.getByTestId('lucide-icon').boundingBox();
  expect(iconBox).not.toBeNull();
  expect(iconBox?.width).toBeGreaterThan(0);

  // Zustand hydrated count and client-side updates
  await expect(page.getByTestId('zustand-count')).toHaveText('Count: 7');
  await page.getByTestId('zustand-inc').click();
  await expect(page.getByTestId('zustand-count')).toHaveText('Count: 8');

  // CSS Modules + clsx conditional styling
  const panel = page.getByTestId('compat-panel');
  await page.getByTestId('toggle-highlight').click();
  await expect(panel).toHaveCSS('border-top-color', 'rgb(37, 99, 235)');

  // Radix Dialog open/close + Portal + Escape accessibility
  await page.getByTestId('dialog-open').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const insideRoot = await dialog.evaluate((el) => Boolean(el.closest('#root')));
  expect(insideRoot).toBe(false);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.getByTestId('dialog-open').click();
  await expect(dialog).toBeVisible();
  await page.getByTestId('dialog-close').click();
  await expect(dialog).toBeHidden();

  // React Hook Form validation errors and valid submission
  await page.getByTestId('rhf-submit').click();
  await expect(page.getByTestId('rhf-name-error')).toHaveText('Name is required');
  await expect(page.getByTestId('rhf-email-error')).toHaveText('Email is required');

  await page.getByTestId('rhf-name').fill('Ada Lovelace');
  await page.getByTestId('rhf-email').fill('ada@example.com');
  await page.getByTestId('rhf-submit').click();
  await expect(page.getByTestId('rhf-result')).toContainText(
    'Submitted: Ada Lovelace (ada@example.com)',
  );

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
