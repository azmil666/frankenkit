import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  classifyRegistryVersion,
  computeSha512Integrity,
  isNpmVersionSupported,
  validateTarballTargets,
} from '../../../scripts/verify-packaging.mjs';

const validateTarballTargetsTyped = validateTarballTargets as (
  pkgName: string,
  packedPkg: PackageManifest,
  entries: readonly string[],
) => void;
const isNpmVersionSupportedTyped = isNpmVersionSupported as (version: string) => boolean;
const computeSha512IntegrityTyped = computeSha512Integrity as (buffer: Uint8Array) => string;
const classifyRegistryVersionTyped = classifyRegistryVersion as (input: {
  name: string;
  version: string;
  localIntegrity: string;
  viewExitCode: number;
  viewStdout: string;
  viewStderr: string;
}) => 'publish' | 'skip';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '../../..');
const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';

const PUBLISHABLE_PACKAGES = [
  { dir: 'frankenkit-core', name: '@frankenkit/core' },
  { dir: 'frankenkit-router', name: '@frankenkit/router' },
  { dir: 'frankenkit-server', name: '@frankenkit/server' },
  { dir: 'frankenkit-react', name: '@frankenkit/react' },
  { dir: 'frankenkit-node', name: '@frankenkit/node' },
  { dir: 'frankenkit-vite', name: '@frankenkit/vite' },
  { dir: 'frankenkit-cli', name: '@frankenkit/cli' },
  { dir: 'create-frankenkit', name: 'create-frankenkit' },
] as const;

interface PackageManifest {
  readonly name?: string;
  readonly version?: string;
  readonly type?: string;
  readonly license?: string;
  readonly homepage?: string;
  readonly bugs?: { readonly url?: string };
  readonly repository?: {
    readonly type?: string;
    readonly url?: string;
    readonly directory?: string;
  };
  readonly publishConfig?: { readonly access?: string };
  readonly exports?: Record<string, unknown>;
  readonly bin?: Record<string, string>;
  readonly files?: readonly string[];
  readonly engines?: { readonly node?: string };
  readonly dependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })),
  );
});

