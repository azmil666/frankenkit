import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';
import { access } from 'node:fs/promises';
import path from 'node:path';
import {
  FrankenKitError,
  resolveConfig,
  validateConfig,
  type FrankenKitConfig,
} from '@frankenkit/core';
import type { RouteManifest } from '@frankenkit/router';
import { generateRouteTypes } from '@frankenkit/router/typegen';
import type { FrankenKitServerMode } from '@frankenkit/server';
import react, { type Options as ReactPluginOptions } from '@vitejs/plugin-react';
import type { Manifest, Plugin, ViteDevServer } from 'vite';
import {
  assertNoClientProcessEnv,
  createBoundaryPlugin,
  isServerRouteFile,
  validateApiRouteCsrfExport,
} from './boundary.js';
import { assertSafeOutDir, loadFrankenKitConfig } from './config.js';
import { createDevApiOptionsMiddleware, createDevSsrMiddleware } from './dev-ssr.js';
import { buildClientAssetManifest, resolveAssetUrl } from './manifest.js';
import { stripClientRouteModule, type AstNode } from './route-strip.js';
import {
  EMPTY_ROUTE_MANIFEST,
  generateVirtualRoutesModule,
  generateVirtualServerRoutesModule,
  RESOLVED_VIRTUAL_ROUTES_ID,
  RESOLVED_VIRTUAL_SERVER_ROUTES_ID,
  VIRTUAL_ROUTES_ID,
  VIRTUAL_SERVER_ROUTES_ID,
} from './virtual-routes.js';
import {
  generateVirtualClientManifestModule,
  generateVirtualServerEntryModule,
  RESOLVED_VIRTUAL_CLIENT_MANIFEST_ID,
  RESOLVED_VIRTUAL_SERVER_ENTRY_ID,
  VIRTUAL_CLIENT_MANIFEST_ID,
  VIRTUAL_SERVER_ENTRY_ID,
} from './virtual-ssr.js';

const DEFAULT_ROUTE_DEBOUNCE_MS = 50;
const SUPPORTED_ROUTE_EXTENSIONS = new Set(['.tsx', '.ts', '.jsx', '.js']);
const SPECIAL_ROUTE_BASES = new Set(['_layout', '_error', '_not-found', '_middleware']);

/**
 * Options accepted by the `frankenkit()` Vite plugin.
 */
