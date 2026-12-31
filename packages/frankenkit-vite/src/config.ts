import { access } from 'node:fs/promises';
import path from 'node:path';
import {
  FrankenKitError,
  resolveConfig,
  validateConfig,
  type ResolvedFrankenKitConfig,
} from '@frankenkit/core';
import { loadConfigFromFile } from 'vite';

export const FRANKENKIT_CONFIG_FILES: readonly string[] = [
  'frankenkit.config.ts',
  'frankenkit.config.mts',
  'frankenkit.config.js',
  'frankenkit.config.mjs',
];

export const VITE_CONFIG_FILES: readonly string[] = [
  'vite.config.ts',
  'vite.config.mts',
  'vite.config.js',
  'vite.config.mjs',
];

/**
 * Options for loading FrankenKit configuration.
 */
export interface LoadFrankenKitConfigOptions {
  readonly command?: 'serve' | 'build';
  readonly mode?: string;
}

/**
 * Loaded and path-resolved FrankenKit project configuration.
 */
export interface LoadedFrankenKitConfig {
  readonly root: string;
  readonly configFile: string | undefined;
  readonly config: ResolvedFrankenKitConfig;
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
 * Validates that `outDir` does not resolve to `projectRoot` itself.
 */
export function assertSafeOutDir(root: string, outDir: string): string {
  const resolvedRoot = path.resolve(root);
  const resolvedOutDir = path.resolve(resolvedRoot, outDir);
  if (resolvedOutDir === resolvedRoot) {
    throw new FrankenKitError(
      'Invalid FrankenKit configuration: "outDir" cannot resolve to the project root directory.',
      { code: 'FRANKENKIT_INVALID_CONFIG', statusCode: 400 },
    );
  }
  return resolvedOutDir;
}

/**
 * Loads, validates, and resolves `frankenkit.config.*` against `root`.
 */
export async function loadFrankenKitConfig(
  root: string = process.cwd(),
  options?: LoadFrankenKitConfigOptions,
): Promise<LoadedFrankenKitConfig> {
  const resolvedRoot = path.resolve(root);
  const command = options?.command ?? 'serve';
  const mode = options?.mode ?? (command === 'build' ? 'production' : 'development');
  const configFile = await findConfigFile(resolvedRoot, FRANKENKIT_CONFIG_FILES);

  if (!configFile) {
    const defaults = resolveConfig();
    return {
      root: resolvedRoot,
      configFile: undefined,
      config: defaults,
      routesDirAbsolute: path.resolve(resolvedRoot, defaults.routesDir),
      outDirAbsolute: assertSafeOutDir(resolvedRoot, defaults.outDir),
    };
  }

  let loaded: Awaited<ReturnType<typeof loadConfigFromFile>>;
  try {
    loaded = await loadConfigFromFile({ command, mode }, configFile, resolvedRoot, 'silent');
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new FrankenKitError(`Failed to load FrankenKit config at "${configFile}": ${message}`, {
      code: 'FRANKENKIT_CONFIG_LOAD_ERROR',
      statusCode: 500,
      cause: error,
    });
  }

  if (!loaded) {
    throw new FrankenKitError(
      `Failed to load FrankenKit config at "${configFile}": empty module.`,
      {
        code: 'FRANKENKIT_CONFIG_LOAD_ERROR',
        statusCode: 500,
      },
    );
  }

  const validated = validateConfig(loaded.config);
  const resolved = resolveConfig(validated);

  return {
    root: resolvedRoot,
    configFile: loaded.path,
    config: resolved,
    routesDirAbsolute: path.resolve(resolvedRoot, resolved.routesDir),
    outDirAbsolute: assertSafeOutDir(resolvedRoot, resolved.outDir),
  };
}
