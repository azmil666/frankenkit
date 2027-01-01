/* global fetch */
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
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

/**
 * @typedef {object} PackageManifest
 * @property {string=} name
 * @property {string=} version
 * @property {string=} type
 * @property {string=} license
 * @property {string=} homepage
 * @property {{ url?: string }=} bugs
 * @property {{ type?: string; url?: string; directory?: string }=} repository
 * @property {{ access?: string }=} publishConfig
 * @property {unknown=} exports
 * @property {string | Record<string, string>=} bin
 * @property {{ node?: string }=} engines
 * @property {Record<string, string>=} dependencies
 * @property {Record<string, string>=} peerDependencies
 * @property {Record<string, string>=} optionalDependencies
 * @property {{ overrides?: Record<string, string> }=} pnpm
 */

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '..');
const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';

export const PACKAGES = [
  { dir: 'frankenkit-core', name: '@frankenkit/core' },
  { dir: 'frankenkit-router', name: '@frankenkit/router' },
  { dir: 'frankenkit-server', name: '@frankenkit/server' },
  { dir: 'frankenkit-react', name: '@frankenkit/react' },
  { dir: 'frankenkit-node', name: '@frankenkit/node' },
  { dir: 'frankenkit-vite', name: '@frankenkit/vite' },
  { dir: 'frankenkit-cli', name: '@frankenkit/cli' },
  { dir: 'create-frankenkit', name: 'create-frankenkit' },
];

const EXPECTED_REPO_URL = 'git+https://github.com/azmil666/frankenkit.git';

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
 * @param {unknown} value
 * @param {string[]} out
 */
function collectExportTargets(value, out) {
  if (typeof value === 'string') {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectExportTargets(item, out);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const nested of Object.values(/** @type {Record<string, unknown>} */ (value))) {
      collectExportTargets(nested, out);
    }
  }
}

/**
 * @param {string} pkgName
 * @param {string} target
 * @returns {string}
 */
function toTarballEntryPath(pkgName, target) {
  assert(
    !target.startsWith('/') && !path.isAbsolute(target),
    `${pkgName}: invalid absolute target path "${target}"`,
  );
  const normalized = path.posix.normalize(target.replace(/^\.\//, ''));
  assert(
    normalized !== '..' && !normalized.startsWith('../') && !normalized.includes('/../'),
    `${pkgName}: target path escapes package directory: "${target}"`,
  );
  return `package/${normalized}`;
}

/**
 * Checks whether an npm CLI version string satisfies `>= 11.5.1` for tokenless OIDC publishing.
 *
 * @param {string} version
 * @returns {boolean}
 */
export function isNpmVersionSupported(version) {
  const clean = version.trim().replace(/^v/, '').split('-')[0] ?? '';
  const parts = clean.split('.');
  if (parts.length < 3) {
    return false;
  }
  const maj = Number(parts[0]);
  const min = Number(parts[1]);
  const patch = Number(parts[2]);
  if (!Number.isInteger(maj) || !Number.isInteger(min) || !Number.isInteger(patch)) {
    return false;
  }
  if (maj > 11) {
    return true;
  }
  if (maj < 11) {
    return false;
  }
  if (min > 5) {
    return true;
  }
  return min === 5 && patch >= 1;
}

/**
 * Computes the Subresource Integrity SHA-512 string (`sha512-<base64>`) for a tarball buffer.
 *
 * @param {Uint8Array} buffer
 * @returns {string}
 */
export function computeSha512Integrity(buffer) {
  return `sha512-${createHash('sha512').update(buffer).digest('base64')}`;
}

/**
 * Classifies an `npm view <name>@<version> dist.integrity --json` response.
 * Returns `'skip'` only when the registry version exists with matching SHA-512 integrity,
 * `'publish'` only on genuine `E404`, and throws on integrity mismatch or any other error.
 *
 * @param {{
 *   name: string;
 *   version: string;
 *   localIntegrity: string;
 *   viewExitCode: number;
 *   viewStdout: string;
 *   viewStderr: string;
 * }} input
 * @returns {'publish' | 'skip'}
 */
export function classifyRegistryVersion(input) {
  const { name, version, localIntegrity, viewExitCode, viewStdout, viewStderr } = input;
  if (viewExitCode === 0) {
    let parsedIntegrity = '';
    const trimmed = viewStdout.trim();
    if (trimmed.length > 0) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const parsed = JSON.parse(trimmed);
        if (typeof parsed === 'string') {
          parsedIntegrity = parsed.trim();
        }
      } catch {
        throw new Error(`Malformed registry integrity response for ${name}@${version}: ${trimmed}`);
      }
    }
    if (!parsedIntegrity.startsWith('sha512-')) {
      throw new Error(
        `Missing or invalid registry dist.integrity for ${name}@${version}: "${parsedIntegrity}"`,
      );
    }
    if (parsedIntegrity === localIntegrity) {
      return 'skip';
    }
    throw new Error(
      `Registry integrity mismatch for ${name}@${version}: local=${localIntegrity}, registry=${parsedIntegrity}`,
    );
  }

  const combined = `${viewStdout}\n${viewStderr}`;
  let isGenuine404 = false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const parsedErr = /** @type {{ error?: { code?: unknown } } | null} */ (
      JSON.parse(viewStdout.trim() || '{}')
    );
    if (parsedErr !== null && typeof parsedErr === 'object' && parsedErr.error?.code === 'E404') {
      isGenuine404 = true;
    }
  } catch {
    // Fall back to text E404 check when npm emits non-JSON error output.
  }
  if (!isGenuine404 && /\bE404\b/.test(combined)) {
    isGenuine404 = true;
  }

  if (isGenuine404) {
    return 'publish';
  }

  throw new Error(
    `Registry query failed for ${name}@${version} (exit ${String(viewExitCode)}): ${combined.trim()}`,
  );
}

