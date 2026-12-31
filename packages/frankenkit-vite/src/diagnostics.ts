import path from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import type { RouteManifest } from '@frankenkit/router';
import { scanRoutes } from '@frankenkit/router/scanner';

/**
 * Raw, gzip, and Brotli byte sizes for a bundle payload or emitted asset.
 * Compression is always computed from actual emitted asset bytes, never from
 * pre-minification `renderedLength` estimates.
 */
export interface BundleByteSizes {
  readonly rawBytes: number;
  readonly gzipBytes: number;
  readonly brotliBytes: number;
}

/**
 * Classification of an emitted client asset.
 */
export type DiagnosticsAssetKind = 'js' | 'css';

/**
 * Single emitted client JS or CSS asset with measured byte sizes.
 */
export interface DiagnosticsAssetInfo extends BundleByteSizes {
  readonly fileName: string;
  readonly kind: DiagnosticsAssetKind;
}

/**
 * Non-JS/CSS emitted build artifact (e.g. HTML, source maps, static assets)
 * reported separately from route JS/CSS payload totals.
 */
export interface DiagnosticsOtherAssetInfo {
  readonly fileName: string;
  readonly kind: 'html' | 'sourcemap' | 'asset';
  readonly rawBytes: number;
}

/**
 * Deduplicated payload metric containing its asset list and summed sizes.
 */
export interface DiagnosticsPayloadMetric {
  readonly sizes: BundleByteSizes;
  readonly assets: readonly DiagnosticsAssetInfo[];
}

/**
 * Shared client asset used by two or more routes (excluding initial entry assets).
 */
export interface DiagnosticsSharedAsset extends DiagnosticsAssetInfo {
  readonly referencedBy: readonly string[];
}

/**
 * Shared payload metric across multiple routes.
 */
export interface DiagnosticsSharedPayloadMetric {
  readonly sizes: BundleByteSizes;
  readonly assets: readonly DiagnosticsSharedAsset[];
}

/**
 * Entry chunk diagnostics for a single `isEntry` output chunk.
 */
export interface DiagnosticsEntryInfo {
  readonly fileName: string;
  readonly name: string;
  readonly facadeModuleId: string | null;
  readonly eager: DiagnosticsPayloadMetric;
  readonly lazy: DiagnosticsPayloadMetric;
}

/**
 * Route-to-chunk mapping status.
 */
export type RouteChunkMappingStatus = 'mapped' | 'inlined' | 'ambiguous' | 'missing';

/**
 * How a route associates with application entry (`isEntry`) chunks.
 */
export type RouteEntryAssociation = 'single' | 'multiple' | 'none';

/**
 * Per-route bundle diagnostics covering all five payload perspectives.
 */
export interface DiagnosticsRouteInfo {
  readonly id: string;
  readonly path: string;
  readonly file: string;
  readonly layoutIds: readonly string[];
  readonly mappingStatus: RouteChunkMappingStatus;
  readonly entryAssociation: RouteEntryAssociation;
  readonly servingEntries: readonly string[];
  readonly matchedChunks: readonly string[];
  readonly exclusive: DiagnosticsPayloadMetric;
  readonly sharedAssets: readonly string[];
  readonly reachableEager: DiagnosticsPayloadMetric;
  readonly lazy: DiagnosticsPayloadMetric;
}

/**
 * Special route module (`_layout`, `_error`, `_not-found`) chunk mapping.
 */
export interface DiagnosticsSpecialModuleInfo {
  readonly kind: 'layout' | 'error' | 'not-found';
  readonly id: string;
  readonly file: string;
  readonly mappingStatus: RouteChunkMappingStatus;
  readonly matchedChunks: readonly string[];
}

/**
 * Package-level module attribution aggregated from `OutputChunk.modules`.
 * `renderedLength` is pre-compression module code length, not compressed bytes.
 */
export interface DiagnosticsPackageAttribution {
  readonly packageName: string;
  readonly renderedLength: number;
  readonly moduleCount: number;
  readonly chunks: readonly string[];
}

/**
 * Module whose package or application origin could not be reliably determined.
 */
export interface DiagnosticsUnknownModule {
  readonly id: string;
  readonly renderedLength: number;
  readonly chunkFileName: string;
  readonly reason: 'virtual-module' | 'missing-node-modules-path' | 'unrecognized-id';
}

/**
 * Warning emitted when the same npm package name is bundled from multiple
 * distinct `node_modules` directory paths.
 */
export interface DiagnosticsDuplicatePackage {
  readonly packageName: string;
  readonly locations: readonly string[];
}

/**
 * Runtime metadata recorded alongside diagnostics so compressed sizes can be
 * interpreted across Node.js / zlib / Brotli toolchains.
 */
export interface DiagnosticsRuntimeMetadata {
  readonly nodeVersion: string | null;
  readonly zlibVersion: string | null;
  readonly brotliVersion: string | null;
}

/**
 * Complete route-level bundle diagnostics report for a FrankenKit client build.
 */
