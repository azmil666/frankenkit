/* global fetch, RequestInit */
import { Buffer } from 'node:buffer';
import { execFile, spawn } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { promisify } from 'node:util';
import { getFreePort, packAndInspect, PACKAGES, verifyManifests } from './verify-packaging.mjs';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '..');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const PUBLISH_ORDER = [
  'frankenkit-core',
  'create-frankenkit',
  'frankenkit-router',
  'frankenkit-server',
  'frankenkit-react',
  'frankenkit-node',
  'frankenkit-vite',
  'frankenkit-cli',
];

/**
 * @param {unknown} condition
 * @param {string} message
 * @returns {asserts condition}
 */
function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

/**
 * @param {string} cmd
 * @param {readonly string[]} args
 * @param {string} cwd
 * @param {Record<string, string>=} extraEnv
 * @returns {Promise<{ stdout: string; stderr: string }>}
 */
async function runCmd(cmd, args, cwd, extraEnv) {
  try {
    return await execFileAsync(cmd, args, {
      cwd,
      shell: isWin && cmd.endsWith('.cmd'),
      maxBuffer: 32 * 1024 * 1024,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    });
  } catch (error) {
    const err = /** @type {{ stdout?: string; stderr?: string; message?: string }} */ (error);
    throw new Error(
      `Command "${cmd} ${args.join(' ')}" in "${cwd}" failed:\n${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`,
      { cause: error },
    );
  }
}

/**
 * Starts an isolated, temporary localhost npm-compatible registry for pre-release verification.
 * Stores locally published FrankenKit packages and proxies external public dependencies read-only.
 *
 * @param {string} storageDir
 * @returns {Promise<{
 *   url: string;
 *   publishedLog: string[];
 *   servedFrankenKitLog: string[];
 *   close: () => Promise<void>;
 * }>}
 */