/**
 * Validates every declared `exports` and `bin` target in a packed `package/package.json`
 * against the tarball's extracted entry listing.
 *
 * @param {string} pkgName
 * @param {PackageManifest} packedPkg
 * @param {readonly string[]} entries
 */
export function validateTarballTargets(pkgName, packedPkg, entries) {
  const entrySet = new Set(entries);

  /** @type {string[]} */
  const exportTargets = [];
  if (packedPkg.exports !== undefined) {
    collectExportTargets(packedPkg.exports, exportTargets);
  }
  for (const target of exportTargets) {
    const expectedEntry = toTarballEntryPath(pkgName, target);
    assert(
      entrySet.has(expectedEntry),
      `${pkgName}: declared export target "${target}" missing from tarball (${expectedEntry})`,
    );
  }

  /** @type {string[]} */
  const binTargets = [];
  if (typeof packedPkg.bin === 'string') {
    binTargets.push(packedPkg.bin);
  } else if (typeof packedPkg.bin === 'object') {
    for (const binPath of Object.values(packedPkg.bin)) {
      binTargets.push(binPath);
    }
  }
  for (const binTarget of binTargets) {
    const expectedEntry = toTarballEntryPath(pkgName, binTarget);
    assert(
      entrySet.has(expectedEntry),
      `${pkgName}: declared bin target "${binTarget}" missing from tarball (${expectedEntry})`,
    );
  }
}

/**
 * @param {string} cmd
 * @param {readonly string[]} args
 * @param {string} cwd
 * @returns {Promise<{ stdout: string; stderr: string }>}
 */
async function runCmd(cmd, args, cwd) {
  return execFileAsync(cmd, args, {
    cwd,
    shell: isWin && cmd.endsWith('.cmd'),
    maxBuffer: 20 * 1024 * 1024,
  });
}

/**
 * @returns {Promise<number>}
 */
export async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => {
          reject(new Error('Failed to allocate free port.'));
        });
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

/**
 * @returns {Promise<string>}
 */
