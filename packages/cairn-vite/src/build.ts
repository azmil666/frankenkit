import path from 'node:path';
import { CairnError } from '@cairn/core';
import {
  build,
  createBuilder,
  type BuildOptions,
  type InlineConfig,
  type LogLevel,
  type Plugin,
} from 'vite';
import { assertSafeOutDir, findConfigFile, loadCairnConfig, VITE_CONFIG_FILES } from './config.js';
import { computeBundleDiagnostics, type CairnBundleDiagnostics } from './diagnostics.js';
import { cairn, runWithBuildSsrOverride } from './plugin.js';

/**
 * Options for running a Cairn production build.
 */
export interface BuildProjectOptions {
  readonly root?: string;
  readonly outDir?: string;
  readonly base?: string;
  readonly mode?: string;
  readonly ssr?: boolean;
  readonly sourcemap?: boolean | 'inline' | 'hidden';
  readonly minify?: boolean;
  readonly manifest?: boolean;
  readonly emptyOutDir?: boolean;
  readonly logLevel?: LogLevel;
  readonly diagnostics?: boolean;
}

/**
 * Rollup/Rolldown build output returned by `buildProject()`.
 */
export type CairnBuildOutput = Exclude<
  Awaited<ReturnType<typeof build>>,
  { readonly close: () => Promise<void> }
>;

/**
 * Result returned by `buildProject()`.
 */
export interface BuildProjectResult {
  readonly root: string;
  readonly outDir: string;
  readonly outDirAbsolute: string;
  readonly base: string;
  readonly mode: string;
  readonly output: CairnBuildOutput;
  readonly ssr: boolean;
  readonly clientOutDir?: string;
  readonly serverEntry?: string;
  readonly diagnostics?: CairnBundleDiagnostics;
}

function findCairnError(error: unknown, seen = new Set<unknown>()): CairnError | undefined {
  if (!error || typeof error !== 'object' || seen.has(error)) {
    return undefined;
  }
  seen.add(error);
  if (error instanceof CairnError) {
    return error;
  }
  if ('cause' in error) {
    const nested = findCairnError(error.cause, seen);
    if (nested) {
      return nested;
    }
  }
  if ('errors' in error && Array.isArray(error.errors)) {
    for (const item of error.errors) {
      const nested = findCairnError(item, seen);
      if (nested) {
        return nested;
      }
    }
  }
  return undefined;
}

function rethrowBuildError(error: unknown, root: string, ssr: boolean): never {
  const cairnError = findCairnError(error);
  if (cairnError) {
    throw cairnError;
  }
  const message = error instanceof Error ? error.message : String(error);
  const isBoundary =
    message.includes('cannot be imported in the client environment') ||
    message.includes('cannot be imported in the SSR environment') ||
    message.includes(
      'Server-only environment variable access ("process.env") is not allowed in client module',
    );
  const isSsrRequired = message.includes('require "ssr: true" in cairn.config.ts');
  const isInvalidRouteConfig = message.includes('Invalid "csrf" export in API route');
  const code = isBoundary
    ? 'CAIRN_BOUNDARY_VIOLATION'
    : isSsrRequired
      ? 'CAIRN_SSR_REQUIRED'
      : isInvalidRouteConfig
        ? 'CAIRN_INVALID_ROUTE_CONFIG'
        : 'CAIRN_BUILD_ERROR';
  const label = ssr ? 'Cairn SSR production build failed' : 'Cairn production build failed';
  throw new CairnError(`${label} in "${root}": ${message}`, {
    code,
    statusCode: 500,
    cause: error,
  });
}

/**
 * Runs a production client build for a Cairn project using Vite 8 `build()`.
 */
