import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli, type CliIO } from './index.js';

const tempDirs: string[] = [];

function createBufferedIO(): { io: CliIO; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    },
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('@frankenkit/cli', () => {
  it('prints help and version', async () => {
    const helpBuf = createBufferedIO();
    expect(await runCli(['--help'], helpBuf.io)).toBe(0);
    expect(helpBuf.out.join('')).toContain('frankenkit <command>');

    const verBuf = createBufferedIO();
    expect(await runCli(['--version'], verBuf.io)).toBe(0);
    expect(verBuf.out.join('').trim()).toBe('0.1.0');
  });

  it('prints dev help and rejects invalid dev flags and unknown commands', async () => {
    const devHelpBuf = createBufferedIO();
    expect(await runCli(['dev', '--help'], devHelpBuf.io)).toBe(0);
    expect(devHelpBuf.out.join('')).toContain('--port <port>');
    expect(devHelpBuf.out.join('')).toContain('--host <host>');

    const badPortBuf = createBufferedIO();
    expect(await runCli(['dev', '--port', '99999'], badPortBuf.io)).toBe(1);
    expect(badPortBuf.err.join('')).toContain('Invalid --port value');

    const badHostBuf = createBufferedIO();
    expect(await runCli(['dev', '--host', ''], badHostBuf.io)).toBe(1);
    expect(badHostBuf.err.join('')).toContain('Invalid --host value');

    const badBuf = createBufferedIO();
    expect(await runCli(['unknown'], badBuf.io)).toBe(1);
    expect(badBuf.err.join('')).toContain('Unknown command');
  });

  it('scaffolds a project with frankenkit create and frankenkit create --ssr', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'frankenkit-cli-create-'));
    tempDirs.push(dir);
    const target = path.join(dir, 'app');

    const buf = createBufferedIO();
    expect(await runCli(['create', target], buf.io)).toBe(0);
    expect(buf.out.join('')).toContain('Created FrankenKit app "app"');

    const ssrTarget = path.join(dir, 'ssr-app');
    const ssrBuf = createBufferedIO();
    expect(await runCli(['create', ssrTarget, '--ssr'], ssrBuf.io)).toBe(0);
    expect(ssrBuf.out.join('')).toContain('Created FrankenKit app "ssr-app"');
    const ssrConfig = await readFile(path.join(ssrTarget, 'frankenkit.config.ts'), 'utf8');
    expect(ssrConfig).toContain('ssr: true');
  });

  it('invokes startDevServer on frankenkit dev and handles startup failures', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'frankenkit-cli-dev-'));
    tempDirs.push(dir);

    const startDevServerSpy = vi.fn().mockResolvedValue(undefined);

    const okBuf = createBufferedIO();
    const exitCode = await runCli(
      ['dev', '--host', '127.0.0.1', '--port', '4123', '--root', dir],
      okBuf.io,
      { startDevServer: startDevServerSpy },
    );
    expect(exitCode).toBe(0);
    expect(startDevServerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        root: path.resolve(dir),
        host: '127.0.0.1',
        port: 4123,
      }),
    );

    // Real startup failure with invalid frankenkit.config.ts
    await writeFile(
      path.join(dir, 'frankenkit.config.ts'),
      `export default { server: { port: 70000 } };\n`,
      'utf8',
    );
    const errBuf = createBufferedIO();
    expect(await runCli(['dev', '--root', dir], errBuf.io)).toBe(1);
    expect(errBuf.err.join('')).toContain('"server.port" must be an integer');
  });

  it('runs frankenkit typegen with --help, --root, default cwd, and fails cleanly on errors without starting Vite', async () => {
    const helpBuf = createBufferedIO();
    expect(await runCli(['typegen', '--help'], helpBuf.io)).toBe(0);
    expect(helpBuf.out.join('')).toContain('Usage: frankenkit typegen');

    const rootDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-cli-typegen-'));
    tempDirs.push(rootDir);
    await writeFile(
      path.join(rootDir, 'frankenkit.config.ts'),
      `export default { routesDir: 'src/pages' };\n`,
      'utf8',
    );
    await mkdir(path.join(rootDir, 'src/pages'), { recursive: true });
    await writeFile(
      path.join(rootDir, 'src/pages/index.tsx'),
      'export default function Home() { return null; }\n',
      'utf8',
    );

    const startDevServerSpy = vi.fn();
    const okBuf = createBufferedIO();
    expect(
      await runCli(['typegen', '--root', rootDir], okBuf.io, {
        startDevServer: startDevServerSpy,
      }),
    ).toBe(0);
    expect(okBuf.out.join('')).toContain('Generated route types for 1 route(s)');
    expect(startDevServerSpy).not.toHaveBeenCalled();

    // Default cwd behavior
    const prevCwd = process.cwd();
    process.chdir(rootDir);
    try {
      const cwdBuf = createBufferedIO();
      expect(await runCli(['typegen'], cwdBuf.io)).toBe(0);
      expect(cwdBuf.out.join('')).toContain('0 written, 2 unchanged');
    } finally {
      process.chdir(prevCwd);
    }

    // Invalid route fails with non-zero exit
    await writeFile(
      path.join(rootDir, 'src/pages/[bad-id].tsx'),
      'export default function Bad() { return null; }\n',
      'utf8',
    );
    const badRouteBuf = createBufferedIO();
    expect(await runCli(['typegen', '--root', rootDir], badRouteBuf.io)).toBe(1);
    expect(badRouteBuf.err.join('')).toContain('Invalid dynamic parameter name');

    // Invalid config fails with non-zero exit
    await writeFile(
      path.join(rootDir, 'frankenkit.config.ts'),
      `export default { unknownOption: true };\n`,
      'utf8',
    );
    const badCfgBuf = createBufferedIO();
    expect(await runCli(['typegen', '--root', rootDir], badCfgBuf.io)).toBe(1);
    expect(badCfgBuf.err.join('')).toContain('unknown option');
  });

  it('validates frankenkit build arguments, prints help, and forwards options to buildProject', async () => {
    const helpBuf = createBufferedIO();
    expect(await runCli(['build', '--help'], helpBuf.io)).toBe(0);
    expect(helpBuf.out.join('')).toContain('Usage: frankenkit build');
    expect(helpBuf.out.join('')).toContain('--out-dir <dir>');
    expect(helpBuf.out.join('')).toContain('--base <path>');
    expect(helpBuf.out.join('')).toContain('--mode <mode>');
    expect(helpBuf.out.join('')).toContain('--sourcemap');
    expect(helpBuf.out.join('')).toContain('--no-minify');

    const unknownBuf = createBufferedIO();
    expect(await runCli(['build', '--unknown-flag'], unknownBuf.io)).toBe(1);
    expect(unknownBuf.err.join('')).toContain('Error:');

    const missingValBuf = createBufferedIO();
    expect(await runCli(['build', '--out-dir'], missingValBuf.io)).toBe(1);
    expect(missingValBuf.err.join('')).toContain('Error:');

    const emptyBaseBuf = createBufferedIO();
    expect(await runCli(['build', '--base', ''], emptyBaseBuf.io)).toBe(1);
    expect(emptyBaseBuf.err.join('')).toContain('Invalid --base value');

    const buildSpy = vi.fn().mockResolvedValue({
      root: '/tmp/app',
      outDir: 'custom',
      outDirAbsolute: '/tmp/app/custom',
      base: '/app/',
      mode: 'staging',
      output: [],
    });

    const spyBuf = createBufferedIO();
    expect(
      await runCli(
        [
          'build',
          '--root',
          '/tmp/app',
          '--out-dir',
          'custom',
          '--base',
          '/app/',
          '--mode',
          'staging',
          '--sourcemap',
          '--no-minify',
        ],
        spyBuf.io,
        { buildProject: buildSpy },
      ),
    ).toBe(0);
    expect(buildSpy).toHaveBeenCalledWith({
      root: path.resolve('/tmp/app'),
      outDir: 'custom',
      base: '/app/',
      mode: 'staging',
      sourcemap: true,
      minify: false,
    });
    expect(spyBuf.out.join('')).toContain('Built FrankenKit app in');

    // Omitting optional flags does not pass undefined defaults that would override config
    const minimalSpy = vi.fn().mockResolvedValue({
      root: process.cwd(),
      outDir: 'dist',
      outDirAbsolute: path.resolve('dist'),
      base: '/',
      mode: 'production',
      output: [],
    });
    const minBuf = createBufferedIO();
    expect(await runCli(['build'], minBuf.io, { buildProject: minimalSpy })).toBe(0);
    expect(minimalSpy).toHaveBeenCalledWith({
      root: process.cwd(),
    });
  });

  it('runs real frankenkit build end-to-end with flags and fails cleanly on invalid config or routes', async () => {
    const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-cli-build-e2e-'));
    tempDirs.push(appDir);
    const exampleDir = path.resolve(import.meta.dirname, '../../../examples/basic');
    await cp(exampleDir, appDir, {
      recursive: true,
      filter: (src) =>
        !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
    });
    await symlink(
      path.join(exampleDir, 'node_modules'),
      path.join(appDir, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const buildBuf = createBufferedIO();
    const code = await runCli(
      [
        'build',
        '--root',
        appDir,
        '--out-dir',
        'cli-dist',
        '--base',
        '/cli-sub/',
        '--mode',
        'staging',
        '--sourcemap',
        '--no-minify',
      ],
      buildBuf.io,
    );
    expect(code).toBe(0);
    expect(buildBuf.out.join('')).toContain('Built FrankenKit app in');

    const indexHtml = await readFile(path.join(appDir, 'cli-dist/index.html'), 'utf8');
    expect(indexHtml).toContain('/cli-sub/assets/');

    const assets = await readdir(path.join(appDir, 'cli-dist/assets'));
    expect(assets.some((f) => f.endsWith('.js.map'))).toBe(true);
    const entryJs = assets.find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(entryJs).toBeDefined();
    if (entryJs) {
      const jsContent = await readFile(path.join(appDir, 'cli-dist/assets', entryJs), 'utf8');
      expect(jsContent).toContain('\n');
    }

    // Invalid route exits 1
    const badRoutePath = path.join(appDir, 'app/routes/[bad-param].tsx');
    await writeFile(badRoutePath, 'export default function Bad() { return null; }\n', 'utf8');
    const badRouteBuf = createBufferedIO();
    expect(await runCli(['build', '--root', appDir], badRouteBuf.io)).toBe(1);
    expect(badRouteBuf.err.join('')).toContain('Invalid dynamic parameter name');
    await rm(badRoutePath);

    // Invalid FrankenKit config exits 1
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { unknownBuildOption: 123 };\n`,
      'utf8',
    );
    const badConfigBuf = createBufferedIO();
    expect(await runCli(['build', '--root', appDir], badConfigBuf.io)).toBe(1);
    expect(badConfigBuf.err.join('')).toContain('unknown option "unknownBuildOption"');
  });

  it('supports frankenkit build --diagnostics and --diagnostics-json with clean JSON stdout', async () => {
    const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-cli-diag-'));
    tempDirs.push(appDir);
    const exampleDir = path.resolve(import.meta.dirname, '../../../examples/basic');
    await cp(exampleDir, appDir, {
      recursive: true,
      filter: (src) =>
        !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
    });
    await symlink(
      path.join(exampleDir, 'node_modules'),
      path.join(appDir, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const textBuf = createBufferedIO();
    expect(await runCli(['build', '--root', appDir, '--diagnostics'], textBuf.io)).toBe(0);
    const textOut = textBuf.out.join('');
    expect(textOut).toContain('Built FrankenKit app in');
    expect(textOut).toContain('FrankenKit Bundle Diagnostics');
    expect(textOut).toContain('Initial Entry Payload:');

    const jsonBuf = createBufferedIO();
    expect(await runCli(['build', '--root', appDir, '--diagnostics-json'], jsonBuf.io)).toBe(0);
    const parsed = JSON.parse(jsonBuf.out.join('')) as {
      ssr: boolean;
      initialEntry: { sizes: { rawBytes: number } };
      totals: { uniqueClientAssets: { assets: unknown[] } };
    };
    expect(parsed.ssr).toBe(false);
    expect(parsed.initialEntry.sizes.rawBytes).toBeGreaterThan(0);
    expect(parsed.totals.uniqueClientAssets.assets.length).toBeGreaterThan(0);
    expect(jsonBuf.err.join('')).toContain('Built FrankenKit app in');

    // Failure in --diagnostics-json mode exits 1 and writes error to stderr, not stdout
    await writeFile(
      path.join(appDir, 'app/routes/[bad-param].tsx'),
      'export default function Bad() { return null; }\n',
      'utf8',
    );
    const failBuf = createBufferedIO();
    expect(await runCli(['build', '--root', appDir, '--diagnostics-json'], failBuf.io)).toBe(1);
    expect(failBuf.out.join('')).toBe('');
    expect(failBuf.err.join('')).toContain('Error:');
  });

  it('rejects unknown top-level flags, reports PORT env errors clearly, detects package manager, and slices subcommands by token index', async () => {
    const unknownTopBuf = createBufferedIO();
    expect(await runCli(['--unknown'], unknownTopBuf.io)).toBe(1);
    expect(unknownTopBuf.err.join('')).toContain('Unknown option');

    const unknownBeforeCmdBuf = createBufferedIO();
    expect(await runCli(['--bogus', 'dev'], unknownBeforeCmdBuf.io)).toBe(1);
    expect(unknownBeforeCmdBuf.err.join('')).toContain('Unknown option');

    // Token index slicing: `dev` used as value of `--root` before `typegen` command
    const typegenCalls: string[] = [];
    const sliceBuf = createBufferedIO();
    const sliceExit = await runCli(['typegen', '--root', 'dev'], sliceBuf.io, {
      loadFrankenKitConfig: (root) =>
        Promise.resolve({
          root,
          routesDirAbsolute: path.join(root, 'app/routes'),
          config: { routesDir: 'app/routes', outDir: 'dist', ssr: false },
        }),
      generateRouteTypes: (opts) => {
        typegenCalls.push(opts.root);
        return Promise.resolve({
          outDir: path.join(opts.root, '.frankenkit/types'),
          routeCount: 0,
          manifest: { routes: [], layouts: [], errors: [], notFounds: [] },
          writtenFiles: [],
          unchangedFiles: [],
          removedFiles: [],
        });
      },
    });
    expect(sliceExit).toBe(0);
    expect(typegenCalls[0]).toBe(path.resolve('dev'));

    // PORT env validation mentions PORT (not --port)
    const prevPort = process.env['PORT'];
    process.env['PORT'] = 'not-a-port';
    try {
      const portBuf = createBufferedIO();
      const portExit = await runCli(['start'], portBuf.io, {
        loadFrankenKitConfig: (root) =>
          Promise.resolve({
            root,
            routesDirAbsolute: path.join(root, 'app/routes'),
            config: { routesDir: 'app/routes', outDir: 'dist', ssr: true },
          }),
      });
      expect(portExit).toBe(1);
      expect(portBuf.err.join('')).toContain('Invalid PORT value');
    } finally {
      if (prevPort === undefined) {
        delete process.env['PORT'];
      } else {
        process.env['PORT'] = prevPort;
      }
    }

    // Package manager detection via npm_config_user_agent
    const prevAgent = process.env['npm_config_user_agent'];
    const pmDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-cli-pm-'));
    tempDirs.push(pmDir);
    process.env['npm_config_user_agent'] = 'npm/10.9.0 node/v22.12.0';
    try {
      const createBuf = createBufferedIO();
      const createExit = await runCli(['create', path.join(pmDir, 'my-npm-app')], createBuf.io);
      expect(createExit).toBe(0);
      const output = createBuf.out.join('');
      expect(output).toContain('npm install');
      expect(output).toContain('npm run dev');
    } finally {
      if (prevAgent === undefined) {
        delete process.env['npm_config_user_agent'];
      } else {
        process.env['npm_config_user_agent'] = prevAgent;
      }
    }
  });
});