export async function verifyManifests() {
  let sharedVersion = '';
  for (const pkg of PACKAGES) {
    const manifestPath = path.join(repoRoot, 'packages', pkg.dir, 'package.json');
    const raw = await readFile(manifestPath, 'utf8');
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const manifest = /** @type {PackageManifest} */ (JSON.parse(raw));

    assert(
      manifest.name === pkg.name,
      `${pkg.dir}: expected name "${pkg.name}", got "${String(manifest.name)}"`,
    );
    assert(
      typeof manifest.version === 'string' && manifest.version.length > 0,
      `${pkg.dir}: missing version`,
    );
    if (!sharedVersion) {
      sharedVersion = manifest.version;
    } else {
      assert(
        manifest.version === sharedVersion,
        `${pkg.dir}: version "${manifest.version}" does not match lockstep version "${sharedVersion}"`,
      );
    }
    assert(manifest.type === 'module', `${pkg.dir}: expected type "module"`);
    assert(manifest.license === 'MIT', `${pkg.dir}: expected license "MIT"`);
    assert(
      manifest.publishConfig?.access === 'public',
      `${pkg.dir}: expected publishConfig.access === "public"`,
    );
    assert(
      manifest.repository?.url === EXPECTED_REPO_URL &&
        manifest.repository.directory === `packages/${pkg.dir}`,
      `${pkg.dir}: invalid repository metadata`,
    );
    assert(manifest.engines?.node === '>=22.12.0', `${pkg.dir}: expected engines.node >=22.12.0`);
  }

  const createFrankenKitSrc = await readFile(
    path.join(repoRoot, 'packages/create-frankenkit/src/index.ts'),
    'utf8',
  );
  const expectedRange = `^${sharedVersion}`;
  for (const dep of [
    '@frankenkit/core',
    '@frankenkit/router',
    '@frankenkit/server',
    '@frankenkit/react',
    '@frankenkit/cli',
    '@frankenkit/node',
    '@frankenkit/vite',
  ]) {
    assert(
      createFrankenKitSrc.includes(`'${dep}': '${expectedRange}'`),
      `create-frankenkit template does not pin ${dep} to "${expectedRange}"`,
    );
  }

  return sharedVersion;
}

/**
 * @param {string} tarballsDir
 * @param {string} expectedVersion
 * @returns {Promise<Map<string, string>>}
 */
export async function packAndInspect(tarballsDir, expectedVersion) {
  /** @type {Map<string, string>} */
  const tarballByPkg = new Map();

  for (const pkg of PACKAGES) {
    const pkgDir = path.join(repoRoot, 'packages', pkg.dir);
    await runCmd(pnpmCmd, ['pack', '--pack-destination', tarballsDir], pkgDir);

    const safePrefix = pkg.name.replace('@', '').replace('/', '-');
    const files = await readdir(tarballsDir);
    const match = files.find(
      (f) => f.startsWith(`${safePrefix}-${expectedVersion}`) && f.endsWith('.tgz'),
    );
    assert(match, `Packed tarball not found for ${pkg.name} in ${tarballsDir}`);
    const tgzPath = path.join(tarballsDir, match);
    tarballByPkg.set(pkg.name, tgzPath);

    const { stdout: listOut } = await runCmd('tar', ['-tzf', tgzPath], repoRoot);
    const entries = listOut
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    assert(entries.includes('package/package.json'), `${pkg.name}: missing package/package.json`);
    assert(entries.includes('package/README.md'), `${pkg.name}: missing package/README.md`);
    assert(entries.includes('package/LICENSE'), `${pkg.name}: missing package/LICENSE`);
    assert(
      entries.some((e) => e.startsWith('package/dist/') && e.endsWith('.js')),
      `${pkg.name}: missing compiled .js in package/dist/`,
    );
    assert(
      entries.some((e) => e.startsWith('package/dist/') && e.endsWith('.d.ts')),
      `${pkg.name}: missing .d.ts declarations in package/dist/`,
    );

    for (const entry of entries) {
      assert(!entry.startsWith('package/src/'), `${pkg.name}: unexpected src/ file ${entry}`);
      assert(!entry.includes('.test.'), `${pkg.name}: unexpected test file ${entry}`);
      assert(!entry.endsWith('.tsbuildinfo'), `${pkg.name}: unexpected tsbuildinfo ${entry}`);
      assert(
        !entry.includes('node_modules/'),
        `${pkg.name}: unexpected node_modules entry ${entry}`,
      );
    }

    if (pkg.name === '@frankenkit/cli') {
      assert(
        entries.includes('package/bin/frankenkit.js'),
        '@frankenkit/cli: missing bin/frankenkit.js',
      );
      assert(entries.includes('package/dist/bin.js'), '@frankenkit/cli: missing dist/bin.js');
    }
    if (pkg.name === 'create-frankenkit') {
      assert(entries.includes('package/dist/bin.js'), 'create-frankenkit: missing dist/bin.js');
    }
    if (pkg.name === '@frankenkit/vite') {
      assert(entries.includes('package/client.d.ts'), '@frankenkit/vite: missing client.d.ts');
    }

    const { stdout: packedRaw } = await runCmd(
      'tar',
      ['-xOzf', tgzPath, 'package/package.json'],
      repoRoot,
    );
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const packedPkg = /** @type {PackageManifest} */ (JSON.parse(packedRaw));
    validateTarballTargets(pkg.name, packedPkg, entries);

    for (const deps of [
      packedPkg.dependencies,
      packedPkg.peerDependencies,
      packedPkg.optionalDependencies,
    ]) {
      for (const [depName, spec] of Object.entries(deps ?? {})) {
        assert(
          !spec.startsWith('workspace:') && !spec.startsWith('file:') && !spec.startsWith('link:'),
          `${pkg.name}: unconverted dependency ${depName}: ${spec}`,
        );
      }
    }
  }

  return tarballByPkg;
}

