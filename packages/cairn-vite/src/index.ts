import { resolveConfig, type CairnConfig, type ResolvedCairnConfig } from '@cairn/core';
import type { Plugin } from 'vite';

/**
 * Options accepted by the `cairn()` Vite plugin.
 */
export interface CairnVitePluginOptions {
  readonly config?: CairnConfig;
}

/**
 * Returns the foundational Cairn Vite 8 plugin array.
 * Environment API orchestration and AST boundary transforms are added in M3.
 */
export function cairn(options?: CairnVitePluginOptions): Plugin[] {
  const resolved: ResolvedCairnConfig = resolveConfig(options?.config);

  const foundationPlugin: Plugin = {
    name: 'cairn:foundation',
    config() {
      return {
        build: {
          outDir: resolved.outDir,
        },
      };
    },
  };

  return [foundationPlugin];
}