async function startLocalNpmRegistry(storageDir) {
  const port = await getFreePort();
  const registryUrl = `http://127.0.0.1:${String(port)}`;
  /** @type {Map<string, Record<string, unknown>>} */
  const packuments = new Map();
  /** @type {Map<string, Buffer>} */
  const tarballs = new Map();
  /** @type {string[]} */
  const publishedLog = [];
  /** @type {string[]} */
  const servedFrankenKitLog = [];

  const server = http.createServer((req, res) => {
    void (async () => {
      const reqUrl = new URL(req.url ?? '/', registryUrl);
      const pathname = reqUrl.pathname;

      if (req.method === 'PUT') {
        /** @type {Buffer[]} */
        const chunks = [];
        for await (const chunk of req) {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          const rawChunk = /** @type {string | Uint8Array} */ (chunk);
          chunks.push(typeof rawChunk === 'string' ? Buffer.from(rawChunk) : Buffer.from(rawChunk));
        }
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const payload = /** @type {{
          name?: string;
          versions?: Record<string, Record<string, unknown>>;
          'dist-tags'?: Record<string, string>;
          _attachments?: Record<string, { data?: string }>;
        }} */ (JSON.parse(Buffer.concat(chunks).toString('utf8')));

        const pkgName = payload.name ?? decodeURIComponent(pathname.slice(1));
        assert(
          pkgName.startsWith('@frankenkit/') || pkgName === 'create-frankenkit',
          `Refusing unexpected local publish for non-FrankenKit package "${pkgName}"`,
        );

        const versions = payload.versions ?? {};
        const attachments = payload._attachments ?? {};
        const [attachmentName, attachmentBody] = Object.entries(attachments)[0] ?? [];
        assert(
          attachmentName && attachmentBody?.data,
          `Missing tarball attachment in PUT for ${pkgName}`,
        );

        const tgzBuf = Buffer.from(attachmentBody.data, 'base64');
        const safeName = attachmentName.replace(/[^a-zA-Z0-9._-]/g, '_');
        await writeFile(path.join(storageDir, safeName), tgzBuf);

        const shasum = createHash('sha1').update(tgzBuf).digest('hex');
        const integrity = `sha512-${createHash('sha512').update(tgzBuf).digest('base64')}`;
        const encodedPkg = pkgName.startsWith('@')
          ? `@${encodeURIComponent(pkgName.slice(1))}`
          : pkgName;
        const tarballPath = `/${encodedPkg}/-/${attachmentName}`;
        tarballs.set(tarballPath, tgzBuf);

        for (const [ver, verManifest] of Object.entries(versions)) {
          verManifest['dist'] = {
            shasum,
            integrity,
            tarball: `${registryUrl}${tarballPath}`,
          };
          publishedLog.push(`${pkgName}@${ver} (${integrity})`);
        }

        packuments.set(pkgName, {
          name: pkgName,
          'dist-tags': payload['dist-tags'] ?? {},
          versions,
        });

        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, id: pkgName }));
        return;
      }

      if (req.method === 'GET' && tarballs.has(pathname)) {
        const buf = tarballs.get(pathname);
        assert(buf, `Missing tarball buffer for ${pathname}`);
        servedFrankenKitLog.push(`tarball:${pathname}`);
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': String(buf.byteLength),
        });
        res.end(buf);
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/__upstream/')) {
        const targetUrl = decodeURIComponent(pathname.slice('/__upstream/'.length));
        assert(
          targetUrl.startsWith('https://registry.npmjs.org/'),
          `Blocked unexpected upstream tarball URL: ${targetUrl}`,
        );
        const upstreamRes = await fetch(targetUrl);
        if (!upstreamRes.ok) {
          res.writeHead(upstreamRes.status);
          res.end();
          return;
        }
        const ab = await upstreamRes.arrayBuffer();
        const buf = Buffer.from(ab);
        res.writeHead(200, {
          'content-type': upstreamRes.headers.get('content-type') ?? 'application/octet-stream',
          'content-length': String(buf.byteLength),
        });
        res.end(buf);
        return;
      }

      if (req.method === 'GET') {
        const decodedPkg = decodeURIComponent(pathname.slice(1));
        if (packuments.has(decodedPkg)) {
          servedFrankenKitLog.push(`packument:${decodedPkg}`);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(packuments.get(decodedPkg)));
          return;
        }
        if (decodedPkg.startsWith('@frankenkit/') || decodedPkg === 'create-frankenkit') {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not found' }));
          return;
        }

        // Proxy external public packages (e.g. react, vite, typescript) read-only from npmjs.org
        const upstreamUrl = `https://registry.npmjs.org${pathname}${reqUrl.search}`;
        /** @type {RequestInit} */
        const fetchOpts = {
          headers: {
            accept: req.headers.accept ?? 'application/json',
          },
        };
        const upstreamRes = await fetch(upstreamUrl, fetchOpts);
        if (!upstreamRes.ok) {
          res.writeHead(upstreamRes.status, {
            'content-type': upstreamRes.headers.get('content-type') ?? 'application/json',
          });
          res.end(await upstreamRes.text());
          return;
        }
        const bodyText = await upstreamRes.text();
        // Rewrite upstream tarball URLs so npm fetches all tarballs through localhost
        const rewritten = bodyText.replaceAll(
          'https://registry.npmjs.org/',
          `${registryUrl}/__upstream/https://registry.npmjs.org/`,
        );
        res.writeHead(200, {
          'content-type': upstreamRes.headers.get('content-type') ?? 'application/json',
        });
        res.end(rewritten);
        return;
      }

      res.writeHead(405, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
    })().catch((/** @type {unknown} */ err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
      }
      res.end(JSON.stringify({ error: msg }));
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve(undefined);
    });
  });

  return {
    url: registryUrl,
    publishedLog,
    servedFrankenKitLog,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => {
          if (err) reject(err);
          else resolve(undefined);
        });
      }),
  };
}

/**
 * @param {string} appDir
 * @param {string} expectedVersion
 * @param {readonly string[]} expectedFrankenKitPackages
 * @param {boolean} hasCli
 */
async function assertNpmInstalledPackages(
  appDir,
  expectedVersion,
  expectedFrankenKitPackages,
  hasCli,
) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const pkgJson = /** @type {{ pnpm?: { overrides?: unknown } }} */ (
    JSON.parse(await readFile(path.join(appDir, 'package.json'), 'utf8'))
  );
  assert(!pkgJson.pnpm?.overrides, `${appDir}: unexpected pnpm.overrides in npm consumer`);

  const scopeDir = path.join(appDir, 'node_modules/@frankenkit');
  const installedDirs = (await readdir(scopeDir)).sort((a, b) => a.localeCompare(b, 'en'));
  for (const expectedName of expectedFrankenKitPackages) {
    assert(
      installedDirs.includes(expectedName),
      `Expected @frankenkit/${expectedName} in ${scopeDir}, found [${installedDirs.join(', ')}]`,
    );
  }

  for (const dirName of installedDirs) {
    const pkgDir = path.join(scopeDir, dirName);
    const stat = await lstat(pkgDir);
    assert(
      stat.isDirectory() && !stat.isSymbolicLink(),
      `Expected physical npm directory (not symlink) for @frankenkit/${dirName}`,
    );
    const realPkgJson = await realpath(path.join(pkgDir, 'package.json'));
    assert(
      !realPkgJson.startsWith(repoRoot),
      `@frankenkit/${dirName} resolved inside monorepo: ${realPkgJson}`,
    );
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const installedManifest = /** @type {{ name?: string; version?: string }} */ (
      JSON.parse(await readFile(realPkgJson, 'utf8'))
    );
    assert(
      installedManifest.name === `@frankenkit/${dirName}`,
      `Unexpected name in ${realPkgJson}`,
    );
    assert(
      installedManifest.version === expectedVersion,
      `Expected @frankenkit/${dirName}@${expectedVersion}, got ${String(installedManifest.version)}`,
    );
  }

  if (hasCli) {
    const cliBin = path.join(appDir, 'node_modules/.bin/frankenkit');
    const cliStat = await lstat(cliBin);
    assert(cliStat.isSymbolicLink() || cliStat.isFile(), 'Expected npm-installed .bin/frankenkit');
  }
}

