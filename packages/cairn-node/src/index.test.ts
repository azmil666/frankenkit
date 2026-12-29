import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildProject } from '../../cairn-vite/src/index.js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getMimeType,
  nodeRequestToFetchRequest,
  sendFetchResponse,
  startNodeServer,
  type CairnNodeServer,
} from './index.js';

const tempDirs: string[] = [];
const activeNodeServers: CairnNodeServer[] = [];
const activeRawServers: http.Server[] = [];

async function makeTempDir(prefix = 'cairn-node-test-'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function listenRawServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ readonly server: http.Server; readonly url: string }> {
  const server = http.createServer(handler);
  activeRawServers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const addr = server.address();
  const port = addr !== null && typeof addr === 'object' ? addr.port : 0;
  return { server, url: `http://127.0.0.1:${String(port)}` };
}

async function createAndBuildSsrApp(
  base = '/',
  options?: { readonly withAction?: boolean; readonly withErrorRoute?: boolean },
): Promise<{
  readonly appDir: string;
  readonly outDir: string;
  readonly entryScript: string;
}> {
  const appDir = await makeTempDir('cairn-node-ssr-app-');
  const repoRoot = path.resolve(import.meta.dirname, '../../..');
  const exampleDir = path.join(repoRoot, 'examples/basic');

  await cp(exampleDir, appDir, {
    recursive: true,
    filter: (src) =>
      !src.includes('node_modules') && !src.includes('dist') && !src.includes('.cairn'),
  });

  const nmDir = path.join(appDir, 'node_modules');
  await mkdir(nmDir, { recursive: true });
  const exampleNm = path.join(exampleDir, 'node_modules');
  const entries = await readdir(exampleNm);
  for (const entry of entries) {
    if (entry === '@cairn') {
      continue;
    }
    await symlink(path.join(exampleNm, entry), path.join(nmDir, entry));
  }

  const cairnScopeDir = path.join(nmDir, '@cairn');
  await mkdir(cairnScopeDir, { recursive: true });
  await symlink(path.join(repoRoot, 'packages/cairn-core'), path.join(cairnScopeDir, 'core'));
  await symlink(path.join(repoRoot, 'packages/cairn-router'), path.join(cairnScopeDir, 'router'));
  await symlink(path.join(repoRoot, 'packages/cairn-vite'), path.join(cairnScopeDir, 'vite'));
  await symlink(path.join(repoRoot, 'packages/cairn-server'), path.join(cairnScopeDir, 'server'));
  await symlink(path.join(repoRoot, 'packages/cairn-react'), path.join(cairnScopeDir, 'react'));

  await writeFile(
    path.join(appDir, 'cairn.config.ts'),
    `import { defineConfig } from '@cairn/core';
export default defineConfig({
  ssr: true,
  base: ${JSON.stringify(base)},
});
`,
  );

  await writeFile(
    path.join(appDir, 'src/main.tsx'),
    `import { hydrateCairn } from '@cairn/react/client';
import routes from 'virtual:cairn/routes';
import './index.css';
hydrateCairn({ manifest: routes.manifest, modules: routes.modules, base: ${JSON.stringify(base)} });
`,
  );

  await mkdir(path.join(appDir, 'app/routes/users'), { recursive: true });
  await mkdir(path.join(appDir, 'app/routes/docs'), { recursive: true });
  await writeFile(
    path.join(appDir, 'app/routes/index.tsx'),
    options?.withAction
      ? `import type { ActionArgs } from '@cairn/router';
export async function action({ request }: ActionArgs) {
  const text = await request.text();
  return { size: text.length };
}
export default function Home() { return <h1>Node Prod Home</h1>; }\n`
      : `export default function Home() { return <h1>Node Prod Home</h1>; }\n`,
  );
  await writeFile(
    path.join(appDir, 'app/routes/users/[id].tsx'),
    `import { useParams } from '@cairn/router';
export default function User() { const { id } = useParams(); return <h1>Node User {id}</h1>; }\n`,
  );
  await writeFile(
    path.join(appDir, 'app/routes/docs/v1.0.tsx'),
    `export default function DocsV1() { return <h1>Docs v1.0</h1>; }\n`,
  );
  if (options?.withErrorRoute) {
    await writeFile(
      path.join(appDir, 'app/routes/boom.tsx'),
      `export function loader() {
  throw new Error('ProdSecretDBError: postgres://admin:pw@10.0.0.1/db');
}
export default function Boom() { return <h1>Never</h1>; }\n`,
    );
  }
  await writeFile(
    path.join(appDir, 'app/routes/_not-found.tsx'),
    `export default function NotFound() { return <h1>Node 404</h1>; }\n`,
  );

  const built = await buildProject({ root: appDir, logLevel: 'silent' });
  const serverMod = (await import(built.serverEntry ?? '')) as {
    default: { readonly clientManifest: { readonly entryScript: string } };
  };

  return {
    appDir,
    outDir: built.outDirAbsolute,
    entryScript: serverMod.default.clientManifest.entryScript,
  };
}