export interface FrankenKitBundleDiagnostics {
  readonly ssr: boolean;
  readonly mode: string;
  readonly base: string;
  readonly runtime: DiagnosticsRuntimeMetadata;
  readonly entries: readonly DiagnosticsEntryInfo[];
  readonly initialEntry: DiagnosticsPayloadMetric;
  readonly shared: DiagnosticsSharedPayloadMetric;
  readonly routes: readonly DiagnosticsRouteInfo[];
  readonly specialModules: readonly DiagnosticsSpecialModuleInfo[];
  readonly lazy: DiagnosticsPayloadMetric;
  readonly unattributedClientAssets: readonly DiagnosticsAssetInfo[];
  readonly otherAssets: readonly DiagnosticsOtherAssetInfo[];
  readonly totals: {
    readonly uniqueClientAssets: DiagnosticsPayloadMetric;
    readonly chunkCount: number;
    readonly cssAssetCount: number;
    readonly otherAssetCount: number;
  };
  readonly attribution: {
    readonly packages: readonly DiagnosticsPackageAttribution[];
    readonly appRenderedLength: number;
    readonly appModuleCount: number;
    readonly unknownModules: readonly DiagnosticsUnknownModule[];
    readonly duplicatePackages: readonly DiagnosticsDuplicatePackage[];
    readonly note: string;
  };
  readonly warnings: readonly string[];
}

interface RawRenderedModule {
  readonly renderedLength?: number;
}

interface RawViteMetadata {
  readonly importedCss?: ReadonlySet<string>;
}

interface RawOutputChunk {
  readonly type: 'chunk';
  readonly fileName: string;
  readonly name: string;
  readonly code: string;
  readonly isEntry: boolean;
  readonly facadeModuleId: string | null;
  readonly moduleIds?: readonly string[];
  readonly imports: readonly string[];
  readonly dynamicImports: readonly string[];
  readonly modules?: Readonly<Record<string, RawRenderedModule>>;
  readonly viteMetadata?: RawViteMetadata;
}

interface RawOutputAsset {
  readonly type: 'asset';
  readonly fileName: string;
  readonly source: string | Uint8Array;
}

interface RawRollupOutput {
  readonly output: readonly (RawOutputChunk | RawOutputAsset)[];
}

export interface ComputeBundleDiagnosticsOptions {
  readonly output: RawRollupOutput | readonly RawRollupOutput[];
  readonly root: string;
  readonly routesDirAbsolute: string;
  readonly ssr: boolean;
  readonly mode: string;
  readonly base: string;
  readonly manifest?: RouteManifest;
}

const ZERO_SIZES: BundleByteSizes = {
  rawBytes: 0,
  gzipBytes: 0,
  brotliBytes: 0,
};

