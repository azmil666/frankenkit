import { access } from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { pathToFileURL } from 'node:url';
import {
  FrankenKitError,
  resolveSecurityConfig,
  type FrankenKitSecurityConfig,
} from '@frankenkit/core';
import {
  createFrankenKitHandler,
  type FrankenKitServerBuild,
  type FrankenKitServerMode,
} from '@frankenkit/server';
import { nodeRequestToFetchRequest } from './request.js';
import { sendFetchResponse } from './response.js';
import { tryServeStaticAsset } from './static.js';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5000;

/**
 * Options for starting the FrankenKit Node.js production SSR server.
 */
export interface StartNodeServerOptions {
  readonly root?: string;
  readonly outDir?: string;
  readonly clientDir?: string;
  readonly serverEntry?: string;
  readonly host?: string;
  readonly port?: number;
  readonly shutdownTimeoutMs?: number;
  readonly keepAliveTimeoutMs?: number;
  readonly handleSignals?: boolean;
  readonly security?: FrankenKitSecurityConfig | undefined;
  readonly mode?: FrankenKitServerMode | undefined;
  readonly log?: (message: string) => void;
  readonly logError?: (message: string) => void;
}

/**
 * Running FrankenKit Node.js production server handle.
 */
export interface FrankenKitNodeServer {
  readonly root: string;
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly server: http.Server;
  close(): Promise<void>;
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function isFrankenKitServerBuild(value: unknown): value is FrankenKitServerBuild {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate['base'] === 'string' &&
    typeof candidate['manifest'] === 'object' &&
    candidate['manifest'] !== null &&
    typeof candidate['modules'] === 'object' &&
    candidate['modules'] !== null &&
    typeof candidate['clientManifest'] === 'object' &&
    candidate['clientManifest'] !== null
  );
}

/**
 * Loads a FrankenKit Phase 5.3 SSR production build and starts a Node.js HTTP server
 * serving client assets and delegating application requests to `@frankenkit/server`.
 */