/**
 * @param {string} appDir
 * @param {Map<string, string>} tarballByPkg
 * @returns {Promise<void>}
 */
async function addTarballOverrides(appDir, tarballByPkg) {
  const pkgPath = path.join(appDir, 'package.json');
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const pkg = /** @type {PackageManifest} */ (JSON.parse(await readFile(pkgPath, 'utf8')));
  /** @type {Record<string, string>} */
  const overrides = {};
  for (const [name, tgzPath] of tarballByPkg.entries()) {
    overrides[name] = `file:${tgzPath}`;
  }
  pkg.pnpm = {
    ...(pkg.pnpm ?? {}),
    overrides,
  };
  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
}

/**
 * @param {string} appDir
 * @param {string} expectedVersion
 * @param {readonly string[]} expectedFrankenKitPackages
 * @returns {Promise<void>}
 */
async function assertIsolatedPackages(appDir, expectedVersion, expectedFrankenKitPackages) {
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
      stat.isSymbolicLink() || stat.isDirectory(),
      `Expected installed @frankenkit/${dirName} directory or store symlink`,
    );

    const realPkgJsonPath = await realpath(path.join(pkgDir, 'package.json'));
    assert(
      !realPkgJsonPath.startsWith(repoRoot),
      `Expected standalone install outside monorepo for @frankenkit/${dirName}, but resolved to ${realPkgJsonPath}`,
    );

    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const installedManifest = /** @type {PackageManifest} */ (
      JSON.parse(await readFile(realPkgJsonPath, 'utf8'))
    );
    assert(
      installedManifest.name === `@frankenkit/${dirName}`,
      `Expected installed package name @frankenkit/${dirName}, got ${String(installedManifest.name)}`,
    );
    assert(
      installedManifest.version === expectedVersion,
      `Expected installed @frankenkit/${dirName} version ${expectedVersion}, got ${String(installedManifest.version)}`,
    );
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
      reject(
        new Error(`Timed out waiting for standalone SSR server. stdout=${stdout} stderr=${stderr}`),
      );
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

/**
 * @param {string} tmpRoot
 * @param {Map<string, string>} tarballByPkg
 * @param {string} expectedVersion
 * @returns {Promise<void>}
 */
