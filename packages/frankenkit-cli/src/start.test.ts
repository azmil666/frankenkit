import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startNodeServer } from '@frankenkit/node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli, type CliIO } from './index.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'frankenkit-cli-start-test-'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createBufferIO(): {
  readonly io: CliIO;
  readonly getStdout: () => string;
  readonly getStderr: () => string;
} {
  let out = '';
  let err = '';
  return {
    io: {
      stdout: (text) => {
        out += text;
      },
      stderr: (text) => {
        err += text;
      },
    },
    getStdout: () => out,
    getStderr: () => err,
  };
}

afterEach(async () => {
  delete process.env['HOST'];
  delete process.env['PORT'];
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

describe('@frankenkit/cli start command', () => {
  it('shows start help and validates flags, precedence, and non-SSR rejection', async () => {
    const helpBuf = createBufferIO();
    expect(await runCli(['start', '--help'], helpBuf.io)).toBe(0);
    expect(helpBuf.getStdout()).toContain('Usage: frankenkit start [options]');
    expect(helpBuf.getStdout()).toContain('--out-dir');

    // Invalid port & empty host
    const badPort = createBufferIO();
    expect(await runCli(['start', '--port', '99999'], badPort.io)).toBe(1);
    expect(badPort.getStderr()).toContain('Invalid --port');

    const badHost = createBufferIO();
    expect(await runCli(['start', '--host', ''], badHost.io)).toBe(1);
    expect(badHost.getStderr()).toContain('Invalid --host');

    // Rejects non-SSR app
    const nonSsrBuf = createBufferIO();
    const nonSsrExit = await runCli(['start', '--root', '/tmp/project'], nonSsrBuf.io, {
      loadFrankenKitConfig: vi.fn().mockResolvedValue({
        root: '/tmp/project',
        routesDirAbsolute: '/tmp/project/app/routes',
        config: {
          routesDir: 'app/routes',
          outDir: 'dist',
          base: '/',
          ssr: false,
          server: { host: '127.0.0.1', port: 5173 },
          build: { sourcemap: false, minify: true, emptyOutDir: undefined, manifest: false },
        },
      }),
    });
    expect(nonSsrExit).toBe(1);
    expect(nonSsrBuf.getStderr()).toContain('requires "ssr: true"');

    // Precedence: CLI flags > env > config/defaults
    process.env['HOST'] = '0.0.0.0';
    process.env['PORT'] = '4500';
    const startMock = vi.fn().mockResolvedValue({});
    const okBuf = createBufferIO();
    const okExit = await runCli(
      [
        'start',
        '--root',
        '/tmp/ssr-app',
        '--host',
        '127.0.0.1',
        '--port',
        '4001',
        '--out-dir',
        'custom-out',
      ],
      okBuf.io,
      {
        loadFrankenKitConfig: vi.fn().mockResolvedValue({
          root: '/tmp/ssr-app',
          routesDirAbsolute: '/tmp/ssr-app/app/routes',
          config: {
            routesDir: 'app/routes',
            outDir: 'dist',
            base: '/',
            ssr: true,
            server: { host: '127.0.0.1', port: 5173 },
            build: { sourcemap: false, minify: true, emptyOutDir: undefined, manifest: false },
          },
        }),
        startNodeServer: startMock,
      },
    );
    expect(okExit).toBe(0);
    expect(startMock).toHaveBeenCalledWith(
      expect.objectContaining({
        root: '/tmp/ssr-app',
        outDir: 'custom-out',
        host: '127.0.0.1',
        port: 4001,
        handleSignals: true,
      }),
    );
  });

  it('runs real frankenkit build + frankenkit start end-to-end, serves SSR HTML and assets, and shuts down on SIGTERM', async () => {
    const appDir = await makeTempDir('frankenkit-cli-start-e2e-');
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
export default defineConfig({ ssr: true });
`,
    );
    await writeFile(
      path.join(appDir, 'src/main.tsx'),
      `import { hydrateFrankenKit } from '@frankenkit/react/client';
import routes from 'virtual:frankenkit/routes';
import './index.css';
hydrateFrankenKit({ manifest: routes.manifest, modules: routes.modules });
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `export default function Home() { return <h1>CLI Start SSR OK</h1>; }\n`,
    );

    const buildBuf = createBufferIO();
    expect(await runCli(['build', '--root', appDir], buildBuf.io)).toBe(0);

    const binPath = path.resolve(repoRoot, 'packages/frankenkit-cli/dist/bin.js');
    const child = spawn('node', [binPath, 'start', '--root', appDir, '--port', '43912'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const listeningUrl = await new Promise<string>((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(
          new Error(`Timed out waiting for frankenkit start. stdout=${stdout} stderr=${stderr}`),
        );
      }, 8000);

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
        const match = stdout.match(/->\s*(http:\/\/[^\s]+)/);
        if (match?.[1]) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`frankenkit start exited early (${String(code)}): ${stderr}`));
      });
    });

    const htmlRes = await fetch(listeningUrl);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('CLI Start SSR OK');

    const scriptMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
    expect(scriptMatch?.[1]).toBeDefined();
    const assetRes = await fetch(`${listeningUrl.replace(/\/$/, '')}${scriptMatch?.[1] ?? ''}`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('content-type')).toContain('application/javascript');

    if (process.platform === 'win32') {
      // Windows does not deliver POSIX SIGTERM to child processes; terminate the
      // child and verify the underlying Node server shutdown contract directly.
      await new Promise<void>((resolve) => {
        child.once('exit', () => {
          resolve();
        });
        child.kill();
      });
      const running = await startNodeServer({
        root: appDir,
        host: '127.0.0.1',
        port: 0,
        handleSignals: true,
      });
      const checkRes = await fetch(running.url);
      expect(checkRes.status).toBe(200);
      await running.close();
      await expect(fetch(running.url)).rejects.toThrow();
    } else {
      const exitCode = await new Promise<number | null>((resolve) => {
        child.once('exit', (code) => {
          resolve(code);
        });
        child.kill('SIGTERM');
      });
      expect(exitCode).toBe(0);
    }
  }, 15000);
});
