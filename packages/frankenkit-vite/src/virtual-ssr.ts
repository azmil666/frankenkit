import { resolveSecurityConfig, type ResolvedFrankenKitSecurityConfig } from '@frankenkit/core';
import type { FrankenKitServerMode, ClientAssetManifest } from '@frankenkit/server';

export const VIRTUAL_SERVER_ENTRY_ID = 'virtual:frankenkit/server-entry';
export const RESOLVED_VIRTUAL_SERVER_ENTRY_ID = '\0virtual:frankenkit/server-entry';

export const VIRTUAL_CLIENT_MANIFEST_ID = 'virtual:frankenkit/client-manifest';
export const RESOLVED_VIRTUAL_CLIENT_MANIFEST_ID = '\0virtual:frankenkit/client-manifest';

/**
 * Generates the SSR server entry virtual module exporting `FrankenKitServerBuild`.
 */
export function generateVirtualServerEntryModule(
  base: string,
  security: ResolvedFrankenKitSecurityConfig = resolveSecurityConfig(),
  mode: FrankenKitServerMode = 'production',
): string {
  return [
    "import { createFrankenKitServerRenderer } from '@frankenkit/react/server';",
    "import { manifest, modules } from 'virtual:frankenkit/routes';",
    "import serverRoutes from 'virtual:frankenkit/server-routes';",
    "import clientManifest from 'virtual:frankenkit/client-manifest';",
    '',
    `export const base = ${JSON.stringify(base)};`,
    `export const mode = ${JSON.stringify(mode)};`,
    `export const security = ${JSON.stringify(security)};`,
    'export const render = createFrankenKitServerRenderer({ manifest });',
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