async function verifyConsumers(tmpRoot, tarballByPkg, expectedVersion) {
  const createFrankenKitTgz = tarballByPkg.get('create-frankenkit');
  assert(createFrankenKitTgz, 'Missing create-frankenkit tarball');

  const unpackedCreate = path.join(tmpRoot, 'create-frankenkit-unpacked');
  await mkdir(unpackedCreate, { recursive: true });
  await runCmd('tar', ['-xzf', createFrankenKitTgz, '-C', unpackedCreate], repoRoot);
  const createFrankenKitBin = path.join(unpackedCreate, 'package/dist/bin.js');

  // 1. Standalone SPA consumer
  const spaDir = path.join(tmpRoot, 'spa-consumer');
  await runCmd(process.execPath, [createFrankenKitBin, spaDir], tmpRoot);
  await addTarballOverrides(spaDir, tarballByPkg);
  await runCmd(pnpmCmd, ['install', '--ignore-workspace'], spaDir);
  await assertIsolatedPackages(spaDir, expectedVersion, ['core', 'router', 'cli', 'vite']);
  await runCmd(pnpmCmd, ['typegen'], spaDir);
  await runCmd(pnpmCmd, ['typecheck'], spaDir);
  await runCmd(pnpmCmd, ['build'], spaDir);
  const spaAssets = await readdir(path.join(spaDir, 'dist/assets'));
  assert(
    spaAssets.some((f) => f.endsWith('.js')),
    'SPA consumer missing JS bundle',
  );
  assert(
    spaAssets.some((f) => f.endsWith('.css')),
    'SPA consumer missing CSS bundle',
  );
  console.log('✓ Standalone SPA consumer verified (install, typegen, typecheck, build)');

  // 2. Standalone SSR consumer
  const ssrDir = path.join(tmpRoot, 'ssr-consumer');
  await runCmd(process.execPath, [createFrankenKitBin, ssrDir, '--ssr'], tmpRoot);
  await addTarballOverrides(ssrDir, tarballByPkg);
  await runCmd(pnpmCmd, ['install', '--ignore-workspace'], ssrDir);
  await assertIsolatedPackages(ssrDir, expectedVersion, [
    'core',
    'router',
    'server',
    'react',
    'node',
    'vite',
    'cli',
  ]);
  await runCmd(pnpmCmd, ['typegen'], ssrDir);
  await runCmd(pnpmCmd, ['typecheck'], ssrDir);
  await runCmd(pnpmCmd, ['build'], ssrDir);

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
    assert(jsMatch?.[1], 'SSR HTML missing client script tag');
    const jsRes = await fetch(`${cleanBaseUrl}${jsMatch[1]}`);
    assert(jsRes.status === 200, `Expected static JS asset 200, got ${String(jsRes.status)}`);

    const cssMatch = homeHtml.match(/href="(\/assets\/[^"]+\.css)"/);
    assert(cssMatch?.[1], 'SSR HTML missing stylesheet link');
    const cssRes = await fetch(`${cleanBaseUrl}${cssMatch[1]}`);
    assert(cssRes.status === 200, `Expected static CSS asset 200, got ${String(cssRes.status)}`);

    const aboutRes = await fetch(`${cleanBaseUrl}/about`);
    assert(aboutRes.status === 200, `Expected GET /about 200, got ${String(aboutRes.status)}`);

    const notFoundRes = await fetch(`${cleanBaseUrl}/non-existent-route`);
    assert(
      notFoundRes.status === 404,
      `Expected GET /non-existent-route 404, got ${String(notFoundRes.status)}`,
    );
    console.log(
      '✓ Standalone SSR consumer verified (install, typegen, typecheck, build, runtime HTTP)',
    );
  } finally {
    await new Promise((resolve) => {
      if (child.exitCode !== null) {
        resolve(undefined);
        return;
      }
      child.once('exit', () => {
        resolve(undefined);
      });
      child.kill(isWin ? undefined : 'SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null) {
          child.kill('SIGKILL');
        }
      }, 3000);
    });
  }
}

async function main() {
  const version = await verifyManifests();
  console.log(`✓ Verified 8 lockstep package manifests at v${version}`);

  const tmpRoot = await mkdtemp(path.join(tmpdir(), 'frankenkit-pack-verify-'));
  const tarballsDir = path.join(tmpRoot, 'tarballs');
  await mkdir(tarballsDir, { recursive: true });

  try {
    const tarballByPkg = await packAndInspect(tarballsDir, version);
    console.log(`✓ Packed and inspected ${String(tarballByPkg.size)} tarballs`);
    await verifyConsumers(tmpRoot, tarballByPkg, version);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
