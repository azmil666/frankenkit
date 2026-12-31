declare module 'virtual:frankenkit/routes' {
  import type { RouteManifest, RouteModuleRegistry } from '@frankenkit/router';

  export const manifest: RouteManifest;
  export const modules: RouteModuleRegistry;

  const routes: {
    readonly manifest: RouteManifest;
    readonly modules: RouteModuleRegistry;
  };
  export default routes;
}

declare module 'virtual:frankenkit/server-routes' {
  import type {
    ApiRouteDefinition,
    FrankenKitMiddleware,
    MiddlewareDefinition,
  } from '@frankenkit/router';

  export interface ServerRouteModuleRegistry {
    readonly apiRoutes: Readonly<Record<string, () => Promise<Record<string, unknown>>>>;
    readonly middlewares: Readonly<
      Record<
        string,
        () => Promise<{ readonly default?: FrankenKitMiddleware | readonly FrankenKitMiddleware[] }>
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

declare module 'virtual:frankenkit/client-manifest' {
  import type { ClientAssetManifest } from '@frankenkit/server';

  const clientManifest: ClientAssetManifest;
  export default clientManifest;
}

declare module 'virtual:frankenkit/server-entry' {
  import type { ResolvedFrankenKitSecurityConfig } from '@frankenkit/core';
  import type {
    FrankenKitServerBuild,
    FrankenKitServerMode,
    ClientAssetManifest,
    ServerRenderer,
  } from '@frankenkit/server';
  import type { RouteManifest, RouteModuleRegistry } from '@frankenkit/router';

  export const manifest: RouteManifest;
  export const modules: RouteModuleRegistry;
  export const clientManifest: ClientAssetManifest;
  export const base: string;
  export const mode: FrankenKitServerMode;
  export const security: ResolvedFrankenKitSecurityConfig;
  export const render: ServerRenderer;
  export const build: FrankenKitServerBuild;
  export default build;
}

declare module 'frankenkit/server-only' {}
declare module 'frankenkit/client-only' {}
