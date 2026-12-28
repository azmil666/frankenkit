import { access } from 'node:fs/promises';
import path from 'node:path';
import { resolveConfig, validateConfig, type CairnConfig } from '@cairn/core';
import type { RouteManifest } from '@cairn/router';
import { generateRouteTypes } from '@cairn/router/typegen';
import react, { type Options as ReactPluginOptions } from '@vitejs/plugin-react';
import type { Plugin, ViteDevServer } from 'vite';
import { assertSafeOutDir } from './config.js';
import {
  EMPTY_ROUTE_MANIFEST,
  generateVirtualRoutesModule,
  RESOLVED_VIRTUAL_ROUTES_ID,
  VIRTUAL_ROUTES_ID,
} from './virtual-routes.js';

const DEFAULT_ROUTE_DEBOUNCE_MS = 50;
const SUPPORTED_ROUTE_EXTENSIONS = new Set(['.tsx', '.ts', '.jsx', '.js']);
const SPECIAL_ROUTE_BASES = new Set(['_layout', '_error', '_not-found']);

/**
 * Options accepted by the `cairn()` Vite plugin.
 */
export interface CairnVitePluginOptions {
  readonly config?: CairnConfig;
  readonly react?: boolean | ReactPluginOptions;
}

async function directoryExists(dirPath: string): Promise<boolean> {
  try {
    await access(dirPath);
    return true;
  } catch {
    return false;
  }
}

function isInsideDirectory(candidatePath: string, targetDir: string): boolean {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedDir = path.resolve(targetDir);
  return (
    resolvedCandidate === resolvedDir || resolvedCandidate.startsWith(`${resolvedDir}${path.sep}`)
  );
}

async function findNearestExistingDir(targetDir: string): Promise<string> {
  let current = path.resolve(targetDir);
  while (!(await directoryExists(current))) {
    const parent = path.dirname(current);
    if (parent === current) {
      return current;
    }
    current = parent;
  }
  return current;
}

function isRelevantRouteFile(eventPath: string, routesDirAbsolute: string): boolean {
  if (!isInsideDirectory(eventPath, routesDirAbsolute)) {
    return false;
  }
  const rel = path.relative(routesDirAbsolute, eventPath);
  if (rel.length === 0) {
    return false;
  }
  const parts = rel.split(path.sep);
  if (parts.slice(0, -1).some((part) => part.startsWith('.') || part.startsWith('_'))) {
    return false;
  }
  const fileName = parts[parts.length - 1] ?? '';
  if (
    fileName.startsWith('.') ||
    /\.(test|spec)\.[^.]+$/i.test(fileName) ||
    fileName.endsWith('.d.ts')
  ) {
    return false;
  }
  const ext = path.extname(fileName);
  if (!SUPPORTED_ROUTE_EXTENSIONS.has(ext)) {
    return false;
  }
  const base = fileName.slice(0, -ext.length);
  if (base.startsWith('_') && !SPECIAL_ROUTE_BASES.has(base)) {
    return false;
  }
  return true;
}

function isRelevantRouteDir(eventPath: string, routesDirAbsolute: string): boolean {
  if (isInsideDirectory(routesDirAbsolute, eventPath)) {
    return true;
  }
  if (!isInsideDirectory(eventPath, routesDirAbsolute)) {
    return false;
  }
  const rel = path.relative(routesDirAbsolute, eventPath);
  const parts = rel.split(path.sep).filter(Boolean);
  return !parts.some((part) => part.startsWith('.') || part.startsWith('_'));
}

/**
 * Returns the Cairn Vite 8 plugin array, integrating route discovery, `virtual:cairn/routes`,
 * automatic `.cairn/types/` generation, and React Fast Refresh.
 */
