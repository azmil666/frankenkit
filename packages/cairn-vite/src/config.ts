import { access } from 'node:fs/promises';
import path from 'node:path';
import { CairnError, resolveConfig, validateConfig, type ResolvedCairnConfig } from '@cairn/core';
import { loadConfigFromFile } from 'vite';

export const CAIRN_CONFIG_FILES: readonly string[] = [
  'cairn.config.ts',
  'cairn.config.mts',
  'cairn.config.js',
  'cairn.config.mjs',
];

export const VITE_CONFIG_FILES: readonly string[] = [
  'vite.config.ts',
  'vite.config.mts',
  'vite.config.js',
  'vite.config.mjs',
];

/**
 * Loaded and path-resolved Cairn project configuration.
 */
export interface LoadedCairnConfig {
  readonly root: string;
  readonly configFile: string | undefined;
  readonly config: ResolvedCairnConfig;
  readonly routesDirAbsolute: string;
  readonly outDirAbsolute: string;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds the first matching config file from `candidates` inside `root`.
 */
export async function findConfigFile(
  root: string,
  candidates: readonly string[],
): Promise<string | undefined> {
  for (const candidate of candidates) {
    const fullPath = path.join(root, candidate);
    if (await fileExists(fullPath)) {
      return fullPath;
    }
  }
  return undefined;
}

/**
 * Loads, validates, and resolves `cairn.config.*` against `root`.
 */
export async function loadCairnConfig(root: string = process.cwd()): Promise<LoadedCairnConfig> {
  const resolvedRoot = path.resolve(root);
  const configFile = await findConfigFile(resolvedRoot, CAIRN_CONFIG_FILES);

  if (!configFile) {
    const defaults = resolveConfig();
    return {
      root: resolvedRoot,
      configFile: undefined,
      config: defaults,
      routesDirAbsolute: path.resolve(resolvedRoot, defaults.routesDir),
      outDirAbsolute: path.resolve(resolvedRoot, defaults.outDir),
    };
  }

  let loaded: Awaited<ReturnType<typeof loadConfigFromFile>>;
  try {
    loaded = await loadConfigFromFile(
      { command: 'serve', mode: 'development' },
      configFile,
      resolvedRoot,
      'silent',
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CairnError(`Failed to load Cairn config at "${configFile}": ${message}`, {
      code: 'CAIRN_CONFIG_LOAD_ERROR',
      statusCode: 500,
      cause: error,
    });
  }

  if (!loaded) {
    throw new CairnError(`Failed to load Cairn config at "${configFile}": empty module.`, {
      code: 'CAIRN_CONFIG_LOAD_ERROR',
      statusCode: 500,
    });
  }

  const validated = validateConfig(loaded.config);
  const resolved = resolveConfig(validated);

  return {
    root: resolvedRoot,
    configFile: loaded.path,
    config: resolved,
    routesDirAbsolute: path.resolve(resolvedRoot, resolved.routesDir),
    outDirAbsolute: path.resolve(resolvedRoot, resolved.outDir),
  };
}