function toPosixPath(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function stripQueryAndHash(id: string): string {
  const queryIdx = id.indexOf('?');
  const hashIdx = id.indexOf('#');
  let end = id.length;
  if (queryIdx !== -1 && queryIdx < end) {
    end = queryIdx;
  }
  if (hashIdx !== -1 && hashIdx < end) {
    end = hashIdx;
  }
  return id.slice(0, end);
}

function normalizeFsId(id: string): string {
  const cleaned = toPosixPath(stripQueryAndHash(id));
  return process.platform === 'win32' ? cleaned.toLowerCase() : cleaned;
}

function isJsFileName(fileName: string): boolean {
  return fileName.endsWith('.js') || fileName.endsWith('.mjs') || fileName.endsWith('.cjs');
}

function isCssFileName(fileName: string): boolean {
  return fileName.endsWith('.css');
}

function measureBuffer(buffer: Buffer): BundleByteSizes {
  return {
    rawBytes: buffer.byteLength,
    gzipBytes: gzipSync(buffer).byteLength,
    brotliBytes: brotliCompressSync(buffer).byteLength,
  };
}

function sumSizes(assets: readonly DiagnosticsAssetInfo[]): BundleByteSizes {
  let rawBytes = 0;
  let gzipBytes = 0;
  let brotliBytes = 0;
  for (const asset of assets) {
    rawBytes += asset.rawBytes;
    gzipBytes += asset.gzipBytes;
    brotliBytes += asset.brotliBytes;
  }
  return { rawBytes, gzipBytes, brotliBytes };
}

function buildMetric(
  fileNames: ReadonlySet<string>,
  clientAssetsByFileName: ReadonlyMap<string, DiagnosticsAssetInfo>,
): DiagnosticsPayloadMetric {
  const assets: DiagnosticsAssetInfo[] = [];
  for (const fileName of [...fileNames].sort((a, b) => a.localeCompare(b, 'en'))) {
    const info = clientAssetsByFileName.get(fileName);
    if (info) {
      assets.push(info);
    }
  }
  return {
    sizes: sumSizes(assets),
    assets,
  };
}

function collectEagerGraph(
  seedChunkFileNames: readonly string[],
  chunksByFileName: ReadonlyMap<string, RawOutputChunk>,
  clientAssetsByFileName: ReadonlyMap<string, DiagnosticsAssetInfo>,
): { readonly chunks: Set<string>; readonly assets: Set<string> } {
  const visitedChunks = new Set<string>();
  const assets = new Set<string>();
  const queue = [...seedChunkFileNames];

  while (queue.length > 0) {
    const currentFile = queue.shift();
    if (!currentFile || visitedChunks.has(currentFile)) {
      continue;
    }
    const chunk = chunksByFileName.get(currentFile);
    if (!chunk) {
      continue;
    }
    visitedChunks.add(currentFile);
    if (clientAssetsByFileName.has(currentFile)) {
      assets.add(currentFile);
    }
    const importedCss = chunk.viteMetadata?.importedCss;
    if (importedCss) {
      for (const cssFile of importedCss) {
        if (clientAssetsByFileName.has(cssFile)) {
          assets.add(cssFile);
        }
      }
    }
    for (const dep of chunk.imports) {
      if (!visitedChunks.has(dep) && chunksByFileName.has(dep)) {
        queue.push(dep);
      }
    }
  }

  return { chunks: visitedChunks, assets };
}

function collectDynamicGraphAssets(
  eagerChunkFileNames: ReadonlySet<string>,
  excludedEagerAssets: ReadonlySet<string>,
  chunksByFileName: ReadonlyMap<string, RawOutputChunk>,
  clientAssetsByFileName: ReadonlyMap<string, DiagnosticsAssetInfo>,
): Set<string> {
  const dynamicSeeds: string[] = [];
  for (const chunkFile of eagerChunkFileNames) {
    const chunk = chunksByFileName.get(chunkFile);
    if (!chunk) {
      continue;
    }
    for (const dyn of chunk.dynamicImports) {
      if (chunksByFileName.has(dyn)) {
        dynamicSeeds.push(dyn);
      }
    }
  }

  const visitedDynamicChunks = new Set<string>();
  const lazyAssets = new Set<string>();
  const queue = [...dynamicSeeds];

  while (queue.length > 0) {
    const currentFile = queue.shift();
    if (!currentFile || visitedDynamicChunks.has(currentFile)) {
      continue;
    }
    const chunk = chunksByFileName.get(currentFile);
    if (!chunk) {
      continue;
    }
    visitedDynamicChunks.add(currentFile);

    if (clientAssetsByFileName.has(currentFile) && !excludedEagerAssets.has(currentFile)) {
      lazyAssets.add(currentFile);
    }
    const importedCss = chunk.viteMetadata?.importedCss;
    if (importedCss) {
      for (const cssFile of importedCss) {
        if (clientAssetsByFileName.has(cssFile) && !excludedEagerAssets.has(cssFile)) {
          lazyAssets.add(cssFile);
        }
      }
    }

    for (const dep of chunk.imports) {
      if (!visitedDynamicChunks.has(dep) && chunksByFileName.has(dep)) {
        queue.push(dep);
      }
    }
    for (const dyn of chunk.dynamicImports) {
      if (!visitedDynamicChunks.has(dyn) && chunksByFileName.has(dyn)) {
        queue.push(dyn);
      }
    }
  }

  return lazyAssets;
}

function collectAllReachableChunks(
  seedChunkFileNames: readonly string[],
  chunksByFileName: ReadonlyMap<string, RawOutputChunk>,
): Set<string> {
  const visited = new Set<string>();
  const queue = [...seedChunkFileNames];

  while (queue.length > 0) {
    const currentFile = queue.shift();
    if (!currentFile || visited.has(currentFile)) {
      continue;
    }
    const chunk = chunksByFileName.get(currentFile);
    if (!chunk) {
      continue;
    }
    visited.add(currentFile);
    for (const dep of chunk.imports) {
      if (!visited.has(dep) && chunksByFileName.has(dep)) {
        queue.push(dep);
      }
    }
    for (const dyn of chunk.dynamicImports) {
      if (!visited.has(dyn) && chunksByFileName.has(dyn)) {
        queue.push(dyn);
      }
    }
  }

  return visited;
}

interface ParsedModuleOrigin {
  readonly kind: 'package' | 'app' | 'unknown';
  readonly packageName?: string;
  readonly packageRoot?: string;
  readonly reason?: DiagnosticsUnknownModule['reason'];
}

function classifyModuleOrigin(rawId: string, normalizedRoot: string): ParsedModuleOrigin {
  if (!rawId || rawId.startsWith('\0')) {
    return { kind: 'unknown', reason: 'virtual-module' };
  }
  const cleanId = normalizeFsId(rawId);
  if (!cleanId) {
    return { kind: 'unknown', reason: 'unrecognized-id' };
  }

  const marker = '/node_modules/';
  const lastNmIdx = cleanId.lastIndexOf(marker);
  if (lastNmIdx !== -1) {
    const afterNm = cleanId.slice(lastNmIdx + marker.length);
    const parts = afterNm.split('/').filter(Boolean);
    if (parts.length === 0) {
      return { kind: 'unknown', reason: 'missing-node-modules-path' };
    }
    const first = parts[0] ?? '';
    if (first.startsWith('@')) {
      const second = parts[1];
      if (!second) {
        return { kind: 'unknown', reason: 'missing-node-modules-path' };
      }
      const pkgName = `${first}/${second}`;
      return {
        kind: 'package',
        packageName: pkgName,
        packageRoot: `${cleanId.slice(0, lastNmIdx + marker.length)}${pkgName}`,
      };
    }
    return {
      kind: 'package',
      packageName: first,
      packageRoot: `${cleanId.slice(0, lastNmIdx + marker.length)}${first}`,
    };
  }

  if (
    cleanId.startsWith(`${normalizedRoot}/`) ||
    cleanId === normalizedRoot ||
    cleanId.startsWith('/') ||
    /^[a-z]:\//i.test(cleanId)
  ) {
    return { kind: 'app' };
  }

  return { kind: 'unknown', reason: 'unrecognized-id' };
}

function mapModuleToChunks(
  absFilePath: string,
  chunksByFacade: ReadonlyMap<string, readonly RawOutputChunk[]>,
  chunksByModuleId: ReadonlyMap<string, readonly RawOutputChunk[]>,
): { readonly status: RouteChunkMappingStatus; readonly chunkFileNames: readonly string[] } {
  const key = normalizeFsId(absFilePath);
  const facadeMatches = chunksByFacade.get(key) ?? [];
  if (facadeMatches.length === 1 && facadeMatches[0]) {
    return { status: 'mapped', chunkFileNames: [facadeMatches[0].fileName] };
  }
  if (facadeMatches.length > 1) {
    return {
      status: 'ambiguous',
      chunkFileNames: facadeMatches.map((c) => c.fileName).sort((a, b) => a.localeCompare(b, 'en')),
    };
  }

  const moduleMatches = chunksByModuleId.get(key) ?? [];
  if (moduleMatches.length === 1 && moduleMatches[0]) {
    return { status: 'inlined', chunkFileNames: [moduleMatches[0].fileName] };
  }
  if (moduleMatches.length > 1) {
    return {
      status: 'ambiguous',
      chunkFileNames: moduleMatches.map((c) => c.fileName).sort((a, b) => a.localeCompare(b, 'en')),
    };
  }

  return { status: 'missing', chunkFileNames: [] };
}

async function resolveRouteManifest(
  routesDirAbsolute: string,
  provided?: RouteManifest,
): Promise<RouteManifest> {
  if (provided) {
    return provided;
  }
  try {
    return await scanRoutes(routesDirAbsolute);
  } catch {
    return { routes: [], layouts: [], errors: [], notFounds: [] };
  }
}

function isRollupOutputArray(
  value: RawRollupOutput | readonly RawRollupOutput[],
): value is readonly RawRollupOutput[] {
  return Array.isArray(value);
}

/**
 * Computes route-level bundle diagnostics from in-memory Vite/Rolldown
 * `buildProject()` output without requiring `.vite/manifest.json` on disk.
 */
export async function computeBundleDiagnostics(
  options: ComputeBundleDiagnosticsOptions,
): Promise<FrankenKitBundleDiagnostics> {
  const outputs: readonly RawRollupOutput[] = isRollupOutputArray(options.output)
    ? options.output
    : [options.output];
  const chunksByFileName = new Map<string, RawOutputChunk>();
  const clientAssetsByFileName = new Map<string, DiagnosticsAssetInfo>();
  const otherAssets: DiagnosticsOtherAssetInfo[] = [];

  for (const rollupOutput of outputs) {
    for (const item of rollupOutput.output) {
      if (item.type === 'chunk') {
        chunksByFileName.set(item.fileName, item);
        if (isJsFileName(item.fileName)) {
          const sizes = measureBuffer(Buffer.from(item.code, 'utf8'));
          clientAssetsByFileName.set(item.fileName, {
            fileName: item.fileName,
            kind: 'js',
            ...sizes,
          });
        }
      } else {
        const buf =
          typeof item.source === 'string'
            ? Buffer.from(item.source, 'utf8')
            : Buffer.from(item.source);
        if (isCssFileName(item.fileName)) {
          const sizes = measureBuffer(buf);
          clientAssetsByFileName.set(item.fileName, {
            fileName: item.fileName,
            kind: 'css',
            ...sizes,
          });
        } else {
          const kind = item.fileName.endsWith('.map')
            ? 'sourcemap'
            : item.fileName.endsWith('.html')
              ? 'html'
              : 'asset';
          otherAssets.push({
            fileName: item.fileName,
            kind,
            rawBytes: buf.byteLength,
          });
        }
      }
    }
  }

  otherAssets.sort((a, b) => a.fileName.localeCompare(b.fileName, 'en'));

  const chunksByFacade = new Map<string, RawOutputChunk[]>();
  const chunksByModuleId = new Map<string, RawOutputChunk[]>();

  for (const chunk of chunksByFileName.values()) {
    if (chunk.facadeModuleId) {
      const facadeKey = normalizeFsId(chunk.facadeModuleId);
      const list = chunksByFacade.get(facadeKey) ?? [];
      list.push(chunk);
      chunksByFacade.set(facadeKey, list);
    }
    const moduleIds = chunk.moduleIds ?? Object.keys(chunk.modules ?? {});
    for (const modId of moduleIds) {
      const modKey = normalizeFsId(modId);
      const list = chunksByModuleId.get(modKey) ?? [];
      list.push(chunk);
      chunksByModuleId.set(modKey, list);
    }
  }

  // 1. Entry chunks & Initial Entry Payload
  const entryChunks = [...chunksByFileName.values()]
    .filter((chunk) => chunk.isEntry)
    .sort((a, b) => a.fileName.localeCompare(b.fileName, 'en'));

  interface EntryGraphInfo {
    readonly fileName: string;
    readonly eagerChunks: ReadonlySet<string>;
    readonly eagerAssets: ReadonlySet<string>;
    readonly allReachableChunks: ReadonlySet<string>;
  }

  const initialEntryAssets = new Set<string>();
  const entryGraphs: EntryGraphInfo[] = [];
  const entries: DiagnosticsEntryInfo[] = [];

  for (const entryChunk of entryChunks) {
    const eager = collectEagerGraph(
      [entryChunk.fileName],
      chunksByFileName,
      clientAssetsByFileName,
    );
    for (const asset of eager.assets) {
      initialEntryAssets.add(asset);
    }
    const allReachableChunks = collectAllReachableChunks([entryChunk.fileName], chunksByFileName);
    entryGraphs.push({
      fileName: entryChunk.fileName,
      eagerChunks: eager.chunks,
      eagerAssets: eager.assets,
      allReachableChunks,
    });
    const entryLazyAssets = collectDynamicGraphAssets(
      eager.chunks,
      eager.assets,
      chunksByFileName,
      clientAssetsByFileName,
    );
    entries.push({
      fileName: entryChunk.fileName,
      name: entryChunk.name,
      facadeModuleId: entryChunk.facadeModuleId,
      eager: buildMetric(eager.assets, clientAssetsByFileName),
      lazy: buildMetric(entryLazyAssets, clientAssetsByFileName),
    });
  }

  const initialEntry = buildMetric(initialEntryAssets, clientAssetsByFileName);
  const warnings: string[] = [];
  if (entryChunks.length === 0) {
    warnings.push('No entry chunk (isEntry === true) was found in the client build output.');
  }

  // 2. Route manifest mapping (routes, layouts, errors, notFounds)
  const manifest = await resolveRouteManifest(options.routesDirAbsolute, options.manifest);

  const layoutMappingById = new Map<
    string,
    { readonly status: RouteChunkMappingStatus; readonly chunkFileNames: readonly string[] }
  >();
  const specialModules: DiagnosticsSpecialModuleInfo[] = [];

  for (const layout of manifest.layouts) {
    const abs = path.resolve(options.routesDirAbsolute, layout.file);
    const mapped = mapModuleToChunks(abs, chunksByFacade, chunksByModuleId);
    layoutMappingById.set(layout.id, mapped);
    specialModules.push({
      kind: 'layout',
      id: layout.id,
      file: layout.file,
      mappingStatus: mapped.status,
      matchedChunks: mapped.chunkFileNames,
    });
  }
  for (const errMod of manifest.errors) {
    const abs = path.resolve(options.routesDirAbsolute, errMod.file);
    const mapped = mapModuleToChunks(abs, chunksByFacade, chunksByModuleId);
    specialModules.push({
      kind: 'error',
      id: errMod.id,
      file: errMod.file,
      mappingStatus: mapped.status,
      matchedChunks: mapped.chunkFileNames,
    });
  }
  for (const nfMod of manifest.notFounds) {
    const abs = path.resolve(options.routesDirAbsolute, nfMod.file);
    const mapped = mapModuleToChunks(abs, chunksByFacade, chunksByModuleId);
    specialModules.push({
      kind: 'not-found',
      id: nfMod.id,
      file: nfMod.file,
      mappingStatus: mapped.status,
      matchedChunks: mapped.chunkFileNames,
    });
  }

  interface RouteIntermediate {
    readonly id: string;
    readonly path: string;
    readonly file: string;
    readonly layoutIds: readonly string[];
    readonly mappingStatus: RouteChunkMappingStatus;
    readonly entryAssociation: RouteEntryAssociation;
    readonly servingEntries: readonly string[];
    readonly matchedChunks: readonly string[];
    readonly routeSpecificEagerAssets: ReadonlySet<string>;
    readonly reachableEagerAssets: ReadonlySet<string>;
    readonly lazyAssets: ReadonlySet<string>;
  }

  const routeIntermediates: RouteIntermediate[] = [];
  const assetRouteRefs = new Map<string, string[]>();
  const allEagerAssetsAcrossApp = new Set<string>(initialEntryAssets);
  const allLazyAssetsAcrossApp = new Set<string>();

  for (const route of [...manifest.routes].sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
    const abs = path.resolve(options.routesDirAbsolute, route.file);
    const mapped = mapModuleToChunks(abs, chunksByFacade, chunksByModuleId);

    if (mapped.status === 'missing') {
      warnings.push(
        `Route "${route.id}" (${route.file}) did not match any emitted chunk; its route-specific payload cannot be attributed and no entry association was inferred from layouts.`,
      );
    } else if (mapped.status === 'ambiguous') {
      warnings.push(
        `Route "${route.id}" (${route.file}) matched multiple chunks (${mapped.chunkFileNames.join(', ')}); reporting union conservatively.`,
      );
    }

    const seedChunks = [...mapped.chunkFileNames];
    for (const layoutId of route.layoutIds) {
      const layoutMapped = layoutMappingById.get(layoutId);
      if (layoutMapped) {
        seedChunks.push(...layoutMapped.chunkFileNames);
      }
    }

    const associatedEntries =
      mapped.chunkFileNames.length > 0
        ? entryGraphs.filter((entry) =>
            mapped.chunkFileNames.some((chunkFile) => entry.allReachableChunks.has(chunkFile)),
          )
        : [];
    const entryAssociation: RouteEntryAssociation =
      associatedEntries.length === 1
        ? 'single'
        : associatedEntries.length > 1
          ? 'multiple'
          : 'none';
    const servingEntries = associatedEntries.map((e) => e.fileName);

    if (entryAssociation === 'multiple') {
      warnings.push(
        `Route "${route.id}" (${route.file}) is reachable from multiple application entries (${servingEntries.join(', ')}); reporting union of associated entries conservatively.`,
      );
    } else if (
      entryAssociation === 'none' &&
      entryChunks.length > 0 &&
      mapped.status !== 'missing'
    ) {
      warnings.push(
        `Route "${route.id}" (${route.file}) is not reachable from any application entry chunk; entry assets are not attributed.`,
      );
    }

    const servingEntryAssets = new Set<string>();
    const servingEntryChunks = new Set<string>();
    for (const entry of associatedEntries) {
      for (const asset of entry.eagerAssets) {
        servingEntryAssets.add(asset);
      }
      for (const chunkFile of entry.eagerChunks) {
        servingEntryChunks.add(chunkFile);
      }
    }

    const routeGraph = collectEagerGraph(seedChunks, chunksByFileName, clientAssetsByFileName);
    const reachableEagerAssets = new Set<string>(servingEntryAssets);
    const routeSpecificEagerAssets = new Set<string>();

    for (const asset of routeGraph.assets) {
      reachableEagerAssets.add(asset);
      allEagerAssetsAcrossApp.add(asset);
      if (!servingEntryAssets.has(asset)) {
        routeSpecificEagerAssets.add(asset);
        const refs = assetRouteRefs.get(asset) ?? [];
        refs.push(route.id);
        assetRouteRefs.set(asset, refs);
      }
    }

    const combinedEagerChunks = new Set<string>([...servingEntryChunks, ...routeGraph.chunks]);
    const lazyAssets = collectDynamicGraphAssets(
      combinedEagerChunks,
      reachableEagerAssets,
      chunksByFileName,
      clientAssetsByFileName,
    );

    for (const lazyAsset of lazyAssets) {
      allLazyAssetsAcrossApp.add(lazyAsset);
    }

    routeIntermediates.push({
      id: route.id,
      path: route.path,
      file: route.file,
      layoutIds: route.layoutIds,
      mappingStatus: mapped.status,
      entryAssociation,
      servingEntries,
      matchedChunks: mapped.chunkFileNames,
      routeSpecificEagerAssets,
      reachableEagerAssets,
      lazyAssets,
    });
  }

  // Also include entry-level dynamic imports and special-module graphs in attribution tracking
  for (const entryInfo of entries) {
    for (const lazyAsset of entryInfo.lazy.assets) {
      allLazyAssetsAcrossApp.add(lazyAsset.fileName);
    }
  }
  const specialAttributedAssets = new Set<string>();
  for (const special of specialModules) {
    if (special.matchedChunks.length > 0) {
      const specialGraph = collectEagerGraph(
        special.matchedChunks,
        chunksByFileName,
        clientAssetsByFileName,
      );
      for (const asset of specialGraph.assets) {
        specialAttributedAssets.add(asset);
      }
      const specialLazy = collectDynamicGraphAssets(
        specialGraph.chunks,
        new Set([...allEagerAssetsAcrossApp, ...specialGraph.assets]),
        chunksByFileName,
        clientAssetsByFileName,
      );
      for (const lazyAsset of specialLazy) {
        allLazyAssetsAcrossApp.add(lazyAsset);
      }
    }
  }

  // 3. Shared vs. Route-Exclusive Payload
  const sharedAssetSet = new Set<string>();
  const sharedAssets: DiagnosticsSharedAsset[] = [];

  for (const [assetFile, refs] of [...assetRouteRefs.entries()].sort(([a], [b]) =>
    a.localeCompare(b, 'en'),
  )) {
    if (refs.length >= 2) {
      sharedAssetSet.add(assetFile);
      const info = clientAssetsByFileName.get(assetFile);
      if (info) {
        sharedAssets.push({
          ...info,
          referencedBy: [...refs].sort((a, b) => a.localeCompare(b, 'en')),
        });
      }
    }
  }

  const routes: DiagnosticsRouteInfo[] = routeIntermediates.map((r) => {
    const exclusiveSet = new Set<string>();
    const routeSharedAssets: string[] = [];
    for (const asset of r.routeSpecificEagerAssets) {
      if (sharedAssetSet.has(asset)) {
        routeSharedAssets.push(asset);
      } else {
        exclusiveSet.add(asset);
      }
    }
    routeSharedAssets.sort((a, b) => a.localeCompare(b, 'en'));

    return {
      id: r.id,
      path: r.path,
      file: r.file,
      layoutIds: r.layoutIds,
      mappingStatus: r.mappingStatus,
      entryAssociation: r.entryAssociation,
      servingEntries: r.servingEntries,
      matchedChunks: r.matchedChunks,
      exclusive: buildMetric(exclusiveSet, clientAssetsByFileName),
      sharedAssets: routeSharedAssets,
      reachableEager: buildMetric(r.reachableEagerAssets, clientAssetsByFileName),
      lazy: buildMetric(r.lazyAssets, clientAssetsByFileName),
    };
  });

  // Top-level lazy metric excludes any asset reachable eagerly anywhere in the app
  const pureLazyAssets = new Set<string>();
  for (const lazyAsset of allLazyAssetsAcrossApp) {
    if (!allEagerAssetsAcrossApp.has(lazyAsset)) {
      pureLazyAssets.add(lazyAsset);
    }
  }

  const allAccountedAssets = new Set<string>([
    ...allEagerAssetsAcrossApp,
    ...pureLazyAssets,
    ...specialAttributedAssets,
  ]);
  const unattributedFileNames = new Set<string>();
  for (const fileName of clientAssetsByFileName.keys()) {
    if (!allAccountedAssets.has(fileName)) {
      unattributedFileNames.add(fileName);
    }
  }

  // 4. Module & package attribution
  const normalizedRoot = normalizeFsId(options.root);
  const pkgStats = new Map<
    string,
    { renderedLength: number; moduleCount: number; chunks: Set<string>; locations: Set<string> }
  >();
  let appRenderedLength = 0;
  let appModuleCount = 0;
  const unknownModules: DiagnosticsUnknownModule[] = [];

  for (const chunk of chunksByFileName.values()) {
    for (const [modId, modInfo] of Object.entries(chunk.modules ?? {})) {
      const renderedLength =
        typeof modInfo.renderedLength === 'number' && Number.isFinite(modInfo.renderedLength)
          ? modInfo.renderedLength
          : 0;
      const origin = classifyModuleOrigin(modId, normalizedRoot);

      if (origin.kind === 'package' && origin.packageName) {
        const entry = pkgStats.get(origin.packageName) ?? {
          renderedLength: 0,
          moduleCount: 0,
          chunks: new Set<string>(),
          locations: new Set<string>(),
        };
        entry.renderedLength += renderedLength;
        entry.moduleCount += 1;
        entry.chunks.add(chunk.fileName);
        if (origin.packageRoot) {
          entry.locations.add(origin.packageRoot);
        }
        pkgStats.set(origin.packageName, entry);
      } else if (origin.kind === 'app') {
        appRenderedLength += renderedLength;
        appModuleCount += 1;
      } else {
        unknownModules.push({
          id: modId,
          renderedLength,
          chunkFileName: chunk.fileName,
          reason: origin.reason ?? 'unrecognized-id',
        });
      }
    }
  }

  const packages: DiagnosticsPackageAttribution[] = [...pkgStats.entries()]
    .map(([packageName, data]) => ({
      packageName,
      renderedLength: data.renderedLength,
      moduleCount: data.moduleCount,
      chunks: [...data.chunks].sort((a, b) => a.localeCompare(b, 'en')),
    }))
    .sort(
      (a, b) => b.renderedLength - a.renderedLength || a.packageName.localeCompare(b.packageName),
    );

  const duplicatePackages: DiagnosticsDuplicatePackage[] = [...pkgStats.entries()]
    .filter(([, data]) => data.locations.size > 1)
    .map(([packageName, data]) => ({
      packageName,
      locations: [...data.locations].sort((a, b) => a.localeCompare(b, 'en')),
    }))
    .sort((a, b) => a.packageName.localeCompare(b.packageName, 'en'));

  unknownModules.sort(
    (a, b) => b.renderedLength - a.renderedLength || a.id.localeCompare(b.id, 'en'),
  );

  const uniqueClientAssets = buildMetric(
    new Set(clientAssetsByFileName.keys()),
    clientAssetsByFileName,
  );

  const runtimeVersions: Readonly<Record<string, string | undefined>> = process.versions;

  return {
    ssr: options.ssr,
    mode: options.mode,
    base: options.base,
    runtime: {
      nodeVersion: runtimeVersions['node'] ?? null,
      zlibVersion: runtimeVersions['zlib'] ?? null,
      brotliVersion: runtimeVersions['brotli'] ?? null,
    },
    entries,
    initialEntry,
    shared: {
      sizes: sharedAssets.length > 0 ? sumSizes(sharedAssets) : ZERO_SIZES,
      assets: sharedAssets,
    },
    routes,
    specialModules: specialModules.sort((a, b) => a.id.localeCompare(b.id, 'en')),
    lazy: buildMetric(pureLazyAssets, clientAssetsByFileName),
    unattributedClientAssets: buildMetric(unattributedFileNames, clientAssetsByFileName).assets,
    otherAssets,
    totals: {
      uniqueClientAssets,
      chunkCount: chunksByFileName.size,
      cssAssetCount: [...clientAssetsByFileName.values()].filter((a) => a.kind === 'css').length,
      otherAssetCount: otherAssets.length,
    },
    attribution: {
      packages,
      appRenderedLength,
      appModuleCount,
      unknownModules,
      duplicatePackages,
      note: 'Module renderedLength reflects pre-compression JS code length from OutputChunk.modules, whereas raw/gzip/brotli sizes are measured on actual emitted assets.',
    },
    warnings,
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${String(bytes)} B`;
  }
  return `${(bytes / 1024).toFixed(2)} kB`;
}

function formatSizes(sizes: BundleByteSizes): string {
  return `raw ${formatBytes(sizes.rawBytes)} | gzip ${formatBytes(sizes.gzipBytes)} | brotli ${formatBytes(sizes.brotliBytes)}`;
}

/**
 * Formats a `FrankenKitBundleDiagnostics` report as a human-readable CLI summary.
 */
export function formatBundleDiagnostics(diagnostics: FrankenKitBundleDiagnostics): string {
  const lines: string[] = [];
  lines.push(
    `FrankenKit Bundle Diagnostics (${diagnostics.ssr ? 'SSR client' : 'SPA'}, mode=${diagnostics.mode}, base=${diagnostics.base})`,
  );
  lines.push(
    `Runtime: node=${diagnostics.runtime.nodeVersion ?? 'unknown'}, zlib=${diagnostics.runtime.zlibVersion ?? 'unknown'}, brotli=${diagnostics.runtime.brotliVersion ?? 'unknown'}`,
  );
  lines.push('');
  lines.push(
    `Unique Client Assets (${String(diagnostics.totals.chunkCount)} chunks, ${String(diagnostics.totals.cssAssetCount)} CSS): ${formatSizes(diagnostics.totals.uniqueClientAssets.sizes)}`,
  );
  lines.push(`Initial Entry Payload: ${formatSizes(diagnostics.initialEntry.sizes)}`);
  lines.push(
    `Shared Route Payload (${String(diagnostics.shared.assets.length)} assets): ${formatSizes(diagnostics.shared.sizes)}`,
  );
  lines.push(
    `Lazy / Dynamic Payload (${String(diagnostics.lazy.assets.length)} assets): ${formatSizes(diagnostics.lazy.sizes)}`,
  );

  if (diagnostics.routes.length > 0) {
    lines.push('');
    lines.push('Routes:');
    for (const route of diagnostics.routes) {
      lines.push(
        `  ${route.path} [${route.mappingStatus}] — exclusive: ${formatSizes(route.exclusive.sizes)} | reachable eager: ${formatSizes(route.reachableEager.sizes)} | lazy: ${formatSizes(route.lazy.sizes)}`,
      );
    }
  }

  if (diagnostics.attribution.packages.length > 0) {
    lines.push('');
    lines.push('Top Packages (renderedLength, pre-compression):');
    for (const pkg of diagnostics.attribution.packages.slice(0, 10)) {
      lines.push(
        `  ${pkg.packageName}: ${formatBytes(pkg.renderedLength)} (${String(pkg.moduleCount)} modules)`,
      );
    }
  }

  if (diagnostics.attribution.duplicatePackages.length > 0) {
    lines.push('');
    lines.push('Duplicate Packages:');
    for (const dup of diagnostics.attribution.duplicatePackages) {
      lines.push(`  ${dup.packageName}: ${dup.locations.join(', ')}`);
    }
  }

  if (diagnostics.warnings.length > 0) {
    lines.push('');
    lines.push('Warnings:');
    for (const warning of diagnostics.warnings) {
      lines.push(`  - ${warning}`);
    }
  }

  return `${lines.join('\n')}\n`;
}
