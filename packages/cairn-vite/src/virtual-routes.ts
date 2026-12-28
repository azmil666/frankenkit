import path from 'node:path';
import type { RouteManifest, SpecialRouteDefinition } from '@cairn/router';

export const VIRTUAL_ROUTES_ID = 'virtual:cairn/routes';
export const RESOLVED_VIRTUAL_ROUTES_ID = '\0virtual:cairn/routes';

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
 * Generates deterministic ESM code for `virtual:cairn/routes` from a `RouteManifest`.
 * Emits only browser-safe lazy `() => import(...)` loaders with zero Node imports.
 */
export function generateVirtualRoutesModule(
  manifest: RouteManifest,
  routesDirAbsolute: string,
): string {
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
    `export const manifest = ${JSON.stringify(manifest, null, 2)};`,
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