export interface FrankenKitVitePluginOptions {
  readonly config?: FrankenKitConfig;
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

const BUILD_SSR_OVERRIDE_KEY = Symbol.for('frankenkit.buildSsrOverrideStorage');

function getBuildSsrOverrideStorage(): AsyncLocalStorage<boolean | undefined> {
  const globalObj = globalThis as Record<PropertyKey, unknown>;
  let storage = globalObj[BUILD_SSR_OVERRIDE_KEY] as
    AsyncLocalStorage<boolean | undefined> | undefined;
  if (!storage) {
    storage = new AsyncLocalStorage<boolean | undefined>();
    globalObj[BUILD_SSR_OVERRIDE_KEY] = storage;
  }
  return storage;
}

/**
 * Runs a build callback with an explicit `ssr` override from `buildProject()`.
 * @internal
 */
export function runWithBuildSsrOverride<T>(ssrOverride: boolean | undefined, fn: () => T): T {
  if (ssrOverride === undefined) {
    return fn();
  }
  return getBuildSsrOverrideStorage().run(ssrOverride, fn);
}

/**
 * Returns the FrankenKit Vite 8 plugin array, integrating route discovery, `virtual:frankenkit/routes`,
 * automatic `.frankenkit/types/` generation, and React Fast Refresh.
 */
export function frankenkit(options?: FrankenKitVitePluginOptions): Plugin[] {
  const validated = options?.config !== undefined ? validateConfig(options.config) : undefined;
  let resolved = resolveConfig(validated);

  let projectRoot = process.cwd();
  let routesDirAbsolute = path.resolve(projectRoot, resolved.routesDir);
  let resolvedBase = resolved.base;
  let resolvedServerMode: FrankenKitServerMode = 'production';
  let activeSsr = resolved.ssr;
  let clientOutDirAbsolute = path.resolve(projectRoot, resolved.outDir, 'client');
  let clientManifestRelPath = '.vite/manifest.json';
  let currentManifest: RouteManifest = EMPTY_ROUTE_MANIFEST;
  let currentVirtualCode: string | undefined;
  let currentServerRoutesCode: string | undefined;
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
      const nextServerRoutesCode = generateVirtualServerRoutesModule(
        currentManifest,
        routesDirAbsolute,
      );
      const changed =
        nextCode !== currentVirtualCode || nextServerRoutesCode !== currentServerRoutesCode;
      currentVirtualCode = nextCode;
      currentServerRoutesCode = nextServerRoutesCode;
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
      const firstServerRouteFile =
        result.manifest.apiRoutes?.[0]?.file ?? result.manifest.middlewares?.[0]?.file;
      if (!activeSsr && firstServerRouteFile !== undefined) {
        throw new FrankenKitError(
          `[frankenkit] API routes and middleware ("${firstServerRouteFile}") require "ssr: true" in frankenkit.config.ts and cannot be used in an SPA-only build.`,
          { code: 'FRANKENKIT_SSR_REQUIRED', statusCode: 400 },
        );
      }
      currentManifest = result.manifest;
      const nextCode = generateVirtualRoutesModule(currentManifest, routesDirAbsolute);
      const nextServerRoutesCode = generateVirtualServerRoutesModule(
        currentManifest,
        routesDirAbsolute,
      );
      const changed =
        nextCode !== currentVirtualCode || nextServerRoutesCode !== currentServerRoutesCode;
      currentVirtualCode = nextCode;
      currentServerRoutesCode = nextServerRoutesCode;

      if (triggerHmr && changed && activeServer) {
        await invalidateVirtualRoutes(activeServer);
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (activeServer) {
        activeServer.config.logger.error(`[frankenkit] Route scan/typegen error: ${message}`, {
          timestamp: true,
        });
      } else {
        throw error;
      }
    }
  }

  async function invalidateVirtualRoutes(server: ViteDevServer): Promise<void> {
    const ssrEnv = server.environments.ssr;
    for (const virtId of [
      RESOLVED_VIRTUAL_ROUTES_ID,
      RESOLVED_VIRTUAL_SERVER_ROUTES_ID,
      RESOLVED_VIRTUAL_SERVER_ENTRY_ID,
      RESOLVED_VIRTUAL_CLIENT_MANIFEST_ID,
    ]) {
      const ssrMod = ssrEnv.moduleGraph.getModuleById(virtId);
      if (ssrMod) {
        ssrEnv.moduleGraph.invalidateModule(ssrMod);
      }
    }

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
    name: 'frankenkit:foundation',
    async config(userConfig, env) {
      if (options?.config === undefined) {
        const configRoot = path.resolve(userConfig.root ?? process.cwd());
        const loaded = await loadFrankenKitConfig(configRoot, {
          command: env.command,
          mode: env.mode,
        });
        resolved = loaded.config;
      }
      const effectiveSsr = getBuildSsrOverrideStorage().getStore() ?? resolved.ssr;
      activeSsr = effectiveSsr;
      const emptyOutDir =
        userConfig.build?.emptyOutDir !== undefined
          ? userConfig.build.emptyOutDir
          : resolved.build.emptyOutDir;
      const baseOutDir = userConfig.build?.outDir ?? resolved.outDir;
      const cleanBaseOutDir = baseOutDir.replace(/\/+$/, '');

      const ssrEnvironments =
        effectiveSsr && env.command === 'build'
          ? {
              environments: {
                client: {
                  build: {
                    outDir:
                      userConfig.environments?.['client']?.build?.outDir ??
                      `${cleanBaseOutDir}/client`,
                    manifest: true,
                    ...(emptyOutDir !== undefined ? { emptyOutDir } : {}),
                  },
                },
                ssr: {
                  build: {
                    outDir:
                      userConfig.environments?.['ssr']?.build?.outDir ??
                      `${cleanBaseOutDir}/server`,
                    ssr: true,
                    rolldownOptions: {
                      input:
                        userConfig.environments?.['ssr']?.build?.rolldownOptions?.input ??
                        VIRTUAL_SERVER_ENTRY_ID,
                      output: {
                        entryFileNames: 'index.js',
                      },
                    },
                    ...(emptyOutDir !== undefined ? { emptyOutDir } : {}),
                  },
                },
              },
            }
          : {};

      return {
        base: userConfig.base ?? resolved.base,
        ...(effectiveSsr && env.command === 'serve'
          ? { appType: userConfig.appType ?? 'custom' }
          : {}),
        build: {
          outDir: baseOutDir,
          sourcemap: userConfig.build?.sourcemap ?? resolved.build.sourcemap,
          minify: userConfig.build?.minify ?? resolved.build.minify,
          manifest: userConfig.build?.manifest ?? resolved.build.manifest,
          ...(emptyOutDir !== undefined ? { emptyOutDir } : {}),
        },
        server: {
          host: userConfig.server?.host ?? resolved.server.host,
          port: userConfig.server?.port ?? resolved.server.port,
        },
        ...ssrEnvironments,
      };
    },
    configResolved(resolvedConfig) {
      projectRoot = resolvedConfig.root;
      routesDirAbsolute = path.resolve(projectRoot, resolved.routesDir);
      resolvedBase = resolvedConfig.base;
      resolvedServerMode = resolvedConfig.mode === 'development' ? 'development' : 'production';
      const clientEnvConfig = resolvedConfig.environments['client'];
      if (clientEnvConfig) {
        clientOutDirAbsolute = path.resolve(projectRoot, clientEnvConfig.build.outDir);
        const manifestOpt = clientEnvConfig.build.manifest;
        clientManifestRelPath =
          typeof manifestOpt === 'string' ? manifestOpt : '.vite/manifest.json';
      }
      if (resolvedConfig.command === 'build') {
        assertSafeOutDir(projectRoot, resolvedConfig.build.outDir);
      }
    },
  };