export async function buildProject(options?: BuildProjectOptions): Promise<BuildProjectResult> {
  const root = path.resolve(options?.root ?? process.cwd());
  const mode = options?.mode ?? 'production';

  const loaded = await loadCairnConfig(root, { command: 'build', mode });
  const existingViteConfig = await findConfigFile(root, VITE_CONFIG_FILES);
  const isSsr = options?.ssr ?? loaded.config.ssr;

  const effectiveOutDir = options?.outDir ?? loaded.config.outDir;
  assertSafeOutDir(root, effectiveOutDir);

  const buildOverrides: BuildOptions = {
    ...(options?.outDir !== undefined ? { outDir: options.outDir } : {}),
    ...(options?.sourcemap !== undefined ? { sourcemap: options.sourcemap } : {}),
    ...(options?.minify !== undefined ? { minify: options.minify } : {}),
    ...(options?.manifest !== undefined ? { manifest: options.manifest } : {}),
    ...(options?.emptyOutDir !== undefined ? { emptyOutDir: options.emptyOutDir } : {}),
  };

  let resolvedMeta:
    | {
        readonly root: string;
        readonly outDir: string;
        readonly outDirAbsolute: string;
        readonly base: string;
        readonly mode: string;
      }
    | undefined;

  const observerPlugin: Plugin = {
    name: 'cairn:build-observer',
    configResolved(resolvedConfig) {
      resolvedMeta = {
        root: resolvedConfig.root,
        outDir: resolvedConfig.build.outDir,
        outDirAbsolute: assertSafeOutDir(resolvedConfig.root, resolvedConfig.build.outDir),
        base: resolvedConfig.base,
        mode: resolvedConfig.mode,
      };
    },
  };

  const effectiveCairnConfig =
    options?.ssr !== undefined ? { ...loaded.config, ssr: options.ssr } : loaded.config;

  const inlineConfig: InlineConfig = {
    root,
    ...(options?.mode !== undefined ? { mode: options.mode } : {}),
    plugins: existingViteConfig
      ? [observerPlugin]
      : [cairn({ config: effectiveCairnConfig }), observerPlugin],
    ...(options?.base !== undefined ? { base: options.base } : {}),
    ...(options?.logLevel !== undefined ? { logLevel: options.logLevel } : {}),
    ...(Object.keys(buildOverrides).length > 0 ? { build: buildOverrides } : {}),
  };

  if (isSsr) {
    const prevNodeEnv = process.env['NODE_ENV'];
    try {
      const builder = await runWithBuildSsrOverride(options?.ssr, () =>
        createBuilder(inlineConfig),
      );
      const clientEnv = builder.environments['client'];
      const ssrEnv = builder.environments['ssr'];
      if (!clientEnv || !ssrEnv) {
        throw new CairnError(
          `Cairn SSR build in "${root}" requires both "client" and "ssr" Vite environments.`,
          { code: 'CAIRN_BUILD_ERROR', statusCode: 500 },
        );
      }

      const resolvedRoot = builder.config.root;
      const resolvedOutDir = builder.config.build.outDir;
      const outDirAbsolute = assertSafeOutDir(resolvedRoot, resolvedOutDir);
      const clientOutDirAbsolute = assertSafeOutDir(
        clientEnv.config.root,
        clientEnv.config.build.outDir,
      );
      const ssrOutDirAbsolute = assertSafeOutDir(ssrEnv.config.root, ssrEnv.config.build.outDir);

      const clientOutput = await builder.build(clientEnv);
      await builder.build(ssrEnv);

      if (!Array.isArray(clientOutput) && 'close' in clientOutput) {
        throw new CairnError('Unexpected watch-mode output returned during SSR client build.', {
          code: 'CAIRN_BUILD_ERROR',
          statusCode: 500,
        });
      }

      const diagnostics =
        options?.diagnostics === true
          ? await computeBundleDiagnostics({
              output: clientOutput,
              root: resolvedRoot,
              routesDirAbsolute: loaded.routesDirAbsolute,
              ssr: true,
              mode: builder.config.mode,
              base: builder.config.base,
            })
          : undefined;

      return {
        root: resolvedRoot,
        outDir: resolvedOutDir,
        outDirAbsolute,
        base: builder.config.base,
        mode: builder.config.mode,
        output: clientOutput,
        ssr: true,
        clientOutDir: clientOutDirAbsolute,
        serverEntry: path.join(ssrOutDirAbsolute, 'index.js'),
        ...(diagnostics !== undefined ? { diagnostics } : {}),
      };
    } catch (error: unknown) {
      rethrowBuildError(error, root, true);
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env['NODE_ENV'];
      } else {
        process.env['NODE_ENV'] = prevNodeEnv;
      }
    }
  }

  const prevNodeEnv = process.env['NODE_ENV'];
  let rawOutput: Awaited<ReturnType<typeof build>>;
  try {
    rawOutput = await runWithBuildSsrOverride(options?.ssr, () => build(inlineConfig));
  } catch (error: unknown) {
    rethrowBuildError(error, root, false);
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = prevNodeEnv;
    }
  }

  if (!Array.isArray(rawOutput) && 'close' in rawOutput) {
    throw new CairnError('Unexpected watch-mode output returned during production build.', {
      code: 'CAIRN_BUILD_ERROR',
      statusCode: 500,
    });
  }

  if (!resolvedMeta) {
    throw new CairnError(
      `Cairn production build in "${root}" did not resolve Vite build configuration.`,
      {
        code: 'CAIRN_BUILD_ERROR',
        statusCode: 500,
      },
    );
  }

  const diagnostics =
    options?.diagnostics === true
      ? await computeBundleDiagnostics({
          output: rawOutput,
          root: resolvedMeta.root,
          routesDirAbsolute: loaded.routesDirAbsolute,
          ssr: false,
          mode: resolvedMeta.mode,
          base: resolvedMeta.base,
        })
      : undefined;

  return {
    root: resolvedMeta.root,
    outDir: resolvedMeta.outDir,
    outDirAbsolute: resolvedMeta.outDirAbsolute,
    base: resolvedMeta.base,
    mode: resolvedMeta.mode,
    output: rawOutput,
    ssr: false,
    ...(diagnostics !== undefined ? { diagnostics } : {}),
  };
}
