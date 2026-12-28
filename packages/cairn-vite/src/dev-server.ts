import path from 'node:path';
import { CairnError } from '@cairn/core';
import { createServer, type ViteDevServer } from 'vite';
import {
  findConfigFile,
  loadCairnConfig,
  VITE_CONFIG_FILES,
  type LoadedCairnConfig,
} from './config.js';
import { cairn } from './plugin.js';

const DEFAULT_CONFIG_DEBOUNCE_MS = 50;

/**
 * Options for starting the Cairn development server.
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
 * Running Cairn development server handle.
 */
export interface CairnDevServer {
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
}

async function createAndListenViteServer(
  root: string,
  loaded: LoadedCairnConfig,
  hostOverride: string | undefined,
  portOverride: number | undefined,
): Promise<ActiveViteInstance> {
  const requestedHost = hostOverride ?? loaded.config.server.host;
  const requestedPort = portOverride ?? loaded.config.server.port;
  const existingViteConfig = await findConfigFile(root, VITE_CONFIG_FILES);

  let viteServer: ViteDevServer;
  try {
    viteServer = await createServer({
      root,
      ...(existingViteConfig ? {} : { plugins: [cairn({ config: loaded.config })] }),
      server: {
        host: requestedHost,
        port: requestedPort,
        strictPort: false,
      },
    });
    await viteServer.listen();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CairnError(`Failed to start Cairn development server in "${root}": ${message}`, {
      code: 'CAIRN_DEV_START_ERROR',
      statusCode: 500,
      cause: error,
    });
  }

  const localUrl =
    viteServer.resolvedUrls?.local[0] ?? `http://${requestedHost}:${String(requestedPort)}/`;
  const parsedUrl = new URL(localUrl);
  const boundPort = parsedUrl.port ? Number(parsedUrl.port) : requestedPort;

  return {
    viteServer,
    url: localUrl,
    host: requestedHost,
    port: boundPort,
    requestedPort,
  };
}

function isAlreadyWatchedByVite(
  viteServer: ViteDevServer,
  configFile: string | undefined,
): boolean {
  if (!configFile) {
    return false;
  }
  const resolvedConfigFile = path.resolve(configFile);
  return viteServer.config.configFileDependencies.some(
    (dep) => path.resolve(dep) === resolvedConfigFile,
  );
}

/**
 * Starts the Cairn development server backed by Vite 8.
 */
export async function startDevServer(options?: StartDevServerOptions): Promise<CairnDevServer> {
  const startTime = performance.now();
  const root = path.resolve(options?.root ?? process.cwd());
  const debounceMs = options?.configDebounceMs ?? DEFAULT_CONFIG_DEBOUNCE_MS;
  const log = options?.log ?? ((msg: string) => process.stdout.write(`${msg}\n`));
  const logError = options?.logError ?? ((msg: string) => process.stderr.write(`${msg}\n`));

  const initialLoaded = await loadCairnConfig(root);
  let active = await createAndListenViteServer(root, initialLoaded, options?.host, options?.port);

  const elapsedMs = Math.round(performance.now() - startTime);
  if (active.port !== active.requestedPort) {
    log(
      `Port ${String(active.requestedPort)} is in use, falling back to port ${String(active.port)}.`,
    );
  }
  log(`Cairn dev server ready in ${String(elapsedMs)}ms -> ${active.url}`);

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

    let nextLoaded: LoadedCairnConfig;
    try {
      nextLoaded = await loadCairnConfig(root);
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
      active = await createAndListenViteServer(root, nextLoaded, options?.host, options?.port);
      attachConfigWatcher(active.viteServer, nextLoaded.configFile);
      log(`Reloaded Cairn dev server -> ${active.url}`);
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

  attachConfigWatcher(active.viteServer, initialLoaded.configFile);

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