export function cairn(options?: CairnVitePluginOptions): Plugin[] {
  const validated = options?.config !== undefined ? validateConfig(options.config) : undefined;
  const resolved = resolveConfig(validated);

  let projectRoot = process.cwd();
  let routesDirAbsolute = path.resolve(projectRoot, resolved.routesDir);
  let currentManifest: RouteManifest = EMPTY_ROUTE_MANIFEST;
  let currentVirtualCode: string | undefined;
  let activeServer: ViteDevServer | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let syncChain: Promise<void> = Promise.resolve();
  let routesDirWatched = false;
  let isClosed = false;

  async function syncRoutes(triggerHmr: boolean): Promise<void> {
    if (isClosed) {
      return;
    }
    const hasRoutesDir = await directoryExists(routesDirAbsolute);

    if (!hasRoutesDir) {
      routesDirWatched = false;
      currentManifest = EMPTY_ROUTE_MANIFEST;
      const nextCode = generateVirtualRoutesModule(currentManifest, routesDirAbsolute);
      const changed = nextCode !== currentVirtualCode;
      currentVirtualCode = nextCode;
      if (triggerHmr && changed && activeServer) {
        await invalidateVirtualRoutes(activeServer);
      }
      return;
    }

    if (!routesDirWatched && activeServer) {
      activeServer.watcher.add(routesDirAbsolute);
      routesDirWatched = true;
    }

    try {
      const result = await generateRouteTypes({
        root: projectRoot,
        routesDir: routesDirAbsolute,
      });
      currentManifest = result.manifest;
      const nextCode = generateVirtualRoutesModule(currentManifest, routesDirAbsolute);
      const changed = nextCode !== currentVirtualCode;
      currentVirtualCode = nextCode;

      if (triggerHmr && changed && activeServer) {
        await invalidateVirtualRoutes(activeServer);
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (activeServer) {
        activeServer.config.logger.error(`[cairn] Route scan/typegen error: ${message}`, {
          timestamp: true,
        });
      } else {
        throw error;
      }
    }
  }

  async function invalidateVirtualRoutes(server: ViteDevServer): Promise<void> {
    const clientEnv = server.environments.client;
    const envMod = clientEnv.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ROUTES_ID);
    if (envMod) {
      await clientEnv.reloadModule(envMod);
      return;
    }
    const legacyMod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ROUTES_ID);
    if (legacyMod) {
      await server.reloadModule(legacyMod);
    }
  }

  function enqueueSync(triggerHmr: boolean): Promise<void> {
    const next = syncChain.catch(() => undefined).then(() => syncRoutes(triggerHmr));
    syncChain = next;
    return next;
  }

  function scheduleRouteSync(): void {
    if (isClosed) {
      return;
    }
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      if (isClosed || !activeServer) {
        return;
      }
      void enqueueSync(true);
    }, DEFAULT_ROUTE_DEBOUNCE_MS);
  }

  const foundationPlugin: Plugin = {
    name: 'cairn:foundation',
    config(userConfig) {
      const emptyOutDir =
        userConfig.build?.emptyOutDir !== undefined
          ? userConfig.build.emptyOutDir
          : resolved.build.emptyOutDir;

      return {
        base: userConfig.base ?? resolved.base,
        build: {
          outDir: userConfig.build?.outDir ?? resolved.outDir,
          sourcemap: userConfig.build?.sourcemap ?? resolved.build.sourcemap,
          minify: userConfig.build?.minify ?? resolved.build.minify,
          manifest: userConfig.build?.manifest ?? resolved.build.manifest,
          ...(emptyOutDir !== undefined ? { emptyOutDir } : {}),
        },
        server: {
          host: userConfig.server?.host ?? resolved.server.host,
          port: userConfig.server?.port ?? resolved.server.port,
        },
      };
    },
    configResolved(resolvedConfig) {
      projectRoot = resolvedConfig.root;
      routesDirAbsolute = path.resolve(projectRoot, resolved.routesDir);
      if (resolvedConfig.command === 'build') {
        assertSafeOutDir(projectRoot, resolvedConfig.build.outDir);
      }
    },
  };

  const routesPlugin: Plugin = {
    name: 'cairn:routes',
    async buildStart() {
      if (activeServer) {
        return;
      }
      await enqueueSync(false);
    },
    resolveId(id) {
      if (id === VIRTUAL_ROUTES_ID) {
        return RESOLVED_VIRTUAL_ROUTES_ID;
      }
      return undefined;
    },
    async load(id) {
      if (id !== RESOLVED_VIRTUAL_ROUTES_ID) {
        return undefined;
      }
      if (currentVirtualCode === undefined) {
        await enqueueSync(false);
      }
      return currentVirtualCode;
    },
    async configureServer(server) {
      isClosed = false;
      activeServer = server;
      await enqueueSync(false);

      if (await directoryExists(routesDirAbsolute)) {
        server.watcher.add(routesDirAbsolute);
        routesDirWatched = true;
      } else {
        const nearestExisting = await findNearestExistingDir(routesDirAbsolute);
        server.watcher.add(nearestExisting);
        routesDirWatched = false;
      }

      const onFileEvent = (eventPath: string): void => {
        if (!isRelevantRouteFile(eventPath, routesDirAbsolute)) {
          return;
        }
        scheduleRouteSync();
      };

      const onDirEvent = (eventPath: string): void => {
        if (!isRelevantRouteDir(eventPath, routesDirAbsolute)) {
          return;
        }
        scheduleRouteSync();
      };

      server.watcher.on('add', onFileEvent);
      server.watcher.on('unlink', onFileEvent);
      server.watcher.on('addDir', onDirEvent);
      server.watcher.on('unlinkDir', onDirEvent);

      server.httpServer?.once('close', () => {
        isClosed = true;
        if (debounceTimer !== undefined) {
          clearTimeout(debounceTimer);
          debounceTimer = undefined;
        }
        server.watcher.off('add', onFileEvent);
        server.watcher.off('unlink', onFileEvent);
        server.watcher.off('addDir', onDirEvent);
        server.watcher.off('unlinkDir', onDirEvent);
        routesDirWatched = false;
        activeServer = undefined;
      });
    },
  };

  if (options?.react === false) {
    return [foundationPlugin, routesPlugin];
  }

  const reactOptions = typeof options?.react === 'object' ? options.react : undefined;
  return [foundationPlugin, routesPlugin, ...react(reactOptions)];
}
