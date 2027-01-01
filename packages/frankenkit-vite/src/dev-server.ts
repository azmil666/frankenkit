import { realpathSync } from 'node:fs';
import path from 'node:path';
import { FrankenKitError } from '@frankenkit/core';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import {
  findConfigFile,
  loadFrankenKitConfig,
  VITE_CONFIG_FILES,
  type LoadedFrankenKitConfig,
} from './config.js';
import { frankenkit } from './plugin.js';

const DEFAULT_CONFIG_DEBOUNCE_MS = 50;

/**
 * Options for starting the FrankenKit development server.
 */
export interface StartDevServerOptions {
  readonly root?: string;
  readonly host?: string;
  readonly port?: number;
  readonly handleSignals?: boolean;
  readonly configDebounceMs?: number;
  readonly log?: (message: string) => void;
  readonly logError?: (message: string) => void;
}

/**
 * Running FrankenKit development server handle.
 */
export interface FrankenKitDevServer {
  readonly root: string;
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly requestedPort: number;
  readonly viteServer: ViteDevServer;
  close(): Promise<void>;
}

interface ActiveViteInstance {
  readonly viteServer: ViteDevServer;
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly requestedPort: number;
  waitForWatcherReady(): Promise<void>;
}

async function createAndListenViteServer(
  root: string,
  loaded: LoadedFrankenKitConfig,
  hostOverride: string | undefined,
  portOverride: number | undefined,
  closeSignal: AbortSignal,
  onConfigureServer?: (server: ViteDevServer) => void,
): Promise<ActiveViteInstance> {
  const requestedHost = hostOverride ?? loaded.config.server.host;
  const requestedPort = portOverride ?? loaded.config.server.port;
  const existingViteConfig = await findConfigFile(root, VITE_CONFIG_FILES);

  let watcherReady = false;
  let serverClosed = false;
  let watcherInstance: ViteDevServer['watcher'] | undefined;
  let resolveReady: (() => void) | undefined;
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  let onReadyRef: (() => void) | undefined;

  const cleanupReadyListener = (): void => {
    if (watcherInstance && onReadyRef) {
      watcherInstance.off('ready', onReadyRef);
      onReadyRef = undefined;
    }
  };

  // Register before Vite's initial Chokidar scan finishes (`configureServer` runs
  // synchronously in the same tick as `chokidar.watch(...)`, before `nextTick` ready).
  const watcherReadyPlugin: Plugin = {
    name: 'frankenkit:watcher-ready',
    enforce: 'pre',
    configureServer(server) {
      watcherInstance = server.watcher;
      if (server.config.server.watch === null || serverClosed) {
        watcherReady = true;
        resolveReady?.();
        return;
      }
      onReadyRef = (): void => {
        watcherReady = true;
        cleanupReadyListener();
        resolveReady?.();
      };
      server.watcher.once('ready', onReadyRef);
      onConfigureServer?.(server);
    },
    closeServer() {
      serverClosed = true;
      cleanupReadyListener();
      resolveReady?.();
    },
  };

  let viteServer: ViteDevServer;
  try {
    viteServer = await createServer({
      root,
      plugins: existingViteConfig
        ? [watcherReadyPlugin]
        : [watcherReadyPlugin, frankenkit({ config: loaded.config })],
      server: {
        host: requestedHost,
        port: requestedPort,
        strictPort: false,
      },
    });
    await viteServer.listen();
  } catch (error: unknown) {
    cleanupReadyListener();
    resolveReady?.();
    const message = error instanceof Error ? error.message : String(error);
    throw new FrankenKitError(
      `Failed to start FrankenKit development server in "${root}": ${message}`,
      {
        code: 'FRANKENKIT_DEV_START_ERROR',
        statusCode: 500,
        cause: error,
      },
    );
  }

  const localUrl =
    viteServer.resolvedUrls?.local[0] ?? `http://${requestedHost}:${String(requestedPort)}/`;
  const parsedUrl = new URL(localUrl);
  const boundPort = parsedUrl.port ? Number(parsedUrl.port) : requestedPort;

  const waitForWatcherReady = async (): Promise<void> => {
    if (watcherReady || serverClosed || closeSignal.aborted) {
      return;
    }
    let onAbort: (() => void) | undefined;
    try {
      await Promise.race([
        readyPromise,
        new Promise<void>((resolve) => {
          onAbort = (): void => {
            resolve();
          };
          closeSignal.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } finally {
      if (onAbort) {
        closeSignal.removeEventListener('abort', onAbort);
      }
      cleanupReadyListener();
    }
  };

  return {
    viteServer,
    url: localUrl,
    host: requestedHost,
    port: boundPort,
    requestedPort,
    waitForWatcherReady,
  };
}

function normalizeComparablePath(filePath: string): string {
  let resolved: string;
  try {
    resolved = realpathSync.native(filePath);
  } catch {
    resolved = path.resolve(filePath);
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isAlreadyWatchedByVite(
  viteServer: ViteDevServer,
  configFile: string | undefined,
): boolean {
  if (!configFile) {
    return false;
  }
  const resolvedConfigFile = normalizeComparablePath(configFile);
  return viteServer.config.configFileDependencies.some(
    (dep) => normalizeComparablePath(dep) === resolvedConfigFile,
  );
}

/**
 * Starts the FrankenKit development server backed by Vite 8.
 */
export async function startDevServer(
  options?: StartDevServerOptions,
): Promise<FrankenKitDevServer> {
  const startTime = performance.now();
  const root = path.resolve(options?.root ?? process.cwd());
  const debounceMs = options?.configDebounceMs ?? DEFAULT_CONFIG_DEBOUNCE_MS;
  const log = options?.log ?? ((msg: string) => process.stdout.write(`${msg}\n`));
  const logError = options?.logError ?? ((msg: string) => process.stderr.write(`${msg}\n`));

  const closeController = new AbortController();
  const initialLoaded = await loadFrankenKitConfig(root);
  let active = await createAndListenViteServer(
    root,
    initialLoaded,
    options?.host,
    options?.port,
    closeController.signal,
    (server) => {
      attachConfigWatcher(server, initialLoaded.configFile);
    },
  );

  const elapsedMs = Math.round(performance.now() - startTime);
  if (active.port !== active.requestedPort) {
    log(
      `Port ${String(active.requestedPort)} is in use, falling back to port ${String(active.port)}.`,
    );
  }
  log(`FrankenKit dev server ready in ${String(elapsedMs)}ms -> ${active.url}`);

  const state: {
    closed: boolean;
    isReloading: boolean;
    pendingReload: boolean;
  } = {
    closed: false,
    isReloading: false,
    pendingReload: false,
  };
  const isClosed = (): boolean => state.closed;
  const hasPendingReload = (): boolean => state.pendingReload;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let inFlightReload: Promise<void> | undefined;

  async function performSingleReload(): Promise<void> {
    if (isClosed()) {
      return;
    }

    let nextLoaded: LoadedFrankenKitConfig;
    try {
      nextLoaded = await loadFrankenKitConfig(root);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logError(`Config reload error: ${message}`);
      return;
    }

    if (isClosed()) {
      return;
    }

    const previousServer = active.viteServer;
    try {
      await previousServer.close();
      if (isClosed()) {
        return;
      }
      active = await createAndListenViteServer(
        root,
        nextLoaded,
        options?.host,
        options?.port,
        closeController.signal,
        (server) => {
          attachConfigWatcher(server, nextLoaded.configFile);
        },
      );
      await active.waitForWatcherReady();
      log(`Reloaded FrankenKit dev server -> ${active.url}`);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logError(`Config reload error: ${message}`);
    }
  }

  async function drainReloads(): Promise<void> {
    if (state.isReloading || isClosed()) {
      return;
    }
    state.isReloading = true;
    try {
      do {
        state.pendingReload = false;
        await performSingleReload();
      } while (hasPendingReload() && !isClosed());
    } finally {
      state.isReloading = false;
    }
  }

  function scheduleReload(): void {
    if (state.closed) {
      return;
    }
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      if (state.closed) {
        return;
      }
      if (state.isReloading) {
        state.pendingReload = true;
        return;
      }
      inFlightReload = drainReloads().finally(() => {
        inFlightReload = undefined;
      });
    }, debounceMs);
  }

  function attachConfigWatcher(viteServer: ViteDevServer, configFile: string | undefined): void {
    if (!configFile || isAlreadyWatchedByVite(viteServer, configFile)) {
      return;
    }
    const watchedConfigFile = path.resolve(configFile);
    viteServer.watcher.add(watchedConfigFile);
    viteServer.watcher.on('change', (changedPath) => {
      if (path.resolve(changedPath) !== watchedConfigFile) {
        return;
      }
      scheduleReload();
    });
  }

  await active.waitForWatcherReady();

  const onSignal = (): void => {
    void close().finally(() => {
      process.exit(0);
    });
  };

  if (options?.handleSignals !== false) {
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
  }

  async function close(): Promise<void> {
    if (state.closed) {
      return;
    }
    state.closed = true;
    closeController.abort();
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);

    if (inFlightReload) {
      await inFlightReload;
    }
    await active.viteServer.close();
  }

  return {
    root,
    get url(): string {
      return active.url;
    },
    get host(): string {
      return active.host;
    },
    get port(): number {
      return active.port;
    },
    get requestedPort(): number {
      return active.requestedPort;
    },
    get viteServer(): ViteDevServer {
      return active.viteServer;
    },
    close,
  };
}
