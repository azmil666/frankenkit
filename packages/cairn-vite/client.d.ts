declare module 'virtual:cairn/routes' {
  import type { RouteManifest, RouteModuleRegistry } from '@cairn/router';

  export const manifest: RouteManifest;
  export const modules: RouteModuleRegistry;

  const routes: {
    readonly manifest: RouteManifest;
    readonly modules: RouteModuleRegistry;
  };
  export default routes;
}

declare module 'virtual:cairn/client-manifest' {
  import type { ClientAssetManifest } from '@cairn/server';

  const clientManifest: ClientAssetManifest;
  export default clientManifest;
}

declare module 'virtual:cairn/server-entry' {
  import type { ResolvedCairnSecurityConfig } from '@cairn/core';
  import type {
    CairnServerBuild,
    CairnServerMode,
    ClientAssetManifest,
    ServerRenderer,
  } from '@cairn/server';
  import type { RouteManifest, RouteModuleRegistry } from '@cairn/router';

  export const manifest: RouteManifest;
  export const modules: RouteModuleRegistry;
  export const clientManifest: ClientAssetManifest;
  export const base: string;
  export const mode: CairnServerMode;
  export const security: ResolvedCairnSecurityConfig;
  export const render: ServerRenderer;
  export const build: CairnServerBuild;
  export default build;
}

declare module 'cairn/server-only' {}
declare module 'cairn/client-only' {}
