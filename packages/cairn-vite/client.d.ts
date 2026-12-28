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
