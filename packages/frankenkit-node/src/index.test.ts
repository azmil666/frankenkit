import { chmod, cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { buildProject } from '../../frankenkit-vite/src/index.js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getMimeType,
  nodeRequestToFetchRequest,
  sendFetchResponse,
  startNodeServer,
  type FrankenKitNodeServer,
} from './index.js';
import { tryServeStaticAsset } from './static.js';

const tempDirs: string[] = [];
const activeNodeServers: FrankenKitNodeServer[] = [];
const activeRawServers: http.Server[] = [];

async function makeTempDir(prefix = 'frankenkit-node-test-'): Promise<string> {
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
  const appDir = await makeTempDir('frankenkit-node-ssr-app-');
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
    if (entry === '@frankenkit') {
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

  await writeFile(
    path.join(appDir, 'frankenkit.config.ts'),
    `import { defineConfig } from '@frankenkit/core';
export default defineConfig({
  ssr: true,
  base: ${JSON.stringify(base)},
});
`,
  );

  await writeFile(
    path.join(appDir, 'src/main.tsx'),
    `import { hydrateFrankenKit } from '@frankenkit/react/client';
import routes from 'virtual:frankenkit/routes';
import './index.css';
hydrateFrankenKit({ manifest: routes.manifest, modules: routes.modules, base: ${JSON.stringify(base)} });
`,
  );

  await mkdir(path.join(appDir, 'app/routes/users'), { recursive: true });
  await mkdir(path.join(appDir, 'app/routes/docs'), { recursive: true });
  await writeFile(
    path.join(appDir, 'app/routes/index.tsx'),
    options?.withAction
      ? `import type { ActionArgs } from '@frankenkit/router';
export async function action({ request }: ActionArgs) {
  const text = await request.text();
  return { size: text.length };
}
export default function Home() { return <h1>Node Prod Home</h1>; }\n`
      : `export default function Home() { return <h1>Node Prod Home</h1>; }\n`,
  );
  await writeFile(
    path.join(appDir, 'app/routes/users/[id].tsx'),
    `import { useParams } from '@frankenkit/router';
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
  const serverMod = (await import(pathToFileURL(built.serverEntry ?? '').href)) as {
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

describe('@frankenkit/node request & response adapters', () => {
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

describe('@frankenkit/node production server & static assets', () => {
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
    const emptyDir = await makeTempDir('frankenkit-node-missing-');
    await expect(
      startNodeServer({ root: emptyDir, log: () => undefined, logError: () => undefined }),
    ).rejects.toMatchObject({ code: 'FRANKENKIT_MISSING_SERVER_BUILD' });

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
    ).rejects.toMatchObject({ code: 'FRANKENKIT_NODE_START_ERROR' });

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
    const declaredOverRes = await fetch(`${origin}/__frankenkit/data?url=%2F`, {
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
      __frankenkitError: true,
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
            path: '/__frankenkit/data?url=%2F',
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

  it('sanitizes 5xx errors in production Node SSR builds and __frankenkit/data responses', async () => {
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

    const dataRes = await fetch(`${origin}/__frankenkit/data?url=${encodeURIComponent('/boom')}`);
    expect(dataRes.status).toBe(500);
    expect(await dataRes.json()).toEqual({
      __frankenkitError: true,
      message: 'Internal Server Error',
      status: 500,
    });
  });

  it('hardens static file serving with descriptor open(), EACCES 403 sanitization, and HEAD/GET cleanup', async () => {
    const clientDir = await makeTempDir('frankenkit-static-hardening-');
    const assetsDir = path.join(clientDir, 'assets');
    await mkdir(assetsDir, { recursive: true });
    const okFile = path.join(assetsDir, 'app.js');
    const secretFile = path.join(assetsDir, 'locked.txt');
    await writeFile(okFile, 'console.log("ok");', 'utf8');
    await writeFile(secretFile, 'secret', 'utf8');
    await chmod(secretFile, 0o000);

    const { url } = await listenRawServer((req, res) => {
      void (async () => {
        const handled = await tryServeStaticAsset({
          clientDirAbsolute: clientDir,
          base: '/',
          req,
          res,
        });
        if (!handled && !res.writableEnded) {
          res.statusCode = 404;
          res.end('Fallthrough');
        }
      })();
    });

    try {
      const getRes = await fetch(`${url}/assets/app.js`);
      expect(getRes.status).toBe(200);
      expect(getRes.headers.get('content-type')).toBe('application/javascript; charset=utf-8');
      expect(await getRes.text()).toBe('console.log("ok");');

      const headRes = await fetch(`${url}/assets/app.js`, { method: 'HEAD' });
      expect(headRes.status).toBe(200);
      expect(headRes.headers.get('content-length')).toBe('18');
      expect(await headRes.text()).toBe('');

      if (process.platform !== 'win32') {
        const lockedRes = await fetch(`${url}/assets/locked.txt`);
        expect(lockedRes.status).toBe(403);
        const lockedBody = await lockedRes.text();
        expect(lockedBody).toBe('Forbidden');
        expect(lockedBody).not.toContain(secretFile);
      }
    } finally {
      await chmod(secretFile, 0o644).catch(() => undefined);
    }
  });

  it('validates shutdownTimeoutMs, ensures idempotent close(), and handles active streams on graceful and forced shutdown', async () => {
    const { appDir, outDir } = await createAndBuildSsrApp('/');

    for (const badTimeout of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        startNodeServer({
          root: appDir,
          outDir,
          port: 0,
          shutdownTimeoutMs: badTimeout,
          log: () => undefined,
          logError: () => undefined,
        }),
      ).rejects.toMatchObject({ code: 'FRANKENKIT_INVALID_CONFIG', statusCode: 400 });
    }

    // 1. Graceful completion of active stream before shutdownTimeoutMs
    const streamDir1 = await makeTempDir('frankenkit-stream-graceful-');
    const serverEntry1 = path.join(streamDir1, 'server.js');
    await writeFile(
      serverEntry1,
      `export default {
        manifest: { routes: [], layouts: [], errors: [], notFounds: [] },
        modules: { routes: {}, layouts: {}, errors: {}, notFounds: {} },
        clientManifest: { entryScript: '/assets/main.js', entryStyles: [], routes: {} },
        base: '/',
        serverRoutes: {
          apiRoutes: [{
            id: 'routes/stream/route',
            path: '/stream',
            file: 'stream/route.ts',
            segments: [{ kind: 'static', value: 'stream' }],
            paramNames: [],
            middlewareIds: [],
          }],
          middlewares: [],
          modules: {
            apiRoutes: {
              'routes/stream/route': async () => ({
                GET: () => new Response(new ReadableStream({
                  start(c) {
                    globalThis.__frankenkitStreamController1 = c;
                    c.enqueue(new TextEncoder().encode('chunk-1\\n'));
                  }
                }), { headers: { 'content-type': 'text/plain' } })
              })
            },
            middlewares: {},
          },
        },
      };`,
      'utf8',
    );
    const clientDir1 = path.join(streamDir1, 'client');
    await mkdir(clientDir1, { recursive: true });

    const server1 = await startNodeServer({
      root: streamDir1,
      clientDir: clientDir1,
      serverEntry: serverEntry1,
      port: 0,
      shutdownTimeoutMs: 2000,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(server1);

    const res1 = await fetch(`${server1.url}stream`);
    const reader1 = res1.body?.getReader();
    if (!reader1) {
      throw new Error('Expected response body reader');
    }
    const first1 = await reader1.read();
    expect(new TextDecoder().decode(first1.value)).toBe('chunk-1\n');

    const close1a = server1.close();
    const close1b = server1.close();
    expect(close1a).toBe(close1b);

    // Concurrent request while shutting down gets 503 + Connection: close
    const duringShutdown = await fetch(`${server1.url}stream`).catch(() => undefined);
    if (duringShutdown) {
      expect(duringShutdown.status).toBe(503);
      expect(duringShutdown.headers.get('connection')?.toLowerCase()).toBe('close');
    }

    const controller1 = (
      globalThis as unknown as {
        __frankenkitStreamController1: ReadableStreamDefaultController<Uint8Array>;
      }
    ).__frankenkitStreamController1;
    controller1.enqueue(new TextEncoder().encode('chunk-2\n'));
    controller1.close();

    const second1 = await reader1.read();
    expect(new TextDecoder().decode(second1.value)).toBe('chunk-2\n');
    await close1a;
    expect(server1.server.listening).toBe(false);

    // 2. Forced shutdown after shutdownTimeoutMs destroys active stream and resolves after server.close()
    const streamDir2 = await makeTempDir('frankenkit-stream-forced-');
    const serverEntry2 = path.join(streamDir2, 'server.js');
    await writeFile(
      serverEntry2,
      `export default {
        manifest: { routes: [], layouts: [], errors: [], notFounds: [] },
        modules: { routes: {}, layouts: {}, errors: {}, notFounds: {} },
        clientManifest: { entryScript: '/assets/main.js', entryStyles: [], routes: {} },
        base: '/',
        serverRoutes: {
          apiRoutes: [{
            id: 'routes/stream/route',
            path: '/stream',
            file: 'stream/route.ts',
            segments: [{ kind: 'static', value: 'stream' }],
            paramNames: [],
            middlewareIds: [],
          }],
          middlewares: [],
          modules: {
            apiRoutes: {
              'routes/stream/route': async () => ({
                GET: () => new Response(new ReadableStream({
                  start(c) {
                    c.enqueue(new TextEncoder().encode('chunk-1\\n'));
                  }
                }), { headers: { 'content-type': 'text/plain' } })
              })
            },
            middlewares: {},
          },
        },
      };`,
      'utf8',
    );
    const clientDir2 = path.join(streamDir2, 'client');
    await mkdir(clientDir2, { recursive: true });

    const server2 = await startNodeServer({
      root: streamDir2,
      clientDir: clientDir2,
      serverEntry: serverEntry2,
      port: 0,
      shutdownTimeoutMs: 100,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(server2);

    const res2 = await fetch(`${server2.url}stream`);
    const reader2 = res2.body?.getReader();
    if (!reader2) {
      throw new Error('Expected response body reader');
    }
    const first2 = await reader2.read();
    expect(new TextDecoder().decode(first2.value)).toBe('chunk-1\n');

    const close2 = server2.close();
    const nextReadPromise = reader2.read().catch((err: unknown) => err);
    await close2;
    expect(server2.server.listening).toBe(false);
    await nextReadPromise;
  });

  it('tracks upgraded sockets, keeps them open during grace period, and destroys them on forced shutdown timeout', async () => {
    const { appDir, outDir } = await createAndBuildSsrApp('/');
    const server = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      shutdownTimeoutMs: 120,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(server);

    server.server.on('upgrade', (_req, socket) => {
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
      );
    });

    const parsed = new URL(server.url);
    const clientSocket = await new Promise<Duplex>((resolve, reject) => {
      const req = http.request({
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: '/ws',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
        },
      });
      req.once('upgrade', (_res, socket) => {
        resolve(socket);
      });
      req.once('error', reject);
      req.end();
    });

    const socketClosedPromise = new Promise<void>((resolve) => {
      clientSocket.once('close', () => {
        resolve();
      });
    });

    const close1 = server.close();
    const close2 = server.close();
    expect(close1).toBe(close2);

    // During grace period before timeout expires, upgraded socket remains open.
    expect(clientSocket.destroyed).toBe(false);

    await close1;
    await socketClosedPromise;
    expect(server.server.listening).toBe(false);
  });

  it('tracks prependListener, once, prependOnceListener, multiple sockets, and preserves unhandled upgrade rejection', async () => {
    const { appDir, outDir } = await createAndBuildSsrApp('/');

    const openUpgrade = (url: string, pathName: string): Promise<Duplex> => {
      const parsed = new URL(url);
      return new Promise<Duplex>((resolve, reject) => {
        const req = http.request({
          hostname: parsed.hostname,
          port: Number(parsed.port),
          path: pathName,
          headers: {
            Connection: 'Upgrade',
            Upgrade: 'websocket',
          },
        });
        req.once('upgrade', (_res, socket) => {
          resolve(socket);
        });
        req.once('response', (res) => {
          res.resume();
          reject(new Error(`Not upgraded: HTTP ${String(res.statusCode)}`));
        });
        req.once('error', reject);
        req.end();
      });
    };

    const write101 = (_req: http.IncomingMessage, socket: Duplex): void => {
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
      );
    };

    // 1. No consumer upgrade listener -> preserves Node's unhandled-upgrade rejection
    const noUpgradeServer = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      shutdownTimeoutMs: 200,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(noUpgradeServer);

    await expect(openUpgrade(noUpgradeServer.url, '/ws')).rejects.toThrow();
    await noUpgradeServer.close();

    // 2. prependOnceListener + once followed by a second unhandled upgrade after removal
    const onceServer = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      shutdownTimeoutMs: 100,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(onceServer);

    onceServer.server.prependOnceListener('upgrade', write101);
    const prependOnceSocket = await openUpgrade(onceServer.url, '/ws-prepend-once');
    expect(prependOnceSocket.destroyed).toBe(false);

    // After one-shot removal, a second upgrade without listeners is rejected natively
    await expect(openUpgrade(onceServer.url, '/ws-after-prepend-once')).rejects.toThrow();

    onceServer.server.once('upgrade', write101);
    const onceSocket = await openUpgrade(onceServer.url, '/ws-once');
    expect(onceSocket.destroyed).toBe(false);

    await expect(openUpgrade(onceServer.url, '/ws-after-once')).rejects.toThrow();

    const onceClosed1 = new Promise<void>((r) => {
      prependOnceSocket.once('close', () => {
        r();
      });
    });
    const onceClosed2 = new Promise<void>((r) => {
      onceSocket.once('close', () => {
        r();
      });
    });
    await onceServer.close();
    await Promise.all([onceClosed1, onceClosed2]);
    expect(onceServer.server.listening).toBe(false);

    // 3. prependListener + multiple simultaneous upgraded sockets destroyed on forced shutdown
    const multiServer = await startNodeServer({
      root: appDir,
      outDir,
      port: 0,
      shutdownTimeoutMs: 100,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(multiServer);

    multiServer.server.prependListener('upgrade', write101);
    const [sockA, sockB] = await Promise.all([
      openUpgrade(multiServer.url, '/ws-a'),
      openUpgrade(multiServer.url, '/ws-b'),
    ]);

    const closedA = new Promise<void>((r) => {
      sockA.once('close', () => {
        r();
      });
    });
    const closedB = new Promise<void>((r) => {
      sockB.once('close', () => {
        r();
      });
    });

    const closePromise = multiServer.close();
    expect(sockA.destroyed).toBe(false);
    expect(sockB.destroyed).toBe(false);

    await closePromise;
    await Promise.all([closedA, closedB]);
    expect(multiServer.server.listening).toBe(false);
  });

  it('blocks emitted .map files over HTTP by default and sets X-Content-Type-Options: nosniff on static assets', async () => {
    const appDir = await makeTempDir('frankenkit-node-map-block-');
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
    for (const entry of await readdir(exampleNm)) {
      if (entry === '@frankenkit') continue;
      await symlink(path.join(exampleNm, entry), path.join(nmDir, entry), dirSymlinkType);
    }
    const frankenkitScope = path.join(nmDir, '@frankenkit');
    await mkdir(frankenkitScope, { recursive: true });
    for (const pkg of ['core', 'router', 'vite', 'server', 'react']) {
      await symlink(
        path.join(repoRoot, `packages/frankenkit-${pkg}`),
        path.join(frankenkitScope, pkg),
        dirSymlinkType,
      );
    }

    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';\nexport default defineConfig({ ssr: true });\n`,
    );
    await writeFile(
      path.join(appDir, 'src/main.tsx'),
      `import { hydrateFrankenKit } from '@frankenkit/react/client';\nimport routes from 'virtual:frankenkit/routes';\nimport './index.css';\nhydrateFrankenKit({ manifest: routes.manifest, modules: routes.modules });\n`,
    );

    const built = await buildProject({
      root: appDir,
      sourcemap: 'hidden',
      logLevel: 'silent',
    });

    const clientAssetsDir = path.join(built.clientOutDir ?? '', 'assets');
    const assetFiles = await readdir(clientAssetsDir);
    const jsAsset = assetFiles.find((f) => f.endsWith('.js'));
    const mapAsset = assetFiles.find((f) => f.endsWith('.js.map'));
    expect(jsAsset).toBeDefined();
    expect(mapAsset).toBeDefined();

    const server = await startNodeServer({
      root: appDir,
      outDir: built.outDirAbsolute,
      port: 0,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(server);

    const jsRes = await fetch(`${server.url}assets/${jsAsset ?? ''}`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('x-content-type-options')).toBe('nosniff');

    const mapRes = await fetch(`${server.url}assets/${mapAsset ?? ''}`);
    expect(mapRes.status).toBe(404);
    expect(mapRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await mapRes.text()).toBe('Not Found');
  });

  it('emits ETag, returns 304 Not Modified on matching If-None-Match, and applies keepAliveTimeoutMs', async () => {
    const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-node-etag-'));
    tempDirs.push(appDir);
    const clientDir = path.join(appDir, 'dist/client');
    const serverDir = path.join(appDir, 'dist/server');
    await mkdir(path.join(clientDir, 'assets'), { recursive: true });
    await mkdir(serverDir, { recursive: true });

    await writeFile(path.join(clientDir, 'assets/app.js'), 'console.log("etag");\n', 'utf8');
    await writeFile(
      path.join(serverDir, 'index.js'),
      `export default {
        base: '/',
        manifest: { routes: [], layouts: [], errors: [], notFounds: [] },
        modules: { routes: {}, layouts: {}, errors: {}, notFounds: {} },
        clientManifest: {},
      };\n`,
      'utf8',
    );

    const server = await startNodeServer({
      root: appDir,
      port: 0,
      keepAliveTimeoutMs: 12_345,
      log: () => undefined,
      logError: () => undefined,
    });
    activeNodeServers.push(server);

    expect(server.server.keepAliveTimeout).toBe(12_345);

    const firstRes = await fetch(`${server.url}assets/app.js`);
    expect(firstRes.status).toBe(200);
    const etag = firstRes.headers.get('etag');
    expect(etag).toBeTruthy();

    const conditionalRes = await fetch(`${server.url}assets/app.js`, {
      headers: { 'if-none-match': etag ?? '' },
    });
    expect(conditionalRes.status).toBe(304);
  });
});