/**
 * @param {import('node:child_process').ChildProcess} child
 * @returns {Promise<string>}
 */
async function waitForListening(child) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timed out waiting for SSR server. stdout=${stdout} stderr=${stderr}`));
    }, 10_000);

    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk);
      const match = stdout.match(/->\s*(http:\/\/[^\s]+)/);
      if (match?.[1]) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`SSR server exited early (${String(code)}): ${stderr}`));
    });
  });
}

async function main() {
  const version = await verifyManifests();
  const tmpRoot = await mkdtemp(path.join(tmpdir(), 'frankenkit-npm-consumer-'));
  const tarballsDir = path.join(tmpRoot, 'tarballs');
  const registryStorageDir = path.join(tmpRoot, 'registry-storage');
  const publishCacheDir = path.join(tmpRoot, 'npm-publish-cache');
  const consumerCacheDir = path.join(tmpRoot, 'npm-consumer-cache');
  const npmrcPath = path.join(tmpRoot, 'npmrc');
  await mkdir(tarballsDir, { recursive: true });
  await mkdir(registryStorageDir, { recursive: true });
  await mkdir(publishCacheDir, { recursive: true });
  await mkdir(consumerCacheDir, { recursive: true });

  const registry = await startLocalNpmRegistry(registryStorageDir);

  try {
    await writeFile(
      npmrcPath,
      `registry=${registry.url}/\n//127.0.0.1:${new URL(registry.url).port}/:_authToken=frankenkit-local-verify-token\n`,
      'utf8',
    );

    const publishEnv = {
      npm_config_userconfig: npmrcPath,
      npm_config_cache: publishCacheDir,
      npm_config_registry: registry.url,
    };

    const npmEnv = {
      npm_config_userconfig: npmrcPath,
      npm_config_cache: consumerCacheDir,
      npm_config_registry: registry.url,
    };

    const tarballByPkg = await packAndInspect(tarballsDir, version);
    for (const dir of PUBLISH_ORDER) {
      const pkg = PACKAGES.find((p) => p.dir === dir);
      assert(pkg, `Unknown package dir ${dir}`);
      const tgzPath = tarballByPkg.get(pkg.name);
      assert(tgzPath, `Missing tarball for ${pkg.name}`);
      await runCmd(
        npmCmd,
        ['publish', tgzPath, '--access', 'public', '--registry', registry.url],
        tmpRoot,
        publishEnv,
      );
    }
    console.log(
      `✓ Published all 8 packages at v${version} to isolated local registry ${registry.url}`,
    );

    // 1. SPA consumer via real `npm create frankenkit@0.1.0`
    const spaName = 'my-npm-spa';
    const spaDir = path.join(tmpRoot, spaName);
    await runCmd(
      npmCmd,
      ['create', `frankenkit@${version}`, '--yes', '--', spaName],
      tmpRoot,
      npmEnv,
    );
    await runCmd(npmCmd, ['install', '--no-audit', '--no-fund'], spaDir, npmEnv);
    await assertNpmInstalledPackages(spaDir, version, ['core', 'router', 'cli', 'vite'], true);
    await runCmd(npmCmd, ['run', 'typegen'], spaDir, npmEnv);
    await runCmd(npmCmd, ['run', 'typecheck'], spaDir, npmEnv);
    await runCmd(npmCmd, ['run', 'build'], spaDir, npmEnv);

    await readFile(path.join(spaDir, 'dist/index.html'), 'utf8');
    const spaAssets = await readdir(path.join(spaDir, 'dist/assets'));
    assert(
      spaAssets.some((f) => f.endsWith('.js')),
      'SPA dist/assets missing JS',
    );
    assert(
      spaAssets.some((f) => f.endsWith('.css')),
      'SPA dist/assets missing CSS',
    );
    await readFile(path.join(spaDir, 'src/main.tsx'), 'utf8');
    await readFile(path.join(spaDir, '.frankenkit/types/routes.d.ts'), 'utf8');
    console.log(
      '✓ npm-native SPA consumer verified (npm create, npm install, typegen, typecheck, build)',
    );

    // 2. SSR consumer via real `npm create frankenkit@0.1.0 -- <dir> --ssr`
    const ssrName = 'my-npm-ssr';
    const ssrDir = path.join(tmpRoot, ssrName);
    await runCmd(
      npmCmd,
      ['create', `frankenkit@${version}`, '--yes', '--', ssrName, '--ssr'],
      tmpRoot,
      npmEnv,
    );
    await runCmd(npmCmd, ['install', '--no-audit', '--no-fund'], ssrDir, npmEnv);
    await assertNpmInstalledPackages(
      ssrDir,
      version,
      ['core', 'router', 'server', 'react', 'node', 'vite', 'cli'],
      true,
    );
    await runCmd(npmCmd, ['run', 'typegen'], ssrDir, npmEnv);
    await runCmd(npmCmd, ['run', 'typecheck'], ssrDir, npmEnv);
    await runCmd(npmCmd, ['run', 'build'], ssrDir, npmEnv);

    const port = await getFreePort();
    const cliEntry = path.join(ssrDir, 'node_modules/@frankenkit/cli/bin/frankenkit.js');
    const child = spawn(process.execPath, [cliEntry, 'start'], {
      cwd: ssrDir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    try {
      const baseUrl = await waitForListening(child);
      const cleanBaseUrl = baseUrl.replace(/\/$/, '');

      const homeRes = await fetch(baseUrl);
      assert(homeRes.status === 200, `Expected GET / 200, got ${String(homeRes.status)}`);
      const homeHtml = await homeRes.text();
      assert(homeHtml.includes('__FRANKENKIT_DATA__'), 'SSR HTML missing __FRANKENKIT_DATA__');

      const jsMatch = homeHtml.match(/src="(\/assets\/[^"]+\.js)"/);
      assert(jsMatch?.[1], 'SSR HTML missing JS script tag');
      const jsRes = await fetch(`${cleanBaseUrl}${jsMatch[1]}`);
      assert(jsRes.status === 200, `Expected JS asset 200, got ${String(jsRes.status)}`);

      const cssMatch = homeHtml.match(/href="(\/assets\/[^"]+\.css)"/);
      assert(cssMatch?.[1], 'SSR HTML missing CSS link tag');
      const cssRes = await fetch(`${cleanBaseUrl}${cssMatch[1]}`);
      assert(cssRes.status === 200, `Expected CSS asset 200, got ${String(cssRes.status)}`);

      const aboutRes = await fetch(`${cleanBaseUrl}/about`);
      assert(aboutRes.status === 200, `Expected GET /about 200, got ${String(aboutRes.status)}`);

      const notFoundRes = await fetch(`${cleanBaseUrl}/non-existent-route`);
      assert(
        notFoundRes.status === 404,
        `Expected GET /non-existent-route 404, got ${String(notFoundRes.status)}`,
      );
    } finally {
      const exitCode = await /** @type {Promise<number | null>} */ (
        new Promise((resolve) => {
          if (child.exitCode !== null) {
            resolve(child.exitCode);
            return;
          }
          child.once('exit', (code) => {
            resolve(code);
          });
          child.kill(isWin ? undefined : 'SIGTERM');
          setTimeout(() => {
            if (child.exitCode === null) {
              child.kill('SIGKILL');
            }
          }, 3000);
        })
      );
      if (!isWin) {
        assert(exitCode === 0, `Expected clean SSR server shutdown (0), got ${String(exitCode)}`);
      }
    }

    assert(
      registry.servedFrankenKitLog.includes('packument:create-frankenkit') &&
        registry.servedFrankenKitLog.includes(
          `tarball:/create-frankenkit/-/create-frankenkit-${version}.tgz`,
        ),
      'Expected create-frankenkit to be resolved and downloaded from the local registry',
    );
    console.log(
      '✓ npm-native SSR consumer verified (npm create, npm install, typegen, typecheck, build, runtime HTTP & shutdown)',
    );
  } finally {
    await registry.close();
    await rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

await main();
