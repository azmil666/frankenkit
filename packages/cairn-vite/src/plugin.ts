import { resolveConfig, validateConfig, type CairnConfig } from '@cairn/core';
import react, { type Options as ReactPluginOptions } from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

/**
 * Options accepted by the `cairn()` Vite plugin.
 */
export interface CairnVitePluginOptions {
  readonly config?: CairnConfig;
  readonly react?: boolean | ReactPluginOptions;
}

/**
 * Returns the Cairn Vite 8 plugin array, integrating React Fast Refresh via `@vitejs/plugin-react`.
 */
export function cairn(options?: CairnVitePluginOptions): Plugin[] {
  const validated = options?.config !== undefined ? validateConfig(options.config) : undefined;
  const resolved = resolveConfig(validated);

  const foundationPlugin: Plugin = {
    name: 'cairn:foundation',
    config(userConfig) {
      return {
        build: {
          outDir: userConfig.build?.outDir ?? resolved.outDir,
        },
        server: {
          host: userConfig.server?.host ?? resolved.server.host,
          port: userConfig.server?.port ?? resolved.server.port,
        },
      };
    },
  };

  if (options?.react === false) {
    return [foundationPlugin];
  }

  const reactOptions = typeof options?.react === 'object' ? options.react : undefined;
  return [foundationPlugin, ...react(reactOptions)];
}
