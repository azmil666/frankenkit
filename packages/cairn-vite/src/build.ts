import path from 'node:path';
import { CairnError } from '@cairn/core';
import { build, type BuildOptions, type InlineConfig, type LogLevel, type Plugin } from 'vite';
import { assertSafeOutDir, findConfigFile, loadCairnConfig, VITE_CONFIG_FILES } from './config.js';
import { cairn } from './plugin.js';

/**
 * Options for running a Cairn production build.
 */
export interface BuildProjectOptions {
  readonly root?: string;
  readonly outDir?: string;
  readonly base?: string;
  readonly mode?: string;
  readonly sourcemap?: boolean | 'inline' | 'hidden';
  readonly minify?: boolean;
  readonly manifest?: boolean;
  readonly emptyOutDir?: boolean;
  readonly logLevel?: LogLevel;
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
}

/**
 * Runs a production client build for a Cairn project using Vite 8 `build()`.
 */
export async function buildProject(options?: BuildProjectOptions): Promise<BuildProjectResult> {
  const root = path.resolve(options?.root ?? process.cwd());
  const mode = options?.mode ?? 'production';

  const loaded = await loadCairnConfig(root, { command: 'build', mode });
  const existingViteConfig = await findConfigFile(root, VITE_CONFIG_FILES);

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

  const inlineConfig: InlineConfig = {
    root,
    ...(options?.mode !== undefined ? { mode: options.mode } : {}),
    plugins: existingViteConfig
      ? [observerPlugin]
      : [cairn({ config: loaded.config }), observerPlugin],
    ...(options?.base !== undefined ? { base: options.base } : {}),
    ...(options?.logLevel !== undefined ? { logLevel: options.logLevel } : {}),
    ...(Object.keys(buildOverrides).length > 0 ? { build: buildOverrides } : {}),
  };

  const prevNodeEnv = process.env['NODE_ENV'];
  let rawOutput: Awaited<ReturnType<typeof build>>;
  try {
    rawOutput = await build(inlineConfig);
  } catch (error: unknown) {
    if (error instanceof CairnError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new CairnError(`Cairn production build failed in "${root}": ${message}`, {
      code: 'CAIRN_BUILD_ERROR',
      statusCode: 500,
      cause: error,
    });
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

  return {
    root: resolvedMeta.root,
    outDir: resolvedMeta.outDir,
    outDirAbsolute: resolvedMeta.outDirAbsolute,
    base: resolvedMeta.base,
    mode: resolvedMeta.mode,
    output: rawOutput,
  };
}
