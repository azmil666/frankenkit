import path from 'node:path';
import type {
  ApiRouteDefinition,
  MiddlewareDefinition,
  RouteManifest,
  SpecialRouteDefinition,
} from '@frankenkit/router';

export const VIRTUAL_ROUTES_ID = 'virtual:frankenkit/routes';
export const RESOLVED_VIRTUAL_ROUTES_ID = '\0virtual:frankenkit/routes';
export const VIRTUAL_SERVER_ROUTES_ID = 'virtual:frankenkit/server-routes';
export const RESOLVED_VIRTUAL_SERVER_ROUTES_ID = '\0virtual:frankenkit/server-routes';

export const EMPTY_ROUTE_MANIFEST: RouteManifest = {
  routes: [],
  layouts: [],
  errors: [],
  notFounds: [],
};

function toPosixPath(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function renderLoaderMap(
  entries: ReadonlyArray<{ readonly id: string; readonly file: string }>,
  routesDirAbsolute: string,
): string {
  if (entries.length === 0) {
    return '{}';
  }
  const lines = entries.map((entry) => {
    const absImportPath = toPosixPath(path.resolve(routesDirAbsolute, entry.file));
    return `    ${JSON.stringify(entry.id)}: () => import(${JSON.stringify(absImportPath)}),`;
  });
  return `{\n${lines.join('\n')}\n  }`;
}

function sortById<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

/**
 * Generates deterministic ESM code for `virtual:frankenkit/routes` from a `RouteManifest`.
 * Emits only browser-safe lazy `() => import(...)` loaders with zero Node imports.
 */
export function generateVirtualRoutesModule(
  manifest: RouteManifest,
  routesDirAbsolute: string,
): string {
  const clientManifest: RouteManifest = {
    routes: manifest.routes.map((route) => ({
      id: route.id,
      path: route.path,
      file: route.file,
      segments: route.segments,
      paramNames: route.paramNames,
      parentId: route.parentId,
      layoutIds: route.layoutIds,
      errorId: route.errorId,
      notFoundId: route.notFoundId,
      isIndex: route.isIndex,
    })),
    layouts: manifest.layouts,
    errors: manifest.errors,
    notFounds: manifest.notFounds,
  };
  const routesMap = renderLoaderMap(sortById(manifest.routes), routesDirAbsolute);
  const layoutsMap = renderLoaderMap(
    sortById<SpecialRouteDefinition>(manifest.layouts),
    routesDirAbsolute,
  );
  const errorsMap = renderLoaderMap(
    sortById<SpecialRouteDefinition>(manifest.errors),
    routesDirAbsolute,
  );
  const notFoundsMap = renderLoaderMap(
    sortById<SpecialRouteDefinition>(manifest.notFounds),
    routesDirAbsolute,
  );

  return [
    `export const manifest = ${JSON.stringify(clientManifest, null, 2)};`,
    '',
    'export const modules = {',
    `  routes: ${routesMap},`,
    `  layouts: ${layoutsMap},`,
    `  errors: ${errorsMap},`,
    `  notFounds: ${notFoundsMap},`,
    '};',
    '',
    'export default { manifest, modules };',
    '',
  ].join('\n');
}

/**
 * Generates deterministic ESM code for `virtual:frankenkit/server-routes` from a `RouteManifest`.
 * Exposes API route and middleware metadata and lazy `() => import(...)` loaders for SSR/server only.
 */
export function generateVirtualServerRoutesModule(
  manifest: RouteManifest,
  routesDirAbsolute: string,
): string {
  const apiRoutes: readonly ApiRouteDefinition[] = manifest.apiRoutes ?? [];
  const middlewares: readonly MiddlewareDefinition[] = manifest.middlewares ?? [];
  const apiRoutesMap = renderLoaderMap(sortById(apiRoutes), routesDirAbsolute);
  const middlewaresMap = renderLoaderMap(sortById(middlewares), routesDirAbsolute);

  return [
    `export const apiRoutes = ${JSON.stringify(apiRoutes, null, 2)};`,
    `export const middlewares = ${JSON.stringify(middlewares, null, 2)};`,
    '',
    'export const modules = {',
    `  apiRoutes: ${apiRoutesMap},`,
    `  middlewares: ${middlewaresMap},`,
    '};',
    '',
    'export default { apiRoutes, middlewares, modules };',
    '',
  ].join('\n');
}
