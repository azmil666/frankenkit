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

async function createSecurityApp(securityConfigLiteral: string): Promise<string> {
  const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-e2e-security-'));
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
    path.join(appDir, 'frankenkit.config.ts'),
    `import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  routesDir: 'app/routes',
  outDir: 'dist',
  ssr: true,
  security: ${securityConfigLiteral},
});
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
    `import { useLoaderData, type ActionArgs } from '@frankenkit/router';

let actionCount = 0;

export function loader() {
  return { count: actionCount };
}

export async function action({ request }: ActionArgs) {
  const text = await request.text();
  actionCount += 1;
  return { ok: true, count: actionCount, receivedBytes: text.length };
}

export default function SecurityHome() {
  const data = useLoaderData<{ readonly count: number }>();
  return <h1 data-testid="action-count">Count:{data.count}</h1>;
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/boom-loader.tsx'),
    `export function loader() {
  throw new Error('SECRET_LOADER_TOKEN_12345');
}

export default function BoomLoader() {
  return <p>unreachable</p>;
}
`,
  );

  await writeFile(
    path.join(appDir, 'app/routes/boom-action.tsx'),
    `export function action() {
  throw new Error('SECRET_ACTION_TOKEN_67890');
}

export default function BoomAction() {
  return <p>action page</p>;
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

async function startBuiltServer(
  cwd: string,
): Promise<{ readonly child: ChildProcess; readonly url: string }> {
  await runCli(cwd, ['build']);
  const port = await getFreePort();
  const child = spawn('node', [cliBin, 'start', '--port', String(port), '--host', '127.0.0.1'], {
    cwd,
    env: { ...process.env, NODE_ENV: 'production' },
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
          if (child.exitCode !== null || child.killed) {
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

test('enforces CSRF, body-size limits, untrusted-proxy default, and production error sanitization end-to-end', async ({
  page,
}) => {
  const appDir = await createSecurityApp(
    '{ maxBodyBytes: 128, csrf: { enabled: true }, trustProxy: false }',
  );
  const { url: baseUrl } = await startBuiltServer(appDir);

  async function readActionCount(): Promise<number> {
    const res = await fetch(`${baseUrl}/__frankenkit/data?url=%2F`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { loaderData: Record<string, { count: number }> };
    return body.loaderData['routes/index']?.count ?? -1;
  }

  expect(await readActionCount()).toBe(0);

  // A. CSRF enforcement
  // 1. Cross-origin native POST -> 403, action not executed
  const crossOriginNative = await fetch(`${baseUrl}/`, {
    method: 'POST',
    headers: {
      origin: 'https://evil.example',
      'sec-fetch-site': 'cross-site',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'payload=1',
  });
  expect(crossOriginNative.status).toBe(403);
  expect(await readActionCount()).toBe(0);

  // 2. Cross-origin __frankenkit/data POST -> 403, action not executed
  const crossOriginData = await fetch(`${baseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      origin: 'https://evil.example',
      'sec-fetch-site': 'cross-site',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'payload=1',
  });
  expect(crossOriginData.status).toBe(403);
  expect(await readActionCount()).toBe(0);

  // 3. Missing origin signals -> 403 (fail-closed)
  const missingOrigin = await fetch(`${baseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'payload=1',
  });
  expect(missingOrigin.status).toBe(403);
  expect(await readActionCount()).toBe(0);

  // 4. Sec-Fetch-Site: none -> 403
  const secFetchNone = await fetch(`${baseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      'sec-fetch-site': 'none',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'payload=1',
  });
  expect(secFetchNone.status).toBe(403);
  expect(await readActionCount()).toBe(0);

  // 5. Untrusted forwarded headers with trustProxy: false -> 403
  const untrustedProxy = await fetch(`${baseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'proxy.example',
      origin: 'https://proxy.example',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'payload=1',
  });
  expect(untrustedProxy.status).toBe(403);
  expect(await readActionCount()).toBe(0);

  // 6. Valid same-origin mutation -> 200 and increments count
  const validSameOrigin = await fetch(`${baseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      origin: baseUrl,
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'payload=ok',
  });
  expect(validSameOrigin.status).toBe(200);
  const validBody = (await validSameOrigin.json()) as {
    actionData: { ok: boolean; count: number };
  };
  expect(validBody.actionData.ok).toBe(true);
  expect(validBody.actionData.count).toBe(1);

  // B. Body-size enforcement (maxBodyBytes: 128)
  // 1. Oversized declared Content-Length -> 413 response, action not executed
  const oversizedDeclared = await fetch(`${baseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      origin: baseUrl,
      'content-type': 'text/plain',
    },
    body: 'a'.repeat(512),
  });
  expect(oversizedDeclared.status).toBe(413);
  expect(await oversizedDeclared.text()).toContain('Payload Too Large');
  expect(await readActionCount()).toBe(1);

  // 2. Oversized streamed body without Content-Length -> 413 response, action not executed
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('x'.repeat(100)));
      controller.enqueue(encoder.encode('y'.repeat(100)));
      controller.close();
    },
  });
  const oversizedStream = await fetch(`${baseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      origin: baseUrl,
      'content-type': 'text/plain',
    },
    body: stream,
    duplex: 'half',
  } as RequestInit);
  expect(oversizedStream.status).toBe(413);
  expect(await readActionCount()).toBe(1);

  // D. Production error sanitization (loader & action 5xx)
  const loaderHtmlRes = await fetch(`${baseUrl}/boom-loader`);
  expect(loaderHtmlRes.status).toBe(500);
  const loaderSsrHtml = await loaderHtmlRes.text();
  expect(loaderSsrHtml).toContain('Internal Server Error');
  expect(loaderSsrHtml).not.toContain('SECRET_LOADER_TOKEN_12345');
  expect(loaderSsrHtml).not.toContain('at loader');

  const pageRes = await page.goto(`${baseUrl}/boom-loader`);
  expect(pageRes?.status()).toBe(500);
  expect(await page.content()).not.toContain('SECRET_LOADER_TOKEN_12345');

  const loaderDataRes = await fetch(`${baseUrl}/__frankenkit/data?url=%2Fboom-loader`);
  expect(loaderDataRes.status).toBe(500);
  expect(await loaderDataRes.json()).toEqual({
    __frankenkitError: true,
    message: 'Internal Server Error',
    status: 500,
  });

  const actionHtmlRes = await fetch(`${baseUrl}/boom-action`, {
    method: 'POST',
    headers: { origin: baseUrl },
  });
  expect(actionHtmlRes.status).toBe(500);
  const actionHtmlText = await actionHtmlRes.text();
  expect(actionHtmlText).toContain('Internal Server Error');
  expect(actionHtmlText).not.toContain('SECRET_ACTION_TOKEN_67890');

  const actionDataRes = await fetch(`${baseUrl}/__frankenkit/data?url=%2Fboom-action`, {
    method: 'POST',
    headers: { origin: baseUrl },
  });
  expect(actionDataRes.status).toBe(500);
  expect(await actionDataRes.json()).toEqual({
    __frankenkitError: true,
    message: 'Internal Server Error',
    status: 500,
  });
});

