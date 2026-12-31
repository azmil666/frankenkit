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

declare module 'virtual:cairn/server-routes' {
  import type { ApiRouteDefinition, CairnMiddleware, MiddlewareDefinition } from '@cairn/router';

  export interface ServerRouteModuleRegistry {
    readonly apiRoutes: Readonly<Record<string, () => Promise<Record<string, unknown>>>>;
    readonly middlewares: Readonly<
      Record<
        string,
        () => Promise<{ readonly default?: CairnMiddleware | readonly CairnMiddleware[] }>
      >
    >;
  }

  export const apiRoutes: readonly ApiRouteDefinition[];
  export const middlewares: readonly MiddlewareDefinition[];
  export const modules: ServerRouteModuleRegistry;

  const serverRoutes: {
    readonly apiRoutes: readonly ApiRouteDefinition[];
    readonly middlewares: readonly MiddlewareDefinition[];
    readonly modules: ServerRouteModuleRegistry;
  };
  export default serverRoutes;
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