  const routesPlugin: Plugin = {
    name: 'frankenkit:routes',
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
      if (id === VIRTUAL_SERVER_ROUTES_ID) {
        return RESOLVED_VIRTUAL_SERVER_ROUTES_ID;
      }
      if (id === VIRTUAL_SERVER_ENTRY_ID) {
        return RESOLVED_VIRTUAL_SERVER_ENTRY_ID;
      }
      if (id === VIRTUAL_CLIENT_MANIFEST_ID) {
        return RESOLVED_VIRTUAL_CLIENT_MANIFEST_ID;
      }
      return undefined;
    },
    async load(id) {
      if (id === RESOLVED_VIRTUAL_SERVER_ROUTES_ID) {
        if (this.environment.name !== 'ssr') {
          throw new FrankenKitError(
            `[frankenkit] Server-only module "${VIRTUAL_SERVER_ROUTES_ID}" cannot be imported in the client environment.`,
            { code: 'FRANKENKIT_BOUNDARY_VIOLATION', statusCode: 500 },
          );
        }
        if (currentServerRoutesCode === undefined) {
          await enqueueSync(false);
        }
        return currentServerRoutesCode;
      }
      if (id === RESOLVED_VIRTUAL_SERVER_ENTRY_ID) {
        return generateVirtualServerEntryModule(
          resolvedBase,
          resolved.security,
          resolvedServerMode,
        );
      }
      if (id === RESOLVED_VIRTUAL_CLIENT_MANIFEST_ID) {
        if (activeServer) {
          return generateVirtualClientManifestModule({
            entryScript: resolveAssetUrl(resolvedBase, '/src/main.tsx'),
            entryStyles: [],
            routes: {},
          });
        }
        if (currentVirtualCode === undefined) {
          await enqueueSync(false);
        }
        const manifestFile = path.resolve(clientOutDirAbsolute, clientManifestRelPath);
        const raw = await readFile(manifestFile, 'utf8');
        const viteManifest = JSON.parse(raw) as Manifest;
        const clientManifest = buildClientAssetManifest({
          viteManifest,
          routeManifest: currentManifest,
          projectRoot,
          routesDirAbsolute,
          base: resolvedBase,
        });
        return generateVirtualClientManifestModule(clientManifest);
      }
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

      if (activeSsr) {
        const ssrMiddleware = createDevSsrMiddleware(server, {
          projectRoot,
          routesDirAbsolute,
        });
        server.middlewares.stack.unshift({
          route: '',
          handle: createDevApiOptionsMiddleware(server, ssrMiddleware),
        });
        return () => {
          server.middlewares.use(ssrMiddleware);
        };
      }
      return undefined;
    },
  };

  const boundaryPlugin = createBoundaryPlugin({
    getRoutesDirAbsolute: () => routesDirAbsolute,
  });
  const routeStripPlugin: Plugin = {
    name: 'frankenkit:route-strip',
    enforce: 'post',
    transform(code, id) {
      const cleanId = id.split(/[?#]/, 1)[0] ?? id;
      const parse = (src: string) => this.parse(src) as unknown as AstNode;

      if (this.environment.name === 'ssr') {
        if (
          isServerRouteFile(cleanId, routesDirAbsolute) &&
          /^route\.(?:ts|js)$/.test(path.posix.basename(cleanId.replace(/\\/g, '/')))
        ) {
          validateApiRouteCsrfExport(code, cleanId, parse);
        }
        return undefined;
      }

      if (this.environment.name !== 'client') {
        return undefined;
      }

      const stripped = isRelevantRouteFile(cleanId, routesDirAbsolute)
        ? stripClientRouteModule(code, parse, cleanId)
        : undefined;

      const isProjectScript =
        !id.startsWith('\0') &&
        !cleanId.includes('/node_modules/') &&
        !cleanId.includes('\\node_modules\\') &&
        /\.(?:[cm]?[jt]sx?)$/.test(cleanId);

      if (isProjectScript) {
        assertNoClientProcessEnv(stripped?.code ?? code, cleanId, parse);
      }

      return stripped;
    },
    generateBundle(_outputOptions, bundle) {
      if (this.environment.name !== 'client') {
        return;
      }

      const isRouteSource = (sourcePath: string, mapDir: string): boolean => {
        const clean = sourcePath.split(/[?#]/, 1)[0] ?? sourcePath;
        const resolved = path.resolve(mapDir, clean);
        return isInsideDirectory(resolved, routesDirAbsolute);
      };

      const redactSourceMap = (
        map: {
          sources?: readonly (string | null)[];
          sourcesContent?: (string | null)[];
        },
        mapDir: string,
      ): boolean => {
        if (!Array.isArray(map.sources) || !Array.isArray(map.sourcesContent)) {
          return false;
        }
        let changed = false;
        for (let i = 0; i < map.sources.length; i += 1) {
          const src: unknown = map.sources[i];
          if (
            typeof src === 'string' &&
            isRouteSource(src, mapDir) &&
            map.sourcesContent[i] != null
          ) {
            map.sourcesContent[i] = null;
            changed = true;
          }
        }
        return changed;
      };

      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && item.map) {
          const mapDir = path.dirname(path.resolve(clientOutDirAbsolute, item.fileName));
          redactSourceMap(item.map, mapDir);
          continue;
        }
        if (
          item.type === 'asset' &&
          item.fileName.endsWith('.map') &&
          typeof item.source === 'string'
        ) {
          try {
            const parsed = JSON.parse(item.source) as {
              sources?: readonly (string | null)[];
              sourcesContent?: (string | null)[];
            };
            const mapDir = path.dirname(path.resolve(clientOutDirAbsolute, item.fileName));
            if (redactSourceMap(parsed, mapDir)) {
              item.source = JSON.stringify(parsed);
            }
          } catch {
            // Ignore non-JSON .map assets.
          }
        }
      }
    },
  };

  if (options?.react === false) {
    return [foundationPlugin, routesPlugin, boundaryPlugin, routeStripPlugin];
  }

  const reactOptions = typeof options?.react === 'object' ? options.react : undefined;
  return [foundationPlugin, routesPlugin, boundaryPlugin, routeStripPlugin, ...react(reactOptions)];
}