export async function startNodeServer(
  options?: StartNodeServerOptions,
): Promise<FrankenKitNodeServer> {
  const root = path.resolve(options?.root ?? process.cwd());
  const outDir = options?.outDir ?? 'dist';
  const outDirAbsolute = path.resolve(root, outDir);
  const clientDirAbsolute = path.resolve(
    root,
    options?.clientDir ?? path.join(outDirAbsolute, 'client'),
  );
  const serverEntryAbsolute = path.resolve(
    root,
    options?.serverEntry ?? path.join(outDirAbsolute, 'server', 'index.js'),
  );

  const host = options?.host ?? DEFAULT_HOST;
  const requestedPort = options?.port ?? DEFAULT_PORT;
  const shutdownTimeoutMs = options?.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  if (
    typeof shutdownTimeoutMs !== 'number' ||
    !Number.isFinite(shutdownTimeoutMs) ||
    shutdownTimeoutMs < 0
  ) {
    throw new FrankenKitError(
      `Invalid shutdownTimeoutMs (${String(shutdownTimeoutMs)}): expected a finite non-negative number.`,
      { code: 'FRANKENKIT_INVALID_CONFIG', statusCode: 400 },
    );
  }
  const keepAliveTimeoutMs = options?.keepAliveTimeoutMs;
  if (
    keepAliveTimeoutMs !== undefined &&
    (typeof keepAliveTimeoutMs !== 'number' ||
      !Number.isFinite(keepAliveTimeoutMs) ||
      keepAliveTimeoutMs < 0)
  ) {
    throw new FrankenKitError(
      `Invalid keepAliveTimeoutMs (${String(keepAliveTimeoutMs)}): expected a finite non-negative number.`,
      { code: 'FRANKENKIT_INVALID_CONFIG', statusCode: 400 },
    );
  }
  const log = options?.log ?? ((msg: string) => process.stdout.write(`${msg}\n`));
  const logError = options?.logError ?? ((msg: string) => process.stderr.write(`${msg}\n`));

  if (!(await pathExists(serverEntryAbsolute))) {
    throw new FrankenKitError(
      `SSR server entry not found at "${serverEntryAbsolute}". Run "frankenkit build" with ssr: true first.`,
      { code: 'FRANKENKIT_MISSING_SERVER_BUILD', statusCode: 500 },
    );
  }

  if (!(await pathExists(clientDirAbsolute))) {
    throw new FrankenKitError(
      `Client build directory not found at "${clientDirAbsolute}". Run "frankenkit build" with ssr: true first.`,
      { code: 'FRANKENKIT_MISSING_CLIENT_BUILD', statusCode: 500 },
    );
  }

  let serverBuild: FrankenKitServerBuild;
  try {
    const imported = (await import(pathToFileURL(serverEntryAbsolute).href)) as {
      default?: unknown;
    };
    if (!isFrankenKitServerBuild(imported.default)) {
      throw new Error('Default export does not match FrankenKitServerBuild.');
    }
    serverBuild = imported.default;
  } catch (error: unknown) {
    if (error instanceof FrankenKitError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new FrankenKitError(
      `Failed to load SSR server entry "${serverEntryAbsolute}": ${message}`,
      {
        code: 'FRANKENKIT_SERVER_ENTRY_ERROR',
        statusCode: 500,
        cause: error,
      },
    );
  }

  const effectiveSecurity = resolveSecurityConfig(serverBuild.security, options?.security);
  const handler = createFrankenKitHandler(serverBuild, {
    security: effectiveSecurity,
    ...(options?.mode !== undefined ? { mode: options.mode } : {}),
  });
  let isShuttingDown = false;

  const requestListener = (req: IncomingMessage, res: ServerResponse): void => {
    void (async () => {
      if (isShuttingDown) {
        res.statusCode = 503;
        res.setHeader('connection', 'close');
        res.end('Server is shutting down');
        return;
      }

      let cleanupRequest: (() => void) | undefined;
      try {
        const servedStatic = await tryServeStaticAsset({
          clientDirAbsolute,
          base: serverBuild.base,
          req,
          res,
        });
        if (servedStatic) {
          return;
        }

        const converted = nodeRequestToFetchRequest(req, res, { security: effectiveSecurity });
        cleanupRequest = converted.cleanup;
        const response = await handler(converted.request);
        await sendFetchResponse(response, req, res);
      } catch (error: unknown) {
        if (error instanceof FrankenKitError && error.statusCode === 400) {
          if (!res.headersSent && !res.writableEnded) {
            res.statusCode = 400;
            res.setHeader('content-type', 'text/plain; charset=utf-8');
            res.end(error.message);
          }
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        logError(`[frankenkit] Request error: ${message}`);
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.statusCode = 500;
          res.setHeader('content-type', 'text/plain; charset=utf-8');
          res.end('Internal Server Error');
        } else if (!res.writableEnded && !res.destroyed) {
          res.destroy();
        }
      } finally {
        cleanupRequest?.();
      }
    })();
  };

  const server = http.createServer(requestListener);
  if (keepAliveTimeoutMs !== undefined) {
    server.keepAliveTimeout = keepAliveTimeoutMs;
    server.headersTimeout = Math.max(server.headersTimeout, keepAliveTimeoutMs + 1000);
  }
  const upgradedSockets = new Set<Duplex>();
  let isTrackerInstalled = false;
  let isUpdatingTracker = false;
  let cleanupScheduled = false;

  const onUpgrade = (_req: IncomingMessage, socket: Duplex): void => {
    upgradedSockets.add(socket);
    socket.once('close', () => {
      upgradedSockets.delete(socket);
    });
  };

  const onNewListener = (eventName: string | symbol): void => {
    if (eventName !== 'upgrade' || isUpdatingTracker || isTrackerInstalled) {
      return;
    }
    isUpdatingTracker = true;
    try {
      server.on('upgrade', onUpgrade);
      isTrackerInstalled = true;
    } finally {
      isUpdatingTracker = false;
    }
  };

  const onRemoveListener = (eventName: string | symbol): void => {
    if (eventName !== 'upgrade' || isUpdatingTracker || !isTrackerInstalled || cleanupScheduled) {
      return;
    }
    cleanupScheduled = true;
    queueMicrotask(() => {
      cleanupScheduled = false;
      if (!isTrackerInstalled) {
        return;
      }
      const upgradeListeners = server.rawListeners('upgrade');
      if (upgradeListeners.length === 1 && upgradeListeners[0] === onUpgrade) {
        isUpdatingTracker = true;
        try {
          server.off('upgrade', onUpgrade);
          isTrackerInstalled = false;
        } finally {
          isUpdatingTracker = false;
        }
      }
    });
  };

  server.on('newListener', onNewListener);
  server.on('removeListener', onRemoveListener);

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      server.off('listening', onListening);
      reject(
        new FrankenKitError(
          `Failed to start FrankenKit Node server on ${host}:${String(requestedPort)}: ${err.message}`,
          { code: 'FRANKENKIT_NODE_START_ERROR', statusCode: 500, cause: err },
        ),
      );
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(requestedPort, host);
  });

  const address = server.address();
  const boundPort = address !== null && typeof address === 'object' ? address.port : requestedPort;
  const formattedHost = host.includes(':') ? `[${host}]` : host;
  const url = `http://${formattedHost}:${String(boundPort)}/`;

  let closePromise: Promise<void> | undefined;

  const close = (): Promise<void> => {
    if (closePromise) {
      return closePromise;
    }
    isShuttingDown = true;

    closePromise = new Promise<void>((resolve) => {
      if (options?.handleSignals) {
        process.off('SIGINT', onSignal);
        process.off('SIGTERM', onSignal);
      }

      const timer = setTimeout(() => {
        server.closeAllConnections();
        for (const socket of upgradedSockets) {
          if (!socket.destroyed) {
            socket.destroy();
          }
        }
        upgradedSockets.clear();
      }, shutdownTimeoutMs);
      timer.unref();

      server.close(() => {
        clearTimeout(timer);
        server.off('newListener', onNewListener);
        server.off('removeListener', onRemoveListener);
        if (isTrackerInstalled) {
          isUpdatingTracker = true;
          try {
            server.off('upgrade', onUpgrade);
            isTrackerInstalled = false;
          } finally {
            isUpdatingTracker = false;
          }
        }
        resolve();
      });
      server.closeIdleConnections();
    });

    return closePromise;
  };

  const onSignal = (): void => {
    void close();
  };

  if (options?.handleSignals) {
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
  }

  log(`FrankenKit production server listening -> ${url}`);

  return {
    root,
    url,
    host,
    port: boundPort,
    server,
    close,
  };
}
