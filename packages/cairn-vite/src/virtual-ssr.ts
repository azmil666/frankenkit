import { resolveSecurityConfig, type ResolvedCairnSecurityConfig } from '@cairn/core';
import type { CairnServerMode, ClientAssetManifest } from '@cairn/server';

export const VIRTUAL_SERVER_ENTRY_ID = 'virtual:cairn/server-entry';
export const RESOLVED_VIRTUAL_SERVER_ENTRY_ID = '\0virtual:cairn/server-entry';

export const VIRTUAL_CLIENT_MANIFEST_ID = 'virtual:cairn/client-manifest';
export const RESOLVED_VIRTUAL_CLIENT_MANIFEST_ID = '\0virtual:cairn/client-manifest';

/**
 * Generates the SSR server entry virtual module exporting `CairnServerBuild`.
 */
export function generateVirtualServerEntryModule(
  base: string,
  security: ResolvedCairnSecurityConfig = resolveSecurityConfig(),
  mode: CairnServerMode = 'production',
): string {
  return [
    "import { createCairnServerRenderer } from '@cairn/react/server';",
    "import { manifest, modules } from 'virtual:cairn/routes';",
    "import serverRoutes from 'virtual:cairn/server-routes';",
    "import clientManifest from 'virtual:cairn/client-manifest';",
    '',
    `export const base = ${JSON.stringify(base)};`,
    `export const mode = ${JSON.stringify(mode)};`,
    `export const security = ${JSON.stringify(security)};`,
    'export const render = createCairnServerRenderer();',
    'export { manifest, modules, serverRoutes, clientManifest };',
    '',
    'export const build = {',
    '  manifest,',
    '  modules,',
    '  serverRoutes,',
    '  clientManifest,',
    '  base,',
    '  mode,',
    '  render,',
    '  security,',
    '};',
    '',
    'export default build;',
    '',
  ].join('\n');
}

/**
 * Generates the SSR virtual module exporting the resolved `ClientAssetManifest`.
 */
export function generateVirtualClientManifestModule(clientManifest: ClientAssetManifest): string {
  return [
    `const clientManifest = ${JSON.stringify(clientManifest, null, 2)};`,
    '',
    'export default clientManifest;',
    '',
  ].join('\n');
}
