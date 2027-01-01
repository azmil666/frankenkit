import {
  cp,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  frankenkit,
  loadFrankenKitConfig,
  startDevServer,
  type FrankenKitDevServer,
} from './index.js';
import { linkIsolatedNodeModules } from './test-utils.js';

const tempDirs: string[] = [];
const activeServers: FrankenKitDevServer[] = [];

async function makeTempDir(prefix = 'frankenkit-vite-test-'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => {
          reject(new Error('Failed to allocate ephemeral port.'));
        });
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function createLogWaiter(): {
  log: (msg: string) => void;
  logs: string[];
  waitFor: (substring: string, timeoutMs?: number) => Promise<string>;
} {
  const logs: string[] = [];
  const waiters: Array<{
    substring: string;
    resolve: (msg: string) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  const log = (msg: string): void => {
    logs.push(msg);
    for (let i = waiters.length - 1; i >= 0; i--) {
      const waiter = waiters[i];
      if (waiter && msg.includes(waiter.substring)) {
        clearTimeout(waiter.timer);
        waiters.splice(i, 1);
        waiter.resolve(msg);
      }
    }
  };

  const waitFor = (substring: string, timeoutMs = 8000): Promise<string> => {
    const existing = logs.find((m) => m.includes(substring));
    if (existing !== undefined) {
      return Promise.resolve(existing);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.resolve === resolve);
        if (idx !== -1) {
          waiters.splice(idx, 1);
        }
        reject(
          new Error(
            `Timed out waiting for log containing "${substring}". Logs:\n${logs.join('\n')}`,
          ),
        );
      }, timeoutMs);
      waiters.push({ substring, resolve, timer });
    });
  };

  return { log, logs, waitFor };
}

async function copyExampleApp(prefix: string): Promise<string> {
  const appDir = await makeTempDir(prefix);
  const exampleDir = path.resolve(import.meta.dirname, '../../../examples/basic');
  await cp(exampleDir, appDir, {
    recursive: true,
    filter: (src) => !src.includes('node_modules') && !src.includes('dist'),
  });
  await linkIsolatedNodeModules(
    path.join(exampleDir, 'node_modules'),
    path.join(appDir, 'node_modules'),
  );
  return appDir;
}

function waitForHmrUpdate(
  wsUrl: string,
  expectedPathFragment: string,
  triggerChange: () => Promise<void>,
): Promise<{ type: string; updates: Array<{ type: string; path: string }> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, 'vite-hmr');
    const timeout = setTimeout(() => {
      ws.close();
      reject(new Error(`Timed out waiting for HMR update for "${expectedPathFragment}".`));
    }, 8000);

    ws.addEventListener('open', () => {
      void triggerChange().catch((error: unknown) => {
        clearTimeout(timeout);
        ws.close();
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });

    ws.addEventListener('message', (event) => {
      const raw = typeof event.data === 'string' ? event.data : String(event.data);
      const payload = JSON.parse(raw) as {
        type?: string;
        updates?: Array<{ type: string; path: string }>;
      };
      if (
        payload.type === 'update' &&
        Array.isArray(payload.updates) &&
        payload.updates.some((u) => u.path.includes(expectedPathFragment))
      ) {
        clearTimeout(timeout);
        ws.close();
        resolve({ type: payload.type, updates: payload.updates });
      }
    });

    ws.addEventListener('error', () => {
      clearTimeout(timeout);
      ws.close();
      reject(new Error('WebSocket error during HMR test.'));
    });
  });
}

async function waitForDepsOptimizer(devServer: FrankenKitDevServer): Promise<void> {
  const depsOptimizer = devServer.viteServer.environments['client'].depsOptimizer;
  if (!depsOptimizer) {
    return;
  }
  await depsOptimizer.scanProcessing;
  const discovered = Object.values(depsOptimizer.metadata.discovered);
  const pending = discovered
    .map((dep) => dep.processing)
    .filter((p): p is Promise<void> => p !== undefined);
  if (pending.length > 0) {
    await Promise.allSettled(pending);
  }
}

afterEach(async () => {
  await Promise.all(
    activeServers.splice(0).map(async (s) => {
      await waitForDepsOptimizer(s);
      await s.close();
    }),
  );
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })),
  );
});

