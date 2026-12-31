import path from 'node:path';
import type { RouteManifest } from '@frankenkit/router';
import type { ClientAssetManifest, ClientRouteAssetEntry } from '@frankenkit/server';
import type { Manifest, ManifestChunk } from 'vite';

export interface BuildClientAssetManifestOptions {
  readonly viteManifest: Manifest;
  readonly routeManifest: RouteManifest;
  readonly projectRoot: string;
  readonly routesDirAbsolute: string;
  readonly base: string;
}

function toPosixPath(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

/**
 * Resolves a Vite manifest output path against the configured `base` URL.
 */
export function resolveAssetUrl(base: string, assetPath: string): string {
  const cleanAsset = assetPath.replace(/^\/+/, '');
  if (base === '' || base === '/') {
    return `/${cleanAsset}`;
  }
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${cleanAsset}`;
}

function collectTransitiveAssets(
  viteManifest: Manifest,
  rootKey: string,
  base: string,
): { readonly css: string[]; readonly preloads: string[] } {
  const css: string[] = [];
  const cssSeen = new Set<string>();
  const preloads: string[] = [];
  const preloadSeen = new Set<string>();
  const visited = new Set<string>();

  function visit(key: string, isRoot: boolean): void {
    if (visited.has(key)) {
      return;
    }
    visited.add(key);

    const chunk: ManifestChunk | undefined = viteManifest[key];
    if (!chunk) {
      return;
    }

    if (!isRoot && chunk.file) {
      const preloadUrl = resolveAssetUrl(base, chunk.file);
      if (!preloadSeen.has(preloadUrl)) {
        preloadSeen.add(preloadUrl);
        preloads.push(preloadUrl);
      }
    }

    if (chunk.css) {
      for (const cssFile of chunk.css) {
        const cssUrl = resolveAssetUrl(base, cssFile);
        if (!cssSeen.has(cssUrl)) {
          cssSeen.add(cssUrl);
          css.push(cssUrl);
        }
      }
    }

    if (chunk.imports) {
      for (const importedKey of chunk.imports) {
        visit(importedKey, false);
      }
    }
  }

  visit(rootKey, true);
  return { css, preloads };
}

function findEntryChunkKey(viteManifest: Manifest): string | undefined {
  if (viteManifest['index.html']?.isEntry) {
    return 'index.html';
  }
  const entryKeys = Object.keys(viteManifest)
    .filter((key) => viteManifest[key]?.isEntry === true)
    .sort((a, b) => a.localeCompare(b, 'en'));
  return entryKeys[0];
}

/**
 * Maps a Vite client `.vite/manifest.json` and FrankenKit `RouteManifest` into a `ClientAssetManifest`
 * suitable for SSR document rendering and modulepreload emission.
 */
export function buildClientAssetManifest(
  options: BuildClientAssetManifestOptions,
): ClientAssetManifest {
  const { viteManifest, routeManifest, projectRoot, routesDirAbsolute, base } = options;

  const entryKey = findEntryChunkKey(viteManifest);
  const entryChunk = entryKey !== undefined ? viteManifest[entryKey] : undefined;
  const entryScript = entryChunk !== undefined ? resolveAssetUrl(base, entryChunk.file) : '';
  const entryStyles =
    entryKey !== undefined ? collectTransitiveAssets(viteManifest, entryKey, base).css : [];

  const routes: Record<string, ClientRouteAssetEntry> = {};
  const allRouteEntries = [
    ...routeManifest.routes,
    ...routeManifest.layouts,
    ...routeManifest.errors,
    ...routeManifest.notFounds,
  ].sort((a, b) => a.id.localeCompare(b.id, 'en'));

  for (const entry of allRouteEntries) {
    const absFile = path.resolve(routesDirAbsolute, entry.file);
    const manifestKey = toPosixPath(path.relative(projectRoot, absFile));
    const chunk = viteManifest[manifestKey];
    if (!chunk) {
      continue;
    }
    const { css, preloads } = collectTransitiveAssets(viteManifest, manifestKey, base);
    routes[entry.id] = {
      js: [resolveAssetUrl(base, chunk.file)],
      css,
      preloads,
    };
  }

  return {
    entryScript,
    entryStyles,
    routes,
  };
}