describe('M8.6 package manifests, tarballs, and release workflow', () => {
  it('validates all 8 package manifests, lockstep versions, and create-frankenkit template ranges', async () => {
    const versions = new Set<string>();

    for (const pkg of PUBLISHABLE_PACKAGES) {
      const raw = await readFile(path.join(repoRoot, 'packages', pkg.dir, 'package.json'), 'utf8');
      const manifest = JSON.parse(raw) as PackageManifest;

      expect(manifest.name).toBe(pkg.name);
      expect(manifest.version).toBeTruthy();
      if (manifest.version) {
        versions.add(manifest.version);
      }
      expect(manifest.type).toBe('module');
      expect(manifest.license).toBe('MIT');
      expect(manifest.publishConfig?.access).toBe('public');
      expect(manifest.repository?.url).toBe('git+https://github.com/azmil666/frankenkit.git');
      expect(manifest.repository?.directory).toBe(`packages/${pkg.dir}`);
      expect(manifest.homepage).toBe('https://github.com/azmil666/frankenkit#readme');
      expect(manifest.bugs?.url).toBe('https://github.com/azmil666/frankenkit/issues');
      expect(manifest.engines?.node).toBe('>=22.12.0');
      expect(manifest.exports).toBeDefined();
      expect(manifest.files).toContain('dist');
    }

    expect(versions.size).toBe(1);
    const [lockstepVersion] = [...versions];
    const templateSrc = await readFile(
      path.join(repoRoot, 'packages/create-frankenkit/src/index.ts'),
      'utf8',
    );
    const expectedRange = `^${String(lockstepVersion)}`;
    for (const dep of [
      '@frankenkit/core',
      '@frankenkit/router',
      '@frankenkit/server',
      '@frankenkit/react',
      '@frankenkit/cli',
      '@frankenkit/node',
      '@frankenkit/vite',
    ]) {
      expect(templateSrc).toContain(`'${dep}': '${expectedRange}'`);
    }
  });

  it('packs all 8 tarballs with dist/declarations, bin/client.d.ts, and zero workspace:* specifiers', async () => {
    const tarballsDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-tarball-unit-'));
    tempDirs.push(tarballsDir);

    const corePkg = JSON.parse(
      await readFile(path.join(repoRoot, 'packages/frankenkit-core/package.json'), 'utf8'),
    ) as PackageManifest;
    const version = corePkg.version ?? '';

    for (const pkg of PUBLISHABLE_PACKAGES) {
      const pkgDir = path.join(repoRoot, 'packages', pkg.dir);
      await execFileAsync(pnpmCmd, ['pack', '--pack-destination', tarballsDir], {
        cwd: pkgDir,
        shell: isWin,
      });

      const prefix = pkg.name.replace('@', '').replace('/', '-');
      const files = await readdir(tarballsDir);
      const tgzName = files.find((f) => f.startsWith(`${prefix}-${version}`) && f.endsWith('.tgz'));
      expect(tgzName).toBeDefined();
      const tgzPath = path.join(tarballsDir, tgzName ?? '');

      const { stdout: listOut } = await execFileAsync('tar', ['-tzf', tgzPath], { cwd: repoRoot });
      const entries = listOut
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      expect(entries).toContain('package/package.json');
      expect(entries.some((e) => e.startsWith('package/dist/') && e.endsWith('.js'))).toBe(true);
      expect(entries.some((e) => e.startsWith('package/dist/') && e.endsWith('.d.ts'))).toBe(true);
      expect(entries.some((e) => e.startsWith('package/src/'))).toBe(false);
      expect(entries.some((e) => e.includes('.test.'))).toBe(false);
      expect(entries.some((e) => e.endsWith('.tsbuildinfo'))).toBe(false);
      expect(entries.some((e) => e.includes('node_modules/'))).toBe(false);

      if (pkg.name === '@frankenkit/cli') {
        expect(entries).toContain('package/bin/frankenkit.js');
        expect(entries).toContain('package/dist/bin.js');
      }
      if (pkg.name === 'create-frankenkit') {
        expect(entries).toContain('package/dist/bin.js');
      }
      if (pkg.name === '@frankenkit/vite') {
        expect(entries).toContain('package/client.d.ts');
      }

      const { stdout: packedRaw } = await execFileAsync(
        'tar',
        ['-xOzf', tgzPath, 'package/package.json'],
        { cwd: repoRoot },
      );
      const packed = JSON.parse(packedRaw) as PackageManifest;
      validateTarballTargetsTyped(pkg.name, packed, entries);

      for (const section of [
        packed.dependencies,
        packed.peerDependencies,
        packed.optionalDependencies,
      ]) {
        for (const spec of Object.values(section ?? {})) {
          expect(spec.startsWith('workspace:')).toBe(false);
          expect(spec.startsWith('file:')).toBe(false);
          expect(spec.startsWith('link:')).toBe(false);
        }
      }
    }
  }, 30_000);

  it('rejects missing export targets, missing bin targets, and path-escaping targets', () => {
    expect(() => {
      validateTarballTargetsTyped(
        '@frankenkit/react',
        {
          exports: {
            './server': {
              types: './dist/server/index.d.ts',
              import: './dist/server/index.js',
            },
          },
        },
        ['package/package.json', 'package/dist/server/index.js'],
      );
    }).toThrow('declared export target "./dist/server/index.d.ts" missing from tarball');

    expect(() => {
      validateTarballTargetsTyped(
        '@frankenkit/cli',
        {
          bin: { frankenkit: './bin/frankenkit.js' },
        },
        ['package/package.json', 'package/dist/bin.js'],
      );
    }).toThrow('declared bin target "./bin/frankenkit.js" missing from tarball');

    expect(() => {
      validateTarballTargetsTyped(
        'create-frankenkit',
        {
          bin: './dist/bin.js',
        },
        ['package/package.json'],
      );
    }).toThrow('declared bin target "./dist/bin.js" missing from tarball');

    expect(() => {
      validateTarballTargetsTyped(
        '@frankenkit/core',
        {
          exports: { '.': '../escape.js' },
        },
        ['package/package.json'],
      );
    }).toThrow('escapes package directory');
  });

  it('validates npm >= 11.5.1 version checks and registry SHA-512 integrity classification', () => {
    expect(isNpmVersionSupportedTyped('11.5.0')).toBe(false);
    expect(isNpmVersionSupportedTyped('11.5.1')).toBe(true);
    expect(isNpmVersionSupportedTyped('11.6.0')).toBe(true);
    expect(isNpmVersionSupportedTyped('12.0.0')).toBe(true);
    expect(isNpmVersionSupportedTyped('10.9.2')).toBe(false);

    const localIntegrity = computeSha512IntegrityTyped(Buffer.from('frankenkit-tarball-bytes'));
    expect(localIntegrity.startsWith('sha512-')).toBe(true);

    // Matching integrity skips safely
    expect(
      classifyRegistryVersionTyped({
        name: '@frankenkit/core',
        version: '0.1.0',
        localIntegrity,
        viewExitCode: 0,
        viewStdout: JSON.stringify(localIntegrity),
        viewStderr: '',
      }),
    ).toBe('skip');

    // Mismatched integrity fails clearly
    expect(() =>
      classifyRegistryVersionTyped({
        name: '@frankenkit/core',
        version: '0.1.0',
        localIntegrity,
        viewExitCode: 0,
        viewStdout: JSON.stringify('sha512-differentDigest=='),
        viewStderr: '',
      }),
    ).toThrow('Registry integrity mismatch for @frankenkit/core@0.1.0');

    // Genuine E404 returns publish
    expect(
      classifyRegistryVersionTyped({
        name: '@frankenkit/core',
        version: '0.1.0',
        localIntegrity,
        viewExitCode: 1,
        viewStdout: JSON.stringify({ error: { code: 'E404', summary: '404 Not Found' } }),
        viewStderr: '',
      }),
    ).toBe('publish');

    // Network/auth/5xx/rate-limit errors must abort, never return publish
    expect(() =>
      classifyRegistryVersionTyped({
        name: '@frankenkit/core',
        version: '0.1.0',
        localIntegrity,
        viewExitCode: 1,
        viewStdout: '',
        viewStderr: 'npm error code ENOTFOUND',
      }),
    ).toThrow('Registry query failed for @frankenkit/core@0.1.0');

    expect(() =>
      classifyRegistryVersionTyped({
        name: '@frankenkit/core',
        version: '0.1.0',
        localIntegrity,
        viewExitCode: 0,
        viewStdout: 'not-json',
        viewStderr: '',
      }),
    ).toThrow('Malformed registry integrity response');
  });

  it('configures release.yml with manual/tag triggers, Node 24 + npm >= 11.5.1, OIDC, integrity check, dry-run, and idempotent resume', async () => {
    const workflow = await readFile(path.join(repoRoot, '.github/workflows/release.yml'), 'utf8');
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain("tags:\n      - 'v*'");
    expect(workflow).not.toContain('pull_request:');
    expect(workflow).toContain('contents: read');
    expect(workflow).toContain('id-token: write');
    expect(workflow).not.toContain('NPM_TOKEN');
    expect(workflow).toContain("node-version: '24'");
    expect(workflow).toContain('npm install -g npm@^11.5.1');
    expect(workflow).toContain('isNpmVersionSupported');
    expect(workflow).toContain('pnpm verify:packages');
    expect(workflow).toContain('computeSha512Integrity');
    expect(workflow).toContain('dist.integrity');
    expect(workflow).toContain('classifyRegistryVersion');
    expect(workflow).toContain('--dry-run');
    expect(workflow).toContain('--provenance');
    expect(workflow).toContain('npm publish "${tgz}"');

    for (const pkg of PUBLISHABLE_PACKAGES) {
      expect(workflow).toContain(`"${pkg.dir}"`);
    }
  });
});