describe('@frankenkit/vite', () => {
  it('returns foundational and React plugins by default, and supports react: false', () => {
    const withReact = frankenkit({ config: { outDir: 'dist/custom' } });
    expect(withReact.length).toBeGreaterThan(1);
    expect(withReact[0]?.name).toBe('frankenkit:foundation');
    expect(withReact.some((p) => p.name.includes('react'))).toBe(true);

    const withoutReact = frankenkit({ react: false });
    expect(withoutReact).toHaveLength(4);
    expect(withoutReact[0]?.name).toBe('frankenkit:foundation');
    expect(withoutReact[1]?.name).toBe('frankenkit:routes');
    expect(withoutReact[2]?.name).toBe('frankenkit:boundaries');
    expect(withoutReact[3]?.name).toBe('frankenkit:route-strip');
  });

  it('loads defaults when frankenkit.config.* is absent and resolves paths against root', async () => {
    const dir = await makeTempDir();
    const loaded = await loadFrankenKitConfig(dir);

    expect(loaded.configFile).toBeUndefined();
    expect(loaded.config).toEqual({
      routesDir: 'app/routes',
      outDir: 'dist',
      base: '/',
      ssr: false,
      server: { host: 'localhost', port: 3000 },
      build: {
        sourcemap: false,
        minify: true,
        emptyOutDir: undefined,
        manifest: false,
      },
      security: {
        maxBodyBytes: 1_048_576,
        csrf: {
          enabled: true,
          allowedOrigins: [],
        },
        origin: undefined,
        trustProxy: false,
      },
    });
    expect(loaded.routesDirAbsolute).toBe(path.join(dir, 'app/routes'));
    expect(loaded.outDirAbsolute).toBe(path.join(dir, 'dist'));
  });

  it('loads and validates frankenkit.config.ts and rejects invalid config', async () => {
    const validDir = await makeTempDir();
    await writeFile(
      path.join(validDir, 'frankenkit.config.ts'),
      `export default { routesDir: 'src/routes', server: { host: '127.0.0.1', port: 4123 } };\n`,
      'utf8',
    );
    const loaded = await loadFrankenKitConfig(validDir);
    expect(loaded.config.routesDir).toBe('src/routes');
    expect(loaded.config.server).toEqual({ host: '127.0.0.1', port: 4123 });
    expect(loaded.routesDirAbsolute).toBe(path.join(validDir, 'src/routes'));

    const invalidDir = await makeTempDir();
    await writeFile(
      path.join(invalidDir, 'frankenkit.config.ts'),
      `export default { server: { port: 99999 } };\n`,
      'utf8',
    );
    await expect(loadFrankenKitConfig(invalidDir)).rejects.toThrow(
      '"server.port" must be an integer',
    );
  });

  it('starts dev server, handles port fallback, serves React Refresh & CSS, and supports HMR', async () => {
    const appDir = await copyExampleApp('frankenkit-hmr-app-');

    // Occupy a port to verify port fallback
    const occupiedPort = await getFreePort();
    const blocker = createNetServer();
    await new Promise<void>((resolve) => {
      blocker.listen(occupiedPort, 'localhost', () => {
        resolve();
      });
    });

    try {
      const logs: string[] = [];
      const devServer = await startDevServer({
        root: appDir,
        host: 'localhost',
        port: occupiedPort,
        handleSignals: false,
        log: (msg) => logs.push(msg),
        logError: (msg) => logs.push(msg),
      });
      activeServers.push(devServer);

      expect(devServer.requestedPort).toBe(occupiedPort);
      expect(devServer.port).not.toBe(occupiedPort);
      expect(logs.some((l) => l.includes('falling back to port'))).toBe(true);

      // Verify index HTML and React Refresh preamble
      const htmlRes = await fetch(devServer.url);
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain('/@react-refresh');
      expect(html).toContain('/src/main.tsx');

      // Load app/routes/index.tsx and index.css into Vite's module graph
      const appRes = await fetch(`${devServer.url}app/routes/index.tsx`);
      expect(appRes.status).toBe(200);
      const appCode = await appRes.text();
      expect(appCode).toContain('$RefreshReg$');

      const cssRes = await fetch(`${devServer.url}src/index.css`);
      expect(cssRes.status).toBe(200);

      const wsUrl = devServer.url.replace(/^http/, 'ws');

      // Trigger React Fast Refresh HMR by updating app/routes/index.tsx
      const appPath = path.join(appDir, 'app/routes/index.tsx');
      const originalApp = await readFile(appPath, 'utf8');
      const reactHmr = await waitForHmrUpdate(wsUrl, '/app/routes/index.tsx', async () => {
        await writeFile(
          appPath,
          originalApp.replace('FrankenKit Basic Example', 'FrankenKit HMR Updated'),
          'utf8',
        );
      });
      expect(reactHmr.type).toBe('update');
      expect(reactHmr.updates.some((u) => u.type === 'js-update')).toBe(true);

      const updatedAppRes = await fetch(`${devServer.url}app/routes/index.tsx`);
      expect(await updatedAppRes.text()).toContain('FrankenKit HMR Updated');

      // Trigger CSS HMR by updating src/index.css
      const cssPath = path.join(appDir, 'src/index.css');
      const originalCss = await readFile(cssPath, 'utf8');
      const cssHmr = await waitForHmrUpdate(wsUrl, '/src/index.css', async () => {
        await writeFile(cssPath, `${originalCss}\nh1 { color: #2563eb; }\n`, 'utf8');
      });
      expect(cssHmr.type).toBe('update');

      const updatedCssRes = await fetch(`${devServer.url}src/index.css`);
      expect(await updatedCssRes.text()).toContain('#2563eb');
    } finally {
      await new Promise<void>((resolve) => {
        blocker.close(() => {
          resolve();
        });
      });
    }
  });

  it('Scenario A: reloads updated frankenkit.config.ts when no vite.config.* exists and closes old server', async () => {
    const appDir = await copyExampleApp('frankenkit-reload-no-vite-');
    await unlink(path.join(appDir, 'vite.config.ts'));

    const port1 = await getFreePort();
    const port2 = await getFreePort();
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { routesDir: 'app/routes', outDir: 'dist', server: { host: '127.0.0.1', port: ${String(port1)} } };\n`,
      'utf8',
    );

    const logger = createLogWaiter();
    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      configDebounceMs: 30,
      log: logger.log,
      logError: logger.log,
    });
    activeServers.push(devServer);

    expect(devServer.port).toBe(port1);
    const initialRes = await fetch(devServer.url);
    expect(initialRes.status).toBe(200);

    const oldViteServer = devServer.viteServer;
    // Wait for initial Rolldown dep pre-bundling to finish before reload calls
    // previousServer.close(), because Vite 8's cancel() removes deps_temp_* synchronously
    // while Rolldown may still be writing react-dom_client.js on Windows.
    await waitForDepsOptimizer(devServer);
    const reloadPromise = logger.waitFor('Reloaded FrankenKit dev server ->');

    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { routesDir: 'app/routes', outDir: 'dist', server: { host: '127.0.0.1', port: ${String(port2)} } };\n`,
      'utf8',
    );

    await reloadPromise;

    expect(devServer.port).toBe(port2);
    expect(devServer.viteServer).not.toBe(oldViteServer);
    expect(oldViteServer.httpServer?.listening).toBe(false);

    const reloadedRes = await fetch(devServer.url);
    expect(reloadedRes.status).toBe(200);
  });

  it('Scenario B: avoids duplicate restarts when vite.config.ts imports frankenkit.config.ts', async () => {
    const appDir = await copyExampleApp('frankenkit-reload-with-vite-');
    const port1 = await getFreePort();
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';\nexport default defineConfig({ routesDir: 'app/routes', outDir: 'dist', server: { host: '127.0.0.1', port: ${String(port1)} } });\n`,
      'utf8',
    );

    const logger = createLogWaiter();
    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      configDebounceMs: 30,
      log: logger.log,
      logError: logger.log,
    });
    activeServers.push(devServer);

    let restartCount = 0;
    let resolveRestart: (() => void) | undefined;
    const restartObserved = new Promise<void>((resolve) => {
      resolveRestart = resolve;
    });
    const originalRestart = devServer.viteServer.restart.bind(devServer.viteServer);
    vi.spyOn(devServer.viteServer, 'restart').mockImplementation(async (forceOptimize) => {
      restartCount += 1;
      await originalRestart(forceOptimize);
      resolveRestart?.();
    });

    const configPath = path.join(appDir, 'frankenkit.config.ts');
    const tempConfigPath = path.join(appDir, 'frankenkit.config.ts.tmp');
    await writeFile(
      tempConfigPath,
      `import { defineConfig } from '@frankenkit/core';\nexport default defineConfig({ routesDir: 'app/custom', outDir: 'dist', server: { host: '127.0.0.1', port: ${String(port1)} } });\n`,
      'utf8',
    );
    await rename(tempConfigPath, configPath);

    await restartObserved;
    const comparableConfig =
      process.platform === 'win32'
        ? (await realpath(configPath)).toLowerCase()
        : await realpath(configPath);
    const deps = await Promise.all(
      devServer.viteServer.config.configFileDependencies.map(async (dep) => {
        try {
          const resolved = await realpath(dep);
          return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
        } catch {
          const fallback = path.resolve(dep);
          return process.platform === 'win32' ? fallback.toLowerCase() : fallback;
        }
      }),
    );
    expect(deps).toContain(comparableConfig);
    expect(restartCount).toBe(1);
    expect(logger.logs.filter((l) => l.includes('Reloaded FrankenKit dev server'))).toHaveLength(0);
  }, 10_000);

  it('Scenario C: debounces and serializes rapid config edits to apply the final config', async () => {
    const appDir = await copyExampleApp('frankenkit-reload-rapid-');
    await unlink(path.join(appDir, 'vite.config.ts'));

    const port1 = await getFreePort();
    const port2 = await getFreePort();
    const port3 = await getFreePort();
    const port4 = await getFreePort();
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { server: { host: '127.0.0.1', port: ${String(port1)} } };\n`,
      'utf8',
    );

    const logger = createLogWaiter();
    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      configDebounceMs: 60,
      log: logger.log,
      logError: logger.log,
    });
    activeServers.push(devServer);

    await waitForDepsOptimizer(devServer);
    const reloadPromise = logger.waitFor('Reloaded FrankenKit dev server ->');

    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { server: { host: '127.0.0.1', port: ${String(port2)} } };\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { server: { host: '127.0.0.1', port: ${String(port3)} } };\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { server: { host: '127.0.0.1', port: ${String(port4)} } };\n`,
      'utf8',
    );

    await reloadPromise;
    expect(devServer.port).toBe(port4);
    expect(logger.logs.filter((l) => l.includes('Reloaded FrankenKit dev server'))).toHaveLength(1);
    expect((await fetch(devServer.url)).status).toBe(200);
  });

  it('Scenario D: preserves working server on invalid config edit and recovers on valid edit', async () => {
    const appDir = await copyExampleApp('frankenkit-reload-invalid-');
    await unlink(path.join(appDir, 'vite.config.ts'));

    const port1 = await getFreePort();
    const port2 = await getFreePort();
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { server: { host: '127.0.0.1', port: ${String(port1)} } };\n`,
      'utf8',
    );

    const logger = createLogWaiter();
    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      configDebounceMs: 30,
      log: logger.log,
      logError: logger.log,
    });
    activeServers.push(devServer);

    const errorPromise = logger.waitFor('Config reload error:');
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { server: { port: 99999 } };\n`,
      'utf8',
    );
    await errorPromise;

    // Last working server remains alive and serving
    expect(devServer.port).toBe(port1);
    expect((await fetch(devServer.url)).status).toBe(200);

    // Recover with valid config
    await waitForDepsOptimizer(devServer);
    const reloadPromise = logger.waitFor('Reloaded FrankenKit dev server ->', 15_000);
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `export default { server: { host: '127.0.0.1', port: ${String(port2)} } };\n`,
      'utf8',
    );
    await reloadPromise;

    expect(devServer.port).toBe(port2);
    expect((await fetch(devServer.url)).status).toBe(200);
  }, 20_000);

  it('auto-loads frankenkit.config.ts when vite.config.ts calls frankenkit() without { config } while preserving buildProject({ ssr }) override', async () => {
    const appDir = await copyExampleApp('frankenkit-auto-config-');
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
    const frankenkitScope = path.join(appDir, 'node_modules', '@frankenkit');
    for (const pkg of ['server', 'react']) {
      await rm(path.join(frankenkitScope, pkg), { recursive: true, force: true });
      await symlink(
        path.join(repoRoot, `packages/frankenkit-${pkg}`),
        path.join(frankenkitScope, pkg),
        dirSymlinkType,
      );
    }
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';
export default defineConfig({
  ssr: true,
  base: '/sub/',
  server: { host: '127.0.0.1' },
});
`,
    );
    await writeFile(
      path.join(appDir, 'vite.config.ts'),
      `import { frankenkit } from '@frankenkit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [frankenkit()],
  optimizeDeps: { noDiscovery: true },
});
`,
    );

    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const ssrRes = await fetch(`http://${devServer.host}:${String(devServer.port)}/sub/`);
    expect(ssrRes.status).toBe(200);
    const ssrHtml = await ssrRes.text();
    expect(ssrHtml).toContain('__FRANKENKIT_DATA__');
    await devServer.close();

    const { buildProject } = await import('./build.js');
    const ssrBuild = await buildProject({ root: appDir, outDir: 'dist-ssr', logLevel: 'silent' });
    expect(ssrBuild.ssr).toBe(true);
    expect(ssrBuild.base).toBe('/sub/');

    const spaOverride = await buildProject({
      root: appDir,
      outDir: 'dist-spa',
      ssr: false,
      logLevel: 'silent',
    });
    expect(spaOverride.ssr).toBe(false);
    expect(spaOverride.base).toBe('/sub/');
  }, 20_000);
});