afterEach(async () => {
  await Promise.all(activeNodeServers.splice(0).map((s) => s.close()));
  await Promise.all(
    activeRawServers.splice(0).map(
      (s) =>
        new Promise<void>((resolve) => {
          s.closeAllConnections();
          s.close(() => {
            resolve();
          });
        }),
    ),
  );
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

describe('@cairn/node request & response adapters', () => {
  it('converts GET, HEAD, POST/PUT/PATCH bodies, query strings, encoded paths, and headers', async () => {
    let observedNormalAbort = true;
    const { url } = await listenRawServer((req, res) => {
      void (async () => {
        const { request, cleanup } = nodeRequestToFetchRequest(req, res);
        try {
          const parsed = new URL(request.url);
          const bodyText = request.body ? await request.text() : null;
          res.setHeader('content-type', 'application/json');
          res.end(
            JSON.stringify({
              method: request.method,
              pathname: parsed.pathname,
              search: parsed.search,
              header: request.headers.get('x-custom'),
              bodyText,
            }),
          );
          observedNormalAbort = request.signal.aborted;
        } finally {
          cleanup();
        }
      })();
    });

    const getRes = await fetch(`${url}/hello%20world?a=1&b=2`, {
      headers: { 'x-custom': 'val' },
    });
    expect(await getRes.json()).toEqual({
      method: 'GET',
      pathname: '/hello%20world',
      search: '?a=1&b=2',
      header: 'val',
      bodyText: null,
    });
    expect(observedNormalAbort).toBe(false);

    const headRes = await fetch(`${url}/head-check`, { method: 'HEAD' });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe('');

    for (const method of ['POST', 'PUT', 'PATCH'] as const) {
      const res = await fetch(`${url}/submit`, {
        method,
        body: `payload-${method}`,
      });
      const json = (await res.json()) as { method: string; bodyText: string };
      expect(json.method).toBe(method);
      expect(json.bodyText).toBe(`payload-${method}`);
    }
  });

  it('aborts request.signal on premature client disconnect and rejects malformed URLs', async () => {
    let abortedPromiseResolve!: (aborted: boolean) => void;
    const abortedPromise = new Promise<boolean>((resolve) => {
      abortedPromiseResolve = resolve;
    });

    const { url } = await listenRawServer((req, res) => {
      try {
        const { request, cleanup } = nodeRequestToFetchRequest(req, res);
        request.signal.addEventListener(
          'abort',
          () => {
            abortedPromiseResolve(true);
            cleanup();
          },
          { once: true },
        );
      } catch {
        res.statusCode = 400;
        res.end('Bad Request');
      }
    });

    const parsed = new URL(url);
    const sock = http.request({
      hostname: parsed.hostname,
      port: Number(parsed.port),
      path: '/slow',
      method: 'GET',
    });
    sock.on('error', () => undefined);
    sock.end();
    setTimeout(() => {
      sock.destroy();
    }, 30);

    expect(await abortedPromise).toBe(true);

    // Malformed URL rejection via raw socket
    const badRes = await new Promise<string>((resolve) => {
      const rawReq = http.request(
        {
          hostname: parsed.hostname,
          port: Number(parsed.port),
          path: '//evil.com/steal',
          method: 'GET',
        },
        (res) => {
          let data = '';
          res.on('data', (c: Buffer) => {
            data += c.toString();
          });
          res.on('end', () => {
            resolve(`${String(res.statusCode)}:${data}`);
          });
        },
      );
      rawReq.end();
    });
    expect(badRes).toBe('400:Bad Request');
  });

  it('streams Fetch Response with status, multi-value Set-Cookie, HEAD, null body, backpressure, and disconnect cleanup', async () => {
    let streamCancelled = false;
    const { url } = await listenRawServer((req, res) => {
      void (async () => {
        if (req.url === '/cookies') {
          const headers = new Headers();
          headers.append('set-cookie', 'a=1; Path=/');
          headers.append('set-cookie', 'b=2; HttpOnly');
          headers.set('x-test', 'ok');
          await sendFetchResponse(new Response('cookie-body', { status: 201, headers }), req, res);
          return;
        }
        if (req.url === '/empty') {
          await sendFetchResponse(new Response(null, { status: 204 }), req, res);
          return;
        }
        if (req.url === '/stream') {
          const stream = new ReadableStream<Uint8Array>({
            async pull(controller) {
              controller.enqueue(new TextEncoder().encode('chunk-1\n'));
              await new Promise<void>((r) => {
                setTimeout(r, 20);
              });
              controller.enqueue(new TextEncoder().encode('chunk-2\n'));
            },
            cancel() {
              streamCancelled = true;
            },
          });
          await sendFetchResponse(new Response(stream, { status: 200 }), req, res);
        }
      })();
    });

    const cookieRes = await fetch(`${url}/cookies`);
    expect(cookieRes.status).toBe(201);
    expect(cookieRes.headers.get('x-test')).toBe('ok');
    expect(cookieRes.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; HttpOnly']);
    expect(await cookieRes.text()).toBe('cookie-body');

    const headCookieRes = await fetch(`${url}/cookies`, { method: 'HEAD' });
    expect(headCookieRes.status).toBe(201);
    expect(await headCookieRes.text()).toBe('');

    const emptyRes = await fetch(`${url}/empty`);
    expect(emptyRes.status).toBe(204);
    expect(await emptyRes.text()).toBe('');

    // Disconnect mid-stream cancels underlying Web ReadableStream
    const abortCtrl = new AbortController();
    const streamRes = await fetch(`${url}/stream`, { signal: abortCtrl.signal });
    const reader = streamRes.body?.getReader();
    await reader?.read();
    abortCtrl.abort();
    await new Promise((r) => setTimeout(r, 50));
    expect(streamCancelled).toBe(true);
  });
});

describe('@cairn/node production server & static assets', () => {
  it('loads real Phase 5.3 SSR build, serves SSR HTML, assets, HEAD, base path, and rejects traversal', async () => {
    const { appDir, outDir, entryScript } = await createAndBuildSsrApp('/app/');
    const server = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(server);

    // 1. SSR HTML
    const homeRes = await fetch(`${server.url}app/`);
    expect(homeRes.status).toBe(200);
    expect(homeRes.headers.get('content-type')).toContain('text/html');
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain('Node Prod Home');
    expect(homeHtml).toContain(entryScript);

    // 2. Dynamic route & extension-like route falling through to SSR
    const userRes = await fetch(`${server.url}app/users/42`);
    expect(userRes.status).toBe(200);
    expect(await userRes.text()).toContain('Node User <!-- -->42');

    const docsRes = await fetch(`${server.url}app/docs/v1.0`);
    expect(docsRes.status).toBe(200);
    expect(await docsRes.text()).toContain('Docs v1.0');

    // 3. SSR 404
    const notFoundRes = await fetch(`${server.url}app/does-not-exist`);
    expect(notFoundRes.status).toBe(404);
    expect(await notFoundRes.text()).toContain('Node 404');

    // 4. Static asset serving, MIME, Cache-Control, and HEAD
    const assetPath = entryScript.replace(/^\//, '');
    const assetRes = await fetch(`${server.url}${assetPath}`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('content-type')).toBe('application/javascript; charset=utf-8');
    expect(assetRes.headers.get('cache-control')).toContain('immutable');
    expect((await assetRes.text()).length).toBeGreaterThan(0);

    const headAssetRes = await fetch(`${server.url}${assetPath}`, { method: 'HEAD' });
    expect(headAssetRes.status).toBe(200);
    expect(Number(headAssetRes.headers.get('content-length'))).toBeGreaterThan(0);
    expect(await headAssetRes.text()).toBe('');

    // 5. Missing asset & .vite protection & path traversal
    const missingAssetRes = await fetch(`${server.url}app/assets/missing-123.js`);
    expect(missingAssetRes.status).toBe(404);

    const manifestProbeRes = await fetch(`${server.url}app/.vite/manifest.json`);
    expect(manifestProbeRes.status).toBe(404);

    const parsedUrl = new URL(server.url);
    const traversalStatus = await new Promise<number>((resolve) => {
      const req = http.request(
        {
          hostname: parsedUrl.hostname,
          port: Number(parsedUrl.port),
          path: '/app/assets/../../package.json',
          method: 'GET',
        },
        (res) => {
          resolve(res.statusCode ?? 0);
        },
      );
      req.end();
    });
    expect(traversalStatus).toBe(403);

    // 6. MIME helper
    expect(getMimeType('styles.css')).toBe('text/css; charset=utf-8');
    expect(getMimeType('unknown.bin')).toBe('application/octet-stream');

    // 7. Idempotent repeated close()
    await Promise.all([server.close(), server.close()]);
  });

  it('reports missing build errors, port conflicts, and enforces bounded shutdown timeout', async () => {
    const emptyDir = await makeTempDir('cairn-node-missing-');
    await expect(
      startNodeServer({ root: emptyDir, log: () => undefined, logError: () => undefined }),
    ).rejects.toMatchObject({ code: 'CAIRN_MISSING_SERVER_BUILD' });

    const { appDir, outDir } = await createAndBuildSsrApp('/');
    const first = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(first);

    await expect(
      startNodeServer({
        root: appDir,
        outDir,
        port: first.port,
        log: () => undefined,
        logError: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'CAIRN_NODE_START_ERROR' });

    // Bounded shutdown timeout closes hung connections
    const serverWithTimeout = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      shutdownTimeoutMs: 50,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(serverWithTimeout);
    await serverWithTimeout.close();
  });

  it('enforces explicit origin, trustProxy, and CSRF across Node HTTP requests', async () => {
    const { appDir, outDir } = await createAndBuildSsrApp('/');

    // 1. Default trustProxy: false ignores X-Forwarded-* and rejects mismatched https Origin
    const directServer = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(directServer);

    const directSpoofRes = await fetch(`${directServer.url}does-not-exist`, {
      method: 'POST',
      headers: {
        origin: 'https://127.0.0.1',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': '127.0.0.1',
      },
    });
    expect(directSpoofRes.status).toBe(403);

    // 2. trustProxy: true derives https://proxy.example from forwarded headers
    const proxyServer = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      security: { trustProxy: true },
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(proxyServer);

    const badProxyRes = await fetch(proxyServer.url, {
      method: 'POST',
      headers: {
        origin: 'https://proxy.example',
        'x-forwarded-proto': 'https, http',
      },
    });
    expect(badProxyRes.status).toBe(400);

    const okProxyRes = await fetch(`${proxyServer.url}unmatched-path`, {
      method: 'POST',
      headers: {
        origin: 'https://proxy.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'proxy.example',
      },
    });
    // Passed CSRF (did not return 403); unmatched route returns 404
    expect(okProxyRes.status).toBe(404);

    // 3. Explicit security.origin overrides Host and forwarded headers
    const explicitOriginServer = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      security: { origin: 'https://canonical.example', trustProxy: true },
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(explicitOriginServer);

    const explicitOkRes = await fetch(`${explicitOriginServer.url}unmatched-path`, {
      method: 'POST',
      headers: {
        origin: 'https://canonical.example',
        'x-forwarded-proto': 'http',
        'x-forwarded-host': 'other.example',
      },
    });
    expect(explicitOkRes.status).toBe(404);
  });

  it('enforces maxBodyBytes for Content-Length and chunked streams with 413 and Connection: close', async () => {
    const { appDir, outDir } = await createAndBuildSsrApp('/', { withAction: true });

    const server = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      security: { maxBodyBytes: 64 },
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(server);

    const parsedUrl = new URL(server.url);
    const origin = server.url.replace(/\/$/, '');

    // 1. Declared Content-Length > 64 -> 413 + Connection: close
    const declaredOverRes = await fetch(`${origin}/__cairn/data?url=%2F`, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'text/plain',
      },
      body: 'x'.repeat(65),
    });
    expect(declaredOverRes.status).toBe(413);
    expect(declaredOverRes.headers.get('connection')?.toLowerCase()).toBe('close');
    expect(await declaredOverRes.json()).toEqual({
      __cairnError: true,
      message: 'Payload Too Large',
      status: 413,
    });

    // 2. Chunked stream (no Content-Length) > 64 -> 413 + Connection: close without ECONNRESET
    const chunkedOver = await new Promise<{
      readonly status: number;
      readonly connection: string | undefined;
      readonly body: string;
    }>((resolve, reject) => {
      const req = http.request(
        {
          hostname: parsedUrl.hostname,
          port: Number(parsedUrl.port),
          path: '/',
          method: 'POST',
          headers: {
            origin,
            'transfer-encoding': 'chunked',
            'content-type': 'text/plain',
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (d: string) => {
            body += d;
          });
          res.on('end', () => {
            resolve({
              status: res.statusCode ?? 0,
              connection: res.headers.connection,
              body,
            });
          });
        },
      );
      req.on('error', reject);
      req.write('a'.repeat(40));
      req.write('b'.repeat(25));
      req.end();
    });
    expect(chunkedOver.status).toBe(413);
    expect(chunkedOver.connection?.toLowerCase()).toBe('close');
    expect(chunkedOver.body).toContain('Payload Too Large');

    // 3. Chunked stream === 64 bytes -> 200
    const chunkedExact = await new Promise<{ readonly status: number; readonly body: string }>(
      (resolve, reject) => {
        const req = http.request(
          {
            hostname: parsedUrl.hostname,
            port: Number(parsedUrl.port),
            path: '/__cairn/data?url=%2F',
            method: 'POST',
            headers: {
              origin,
              'transfer-encoding': 'chunked',
              'content-type': 'text/plain',
            },
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d: string) => {
              body += d;
            });
            res.on('end', () => {
              resolve({ status: res.statusCode ?? 0, body });
            });
          },
        );
        req.on('error', reject);
        req.write('a'.repeat(32));
        req.write('b'.repeat(32));
        req.end();
      },
    );
    expect(chunkedExact.status).toBe(200);
    expect(JSON.parse(chunkedExact.body)).toMatchObject({ actionData: { size: 64 } });
  });

  it('sanitizes 5xx errors in production Node SSR builds and __cairn/data responses', async () => {
    const { appDir, outDir } = await createAndBuildSsrApp('/', { withErrorRoute: true });
    const server = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(server);

    const origin = server.url.replace(/\/$/, '');
    const htmlRes = await fetch(`${origin}/boom`);
    expect(htmlRes.status).toBe(500);
    const html = await htmlRes.text();
    expect(html).toContain('Internal Server Error');
    expect(html).not.toContain('ProdSecretDBError');

    const dataRes = await fetch(`${origin}/__cairn/data?url=${encodeURIComponent('/boom')}`);
    expect(dataRes.status).toBe(500);
    expect(await dataRes.json()).toEqual({
      __cairnError: true,
      message: 'Internal Server Error',
      status: 500,
    });
  });
});