test('enforces trustProxy forwarded origin and explicit security.origin precedence', async () => {
  // 1. trustProxy: true without explicit security.origin
  const proxyAppDir = await createSecurityApp('{ trustProxy: true, csrf: { enabled: true } }');
  const { url: proxyBaseUrl } = await startBuiltServer(proxyAppDir);

  const validProxyRes = await fetch(`${proxyBaseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'app.example.com',
      origin: 'https://app.example.com',
      'content-type': 'text/plain',
    },
    body: 'ok',
  });
  expect(validProxyRes.status).toBe(200);
  const validProxyJson = (await validProxyRes.json()) as { actionData: { count: number } };
  expect(validProxyJson.actionData.count).toBe(1);

  // Mismatched origin vs forwarded host -> 403
  const mismatchedProxyRes = await fetch(`${proxyBaseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'app.example.com',
      origin: proxyBaseUrl,
    },
  });
  expect(mismatchedProxyRes.status).toBe(403);

  // Conflicting X-Forwarded-Host -> 400
  const conflictingProxyRes = await fetch(`${proxyBaseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'a.example.com, b.example.com',
      origin: 'https://a.example.com',
    },
  });
  expect(conflictingProxyRes.status).toBe(400);

  // 2. Explicit security.origin takes precedence over trustProxy forwarded headers
  const explicitOriginAppDir = await createSecurityApp(
    "{ trustProxy: true, origin: 'https://canonical.example', csrf: { enabled: true } }",
  );
  const { url: explicitBaseUrl } = await startBuiltServer(explicitOriginAppDir);

  const spoofedForwardedRes = await fetch(`${explicitBaseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'spoofed.example',
      origin: 'https://spoofed.example',
    },
  });
  expect(spoofedForwardedRes.status).toBe(403);

  const canonicalOriginRes = await fetch(`${explicitBaseUrl}/__frankenkit/data?url=%2F`, {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'spoofed.example',
      origin: 'https://canonical.example',
    },
  });
  expect(canonicalOriginRes.status).toBe(200);
});
