import { access, cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import type { RouteManifest } from '@frankenkit/router';
import { afterEach, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { computeBundleDiagnostics } from './diagnostics.js';

const tempDirs: string[] = [];

function resolveFixtureRoot(posixRoot: string): string {
  return path.resolve(posixRoot).split(path.sep).join('/');
}

async function makeTempDir(prefix = 'frankenkit-diag-test-'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

describe('@frankenkit/vite bundle diagnostics', () => {
  it('computes all 5 metrics, layouts, shared/lazy deduplication, CSS, zlib sizes, and pnpm attribution', async () => {
    const root = resolveFixtureRoot('/workspace/app');
    const routesDir = `${root}/app/routes`;

    const entryACode = 'console.log("entry-a");';
    const entryBCode = 'console.log("entry-b");';
    const layoutCode = 'export function Layout() { return "layout"; }';
    const sharedVendorCode = 'export const shared = "shared-vendor-chunk";';
    const homeCode = 'export default function Home() { return "home"; }';
    const aboutCode = 'export default function About() { return "about"; }';
    const lazyModalCode = 'export const Modal = () => "modal";';
    const lazyNestedCode = 'export const NestedLazy = () => "nested-lazy";';
    const errorCode = 'export default function Err() { return "err"; }';
    const entryCss = 'body { margin: 0; }';
    const sharedCss = '.shared-box { padding: 4px; }';
    const homeCss = '.home-hero { color: red; }';
    const lazyCss = '.modal-backdrop { opacity: 0.5; }';

    const manifest: RouteManifest = {
      routes: [
        {
          id: 'routes/index',
          path: '/',
          file: 'index.tsx',
          segments: [],
          paramNames: [],
          layoutIds: ['routes/_layout'],
          isIndex: true,
        },
        {
          id: 'routes/about',
          path: '/about',
          file: 'about.tsx',
          segments: [{ type: 'static', value: 'about' }],
          paramNames: [],
          layoutIds: ['routes/_layout'],
          isIndex: false,
        },
        {
          id: 'routes/missing',
          path: '/missing',
          file: 'missing.tsx',
          segments: [{ type: 'static', value: 'missing' }],
          paramNames: [],
          layoutIds: [],
          isIndex: false,
        },
      ],
      layouts: [{ id: 'routes/_layout', file: '_layout.tsx', dir: '' }],
      errors: [{ id: 'routes/_error', file: '_error.tsx', dir: '' }],
      notFounds: [],
    };

    const output = {
      output: [
        {
          type: 'chunk' as const,
          fileName: 'assets/entry-a.js',
          name: 'entry-a',
          code: entryACode,
          isEntry: true,
          facadeModuleId: `${root}/src/main.tsx`,
          imports: ['assets/shared-vendor.js'],
          dynamicImports: ['assets/layout.js', 'assets/home.js', 'assets/about.js'],
          modules: {
            [`${root}/src/main.tsx`]: { renderedLength: 120 },
            '\0virtual:frankenkit/routes': { renderedLength: 45 },
          },
          viteMetadata: { importedCss: new Set(['assets/entry.css']) },
        },
        {
          type: 'chunk' as const,
          fileName: 'assets/entry-b.js',
          name: 'entry-b',
          code: entryBCode,
          isEntry: true,
          facadeModuleId: `${root}/src/worker-entry.tsx`,
          imports: ['assets/shared-vendor.js'],
          dynamicImports: [],
          modules: {
            [`${root}/src/worker-entry.tsx`]: { renderedLength: 60 },
          },
          viteMetadata: { importedCss: new Set(['assets/entry.css']) },
        },
        {
          type: 'chunk' as const,
          fileName: 'assets/shared-vendor.js',
          name: 'shared-vendor',
          code: sharedVendorCode,
          isEntry: false,
          facadeModuleId: null,
          imports: [],
          dynamicImports: [],
          modules: {
            [`${root}/node_modules/.pnpm/react@19.3.1/node_modules/react/index.js`]: {
              renderedLength: 300,
            },
            [`${root}/node_modules/.pnpm/@tanstack+react-query@5.0.0/node_modules/@tanstack/react-query/build/index.js`]:
              { renderedLength: 200 },
            [`${root}/packages/other/node_modules/react/index.js`]: {
              renderedLength: 50,
            },
          },
          viteMetadata: { importedCss: new Set<string>() },
        },
        {
          type: 'chunk' as const,
          fileName: 'assets/layout.js',
          name: '_layout',
          code: layoutCode,
          isEntry: false,
          facadeModuleId: `${routesDir}/_layout.tsx`,
          imports: ['assets/shared-vendor.js'],
          dynamicImports: [],
          modules: { [`${routesDir}/_layout.tsx`]: { renderedLength: 80 } },
          viteMetadata: { importedCss: new Set(['assets/shared.css']) },
        },
        {
          type: 'chunk' as const,
          fileName: 'assets/home.js',
          name: 'index',
          code: homeCode,
          isEntry: false,
          facadeModuleId: `${routesDir}/index.tsx`,
          imports: [],
          dynamicImports: ['assets/lazy-modal.js', 'assets/about.js'],
          modules: { [`${routesDir}/index.tsx`]: { renderedLength: 90 } },
          viteMetadata: { importedCss: new Set(['assets/home.css', 'assets/shared.css']) },
        },
        {
          type: 'chunk' as const,
          fileName: 'assets/about.js',
          name: 'about',
          code: aboutCode,
          isEntry: false,
          facadeModuleId: `${routesDir}/about.tsx`,
          imports: [],
          dynamicImports: [],
          modules: { [`${routesDir}/about.tsx`]: { renderedLength: 70 } },
          viteMetadata: { importedCss: new Set<string>() },
        },
        {
          type: 'chunk' as const,
          fileName: 'assets/lazy-modal.js',
          name: 'lazy-modal',
          code: lazyModalCode,
          isEntry: false,
          facadeModuleId: `${root}/src/Modal.tsx`,
          imports: [],
          dynamicImports: ['assets/lazy-nested.js'],
          modules: { [`${root}/src/Modal.tsx`]: { renderedLength: 110 } },
          viteMetadata: { importedCss: new Set(['assets/lazy.css']) },
        },
        {
          type: 'chunk' as const,
          fileName: 'assets/lazy-nested.js',
          name: 'lazy-nested',
          code: lazyNestedCode,
          isEntry: false,
          facadeModuleId: `${root}/src/NestedLazy.tsx`,
          imports: [],
          dynamicImports: [],
          modules: { [`${root}/src/NestedLazy.tsx`]: { renderedLength: 40 } },
          viteMetadata: { importedCss: new Set<string>() },
        },
        {
          type: 'chunk' as const,
          fileName: 'assets/error.js',
          name: '_error',
          code: errorCode,
          isEntry: false,
          facadeModuleId: `${routesDir}/_error.tsx`,
          imports: [],
          dynamicImports: [],
          modules: { [`${routesDir}/_error.tsx`]: { renderedLength: 30 } },
          viteMetadata: { importedCss: new Set<string>() },
        },
        {
          type: 'asset' as const,
          fileName: 'assets/entry.css',
          source: entryCss,
        },
        {
          type: 'asset' as const,
          fileName: 'assets/shared.css',
          source: sharedCss,
        },
        {
          type: 'asset' as const,
          fileName: 'assets/home.css',
          source: homeCss,
        },
        {
          type: 'asset' as const,
          fileName: 'assets/lazy.css',
          source: lazyCss,
        },
        {
          type: 'asset' as const,
          fileName: 'index.html',
          source: '<!doctype html><html></html>',
        },
        {
          type: 'asset' as const,
          fileName: 'assets/entry-a.js.map',
          source: '{"version":3}',
        },
      ],
    };

    const diag = await computeBundleDiagnostics({
      output,
      root,
      routesDirAbsolute: routesDir,
      ssr: false,
      mode: 'production',
      base: '/',
      manifest,
    });

    // Runtime metadata
    expect(diag.runtime.nodeVersion).toBe(process.versions.node);

    // Multiple entries deduplicated in initialEntry (shared-vendor.js & entry.css counted once)
    expect(diag.entries).toHaveLength(2);
    expect(diag.initialEntry.assets.map((a) => a.fileName)).toEqual([
      'assets/entry-a.js',
      'assets/entry-b.js',
      'assets/entry.css',
      'assets/shared-vendor.js',
    ]);
    const expectedEntryRaw =
      Buffer.byteLength(entryACode) +
      Buffer.byteLength(entryBCode) +
      Buffer.byteLength(sharedVendorCode) +
      Buffer.byteLength(entryCss);
    expect(diag.initialEntry.sizes.rawBytes).toBe(expectedEntryRaw);
    expect(diag.initialEntry.sizes.gzipBytes).toBe(
      gzipSync(Buffer.from(entryACode)).byteLength +
        gzipSync(Buffer.from(entryBCode)).byteLength +
        gzipSync(Buffer.from(sharedVendorCode)).byteLength +
        gzipSync(Buffer.from(entryCss)).byteLength,
    );
    expect(diag.initialEntry.sizes.brotliBytes).toBe(
      brotliCompressSync(Buffer.from(entryACode)).byteLength +
        brotliCompressSync(Buffer.from(entryBCode)).byteLength +
        brotliCompressSync(Buffer.from(sharedVendorCode)).byteLength +
        brotliCompressSync(Buffer.from(entryCss)).byteLength,
    );

    // Shared assets across routes (layout.js & shared.css used by / and /about)
    expect(diag.shared.assets.map((a) => a.fileName)).toEqual([
      'assets/layout.js',
      'assets/shared.css',
    ]);
    expect(diag.shared.assets[0]?.referencedBy).toEqual(['routes/about', 'routes/index']);

    // Special modules tracked separately from routes
    expect(diag.specialModules.map((s) => `${s.kind}:${s.id}`)).toEqual([
      'error:routes/_error',
      'layout:routes/_layout',
    ]);

    const homeRoute = diag.routes.find((r) => r.id === 'routes/index');
    const aboutRoute = diag.routes.find((r) => r.id === 'routes/about');
    const missingRoute = diag.routes.find((r) => r.id === 'routes/missing');

    expect(homeRoute?.mappingStatus).toBe('mapped');
    expect(homeRoute?.entryAssociation).toBe('single');
    expect(homeRoute?.servingEntries).toEqual(['assets/entry-a.js']);
    expect(homeRoute?.exclusive.assets.map((a) => a.fileName)).toEqual([
      'assets/home.css',
      'assets/home.js',
    ]);
    expect(homeRoute?.sharedAssets).toEqual(['assets/layout.js', 'assets/shared.css']);
    // Reachable eager includes only the serving entry (entry-a) + layout + shared + exclusive, excluding entry-b and lazy
    expect(homeRoute?.reachableEager.assets.map((a) => a.fileName)).toEqual([
      'assets/entry-a.js',
      'assets/entry.css',
      'assets/home.css',
      'assets/home.js',
      'assets/layout.js',
      'assets/shared-vendor.js',
      'assets/shared.css',
    ]);
    // Lazy includes nested dynamic deps and excludes about.js if eager elsewhere?
    // For homeRoute itself, about.js is not in homeRoute's eager graph, while top-level
    // diag.lazy excludes about.js because about.js is eager on /about.
    expect(homeRoute?.lazy.assets.map((a) => a.fileName)).toEqual([
      'assets/about.js',
      'assets/lazy-modal.js',
      'assets/lazy-nested.js',
      'assets/lazy.css',
    ]);
    expect(diag.lazy.assets.map((a) => a.fileName)).toEqual([
      'assets/lazy-modal.js',
      'assets/lazy-nested.js',
      'assets/lazy.css',
    ]);

    expect(aboutRoute?.exclusive.assets.map((a) => a.fileName)).toEqual(['assets/about.js']);
    expect(missingRoute?.mappingStatus).toBe('missing');
    expect(diag.warnings.some((w) => w.includes('routes/missing'))).toBe(true);

    // Non-JS/CSS artifacts reported separately
    expect(diag.otherAssets.map((a) => `${a.kind}:${a.fileName}`)).toEqual([
      'sourcemap:assets/entry-a.js.map',
      'html:index.html',
    ]);

    // Unique client assets counts all 9 chunks + 4 CSS assets once
    expect(diag.totals.chunkCount).toBe(9);
    expect(diag.totals.cssAssetCount).toBe(4);
    expect(diag.totals.uniqueClientAssets.assets).toHaveLength(13);

    // Package attribution handles pnpm nested paths, scoped packages, duplicates, and virtual unknowns
    expect(diag.attribution.packages.map((p) => p.packageName)).toEqual([
      'react',
      '@tanstack/react-query',
    ]);
    const normalizedRoot = process.platform === 'win32' ? root.toLowerCase() : root;
    expect(diag.attribution.duplicatePackages).toEqual([
      {
        packageName: 'react',
        locations: [
          `${normalizedRoot}/node_modules/.pnpm/react@19.3.1/node_modules/react`,
          `${normalizedRoot}/packages/other/node_modules/react`,
        ],
      },
    ]);
    expect(diag.attribution.unknownModules.map((m) => m.id)).toEqual([
      '\0virtual:frankenkit/routes',
    ]);
    expect(diag.attribution.appModuleCount).toBe(8);
  });

  it('flags ambiguous route-to-chunk mappings instead of guessing', async () => {
    const root = resolveFixtureRoot('/workspace/ambiguous');
    const routesDir = `${root}/app/routes`;
    const diag = await computeBundleDiagnostics({
      output: {
        output: [
          {
            type: 'chunk',
            fileName: 'assets/dup-1.js',
            name: 'dup-1',
            code: 'export const a = 1;',
            isEntry: false,
            facadeModuleId: `${routesDir}/index.tsx`,
            imports: [],
            dynamicImports: [],
            modules: {},
          },
          {
            type: 'chunk',
            fileName: 'assets/dup-2.js',
            name: 'dup-2',
            code: 'export const b = 2;',
            isEntry: false,
            facadeModuleId: `${routesDir}/index.tsx`,
            imports: [],
            dynamicImports: [],
            modules: {},
          },
        ],
      },
      root,
      routesDirAbsolute: routesDir,
      ssr: false,
      mode: 'production',
      base: '/',
      manifest: {
        routes: [
          {
            id: 'routes/index',
            path: '/',
            file: 'index.tsx',
            segments: [],
            paramNames: [],
            layoutIds: [],
            isIndex: true,
          },
        ],
        layouts: [],
        errors: [],
        notFounds: [],
      },
    });

    expect(diag.routes[0]?.mappingStatus).toBe('ambiguous');
    expect(diag.routes[0]?.matchedChunks).toEqual(['assets/dup-1.js', 'assets/dup-2.js']);
    expect(diag.warnings.some((w) => w.includes('matched multiple chunks'))).toBe(true);
  });

  it('isolates per-entry eager and lazy payloads across independent entries and warns on multiple or zero entry associations', async () => {
    const root = resolveFixtureRoot('/workspace/multi-entry');
    const routesDir = `${root}/app/routes`;

    const manifest: RouteManifest = {
      routes: [
        {
          id: 'routes/a',
          path: '/a',
          file: 'a.tsx',
          segments: [{ type: 'static', value: 'a' }],
          paramNames: [],
          layoutIds: ['routes/_layout-a'],
          isIndex: false,
        },
        {
          id: 'routes/b',
          path: '/b',
          file: 'b.tsx',
          segments: [{ type: 'static', value: 'b' }],
          paramNames: [],
          layoutIds: [],
          isIndex: false,
        },
        {
          id: 'routes/shared',
          path: '/shared',
          file: 'shared.tsx',
          segments: [{ type: 'static', value: 'shared' }],
          paramNames: [],
          layoutIds: [],
          isIndex: false,
        },
        {
          id: 'routes/orphan',
          path: '/orphan',
          file: 'orphan.tsx',
          segments: [{ type: 'static', value: 'orphan' }],
          paramNames: [],
          layoutIds: [],
          isIndex: false,
        },
      ],
      layouts: [{ id: 'routes/_layout-a', file: '_layout-a.tsx', dir: '' }],
      errors: [],
      notFounds: [],
    };

    const diag = await computeBundleDiagnostics({
      output: {
        output: [
          {
            type: 'chunk',
            fileName: 'assets/entry-a.js',
            name: 'entry-a',
            code: 'console.log("entry-a");',
            isEntry: true,
            facadeModuleId: `${root}/src/entry-a.tsx`,
            imports: ['assets/shared-a.js', 'assets/common.js'],
            dynamicImports: [
              'assets/layout-a.js',
              'assets/route-a.js',
              'assets/route-shared.js',
              'assets/lazy-a.js',
            ],
            modules: { [`${root}/src/entry-a.tsx`]: { renderedLength: 50 } },
            viteMetadata: { importedCss: new Set(['assets/entry-a.css']) },
          },
          {
            type: 'chunk',
            fileName: 'assets/entry-b.js',
            name: 'entry-b',
            code: 'console.log("entry-b");',
            isEntry: true,
            facadeModuleId: `${root}/src/entry-b.tsx`,
            imports: ['assets/shared-b.js', 'assets/common.js'],
            dynamicImports: ['assets/route-b.js', 'assets/route-shared.js', 'assets/lazy-b.js'],
            modules: { [`${root}/src/entry-b.tsx`]: { renderedLength: 55 } },
            viteMetadata: { importedCss: new Set(['assets/entry-b.css']) },
          },
          {
            type: 'chunk',
            fileName: 'assets/shared-a.js',
            name: 'shared-a',
            code: 'export const sa = 1;',
            isEntry: false,
            facadeModuleId: null,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/shared-b.js',
            name: 'shared-b',
            code: 'export const sb = 2;',
            isEntry: false,
            facadeModuleId: null,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/common.js',
            name: 'common',
            code: 'export const common = 3;',
            isEntry: false,
            facadeModuleId: null,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/layout-a.js',
            name: 'layout-a',
            code: 'export const LayoutA = () => null;',
            isEntry: false,
            facadeModuleId: `${routesDir}/_layout-a.tsx`,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set(['assets/layout-a.css']) },
          },
          {
            type: 'chunk',
            fileName: 'assets/route-a.js',
            name: 'route-a',
            code: 'export default function A() { return null; }',
            isEntry: false,
            facadeModuleId: `${routesDir}/a.tsx`,
            imports: ['assets/common.js'],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/route-b.js',
            name: 'route-b',
            code: 'export default function B() { return null; }',
            isEntry: false,
            facadeModuleId: `${routesDir}/b.tsx`,
            imports: ['assets/common.js'],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/route-shared.js',
            name: 'route-shared',
            code: 'export default function Shared() { return null; }',
            isEntry: false,
            facadeModuleId: `${routesDir}/shared.tsx`,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/route-orphan.js',
            name: 'route-orphan',
            code: 'export default function Orphan() { return null; }',
            isEntry: false,
            facadeModuleId: `${routesDir}/orphan.tsx`,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/lazy-a.js',
            name: 'lazy-a',
            code: 'export const lazyA = 1;',
            isEntry: false,
            facadeModuleId: null,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/lazy-b.js',
            name: 'lazy-b',
            code: 'export const lazyB = 2;',
            isEntry: false,
            facadeModuleId: null,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          { type: 'asset', fileName: 'assets/entry-a.css', source: '.a{}' },
          { type: 'asset', fileName: 'assets/entry-b.css', source: '.b{}' },
          { type: 'asset', fileName: 'assets/layout-a.css', source: '.la{}' },
        ],
      },
      root,
      routesDirAbsolute: routesDir,
      ssr: false,
      mode: 'production',
      base: '/',
      manifest,
    });

    // Global initialEntry remains the deduplicated union across both entries
    expect(diag.initialEntry.assets.map((a) => a.fileName)).toEqual([
      'assets/common.js',
      'assets/entry-a.css',
      'assets/entry-a.js',
      'assets/entry-b.css',
      'assets/entry-b.js',
      'assets/shared-a.js',
      'assets/shared-b.js',
    ]);

    const routeA = diag.routes.find((r) => r.id === 'routes/a');
    const routeB = diag.routes.find((r) => r.id === 'routes/b');
    const routeShared = diag.routes.find((r) => r.id === 'routes/shared');
    const routeOrphan = diag.routes.find((r) => r.id === 'routes/orphan');

    // Route A: only Entry A, no Entry B assets or lazy-b
    expect(routeA?.entryAssociation).toBe('single');
    expect(routeA?.servingEntries).toEqual(['assets/entry-a.js']);
    expect(routeA?.reachableEager.assets.map((a) => a.fileName)).toEqual([
      'assets/common.js',
      'assets/entry-a.css',
      'assets/entry-a.js',
      'assets/layout-a.css',
      'assets/layout-a.js',
      'assets/route-a.js',
      'assets/shared-a.js',
    ]);
    expect(routeA?.lazy.assets.map((a) => a.fileName)).toEqual([
      'assets/lazy-a.js',
      'assets/route-shared.js',
    ]);

    // Route B: only Entry B, no Entry A assets or lazy-a
    expect(routeB?.entryAssociation).toBe('single');
    expect(routeB?.servingEntries).toEqual(['assets/entry-b.js']);
    expect(routeB?.reachableEager.assets.map((a) => a.fileName)).toEqual([
      'assets/common.js',
      'assets/entry-b.css',
      'assets/entry-b.js',
      'assets/route-b.js',
      'assets/shared-b.js',
    ]);
    expect(routeB?.lazy.assets.map((a) => a.fileName)).toEqual([
      'assets/lazy-b.js',
      'assets/route-shared.js',
    ]);

    // Route reachable from multiple entries reports conservative union + warning
    expect(routeShared?.entryAssociation).toBe('multiple');
    expect(routeShared?.servingEntries).toEqual(['assets/entry-a.js', 'assets/entry-b.js']);
    expect(
      diag.warnings.some((w) => w.includes('routes/shared') && w.includes('multiple application')),
    ).toBe(true);

    // Orphan route with no associated entry does not guess or attach all entries
    expect(routeOrphan?.entryAssociation).toBe('none');
    expect(routeOrphan?.servingEntries).toEqual([]);
    expect(routeOrphan?.reachableEager.assets.map((a) => a.fileName)).toEqual([
      'assets/route-orphan.js',
    ]);
    expect(
      diag.warnings.some(
        (w) =>
          w.includes('routes/orphan') && w.includes('not reachable from any application entry'),
      ),
    ).toBe(true);

    // Disjoint exclusive/shared & deduplicated totals (12 chunks + 3 CSS = 15)
    expect(diag.totals.uniqueClientAssets.assets).toHaveLength(15);
  });

  it('runs SPA diagnostics without forcing .vite/manifest.json and preserves behavior when disabled', async () => {
    const appDir = await makeTempDir('frankenkit-diag-spa-');
    const exampleDir = path.resolve(import.meta.dirname, '../../../examples/basic');
    await cp(exampleDir, appDir, {
      recursive: true,
      filter: (src) =>
        !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
    });
    await symlink(
      path.join(exampleDir, 'node_modules'),
      path.join(appDir, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const disabledResult = await buildProject({ root: appDir, logLevel: 'silent' });
    expect(disabledResult.diagnostics).toBeUndefined();
    expect(await fileExists(path.join(appDir, 'dist/.vite/manifest.json'))).toBe(false);

    const enabledResult = await buildProject({
      root: appDir,
      logLevel: 'silent',
      diagnostics: true,
    });
    expect(await fileExists(path.join(appDir, 'dist/.vite/manifest.json'))).toBe(false);
    expect(enabledResult.diagnostics).toBeDefined();
    expect(enabledResult.diagnostics?.ssr).toBe(false);
    expect(enabledResult.diagnostics?.initialEntry.sizes.rawBytes).toBeGreaterThan(0);
    expect(enabledResult.diagnostics?.routes.map((r) => r.id)).toContain('routes/index');
  });

  it('runs SSR client diagnostics excluding server chunks from client totals', async () => {
    const appDir = await makeTempDir('frankenkit-diag-ssr-');
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const exampleDir = path.join(repoRoot, 'examples/basic');
    await cp(exampleDir, appDir, {
      recursive: true,
      filter: (src) =>
        !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
    });

    const nmDir = path.join(appDir, 'node_modules');
    await mkdir(nmDir, { recursive: true });
    const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
    for (const entry of await readdir(path.join(exampleDir, 'node_modules'))) {
      if (entry === '@frankenkit') continue;
      await symlink(
        path.join(exampleDir, 'node_modules', entry),
        path.join(nmDir, entry),
        dirSymlinkType,
      );
    }
    const frankenkitScope = path.join(nmDir, '@frankenkit');
    await mkdir(frankenkitScope, { recursive: true });
    for (const pkg of ['core', 'router', 'vite', 'server', 'react']) {
      await symlink(
        path.join(repoRoot, `packages/frankenkit-${pkg}`),
        path.join(frankenkitScope, pkg),
        dirSymlinkType,
      );
    }

    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';
export default defineConfig({ ssr: true });
`,
    );
    await writeFile(
      path.join(appDir, 'src/main.tsx'),
      `import { hydrateFrankenKit } from '@frankenkit/react/client';
import routes from 'virtual:frankenkit/routes';
import './index.css';
hydrateFrankenKit({ manifest: routes.manifest, modules: routes.modules });
`,
    );

    const result = await buildProject({
      root: appDir,
      logLevel: 'silent',
      diagnostics: true,
    });

    expect(result.ssr).toBe(true);
    expect(result.diagnostics?.ssr).toBe(true);
    expect(
      result.diagnostics?.totals.uniqueClientAssets.assets.some((a) => a.fileName === 'index.js'),
    ).toBe(false);
    expect(result.diagnostics?.routes.map((r) => r.id)).toContain('routes/index');
  });

  it('prevents shared root and nested layouts from creating false entry associations or inferring missing route ownership', async () => {
    const root = resolveFixtureRoot('/workspace/shared-layout-entries');
    const routesDir = `${root}/app/routes`;

    const manifest: RouteManifest = {
      routes: [
        {
          id: 'routes/a',
          path: '/a',
          file: 'a.tsx',
          segments: [{ type: 'static', value: 'a' }],
          paramNames: [],
          layoutIds: ['routes/_layout', 'routes/a/_layout'],
          isIndex: false,
        },
        {
          id: 'routes/b',
          path: '/b',
          file: 'b.tsx',
          segments: [{ type: 'static', value: 'b' }],
          paramNames: [],
          layoutIds: ['routes/_layout'],
          isIndex: false,
        },
        {
          id: 'routes/missing',
          path: '/missing',
          file: 'missing.tsx',
          segments: [{ type: 'static', value: 'missing' }],
          paramNames: [],
          layoutIds: ['routes/_layout'],
          isIndex: false,
        },
      ],
      layouts: [
        { id: 'routes/_layout', file: '_layout.tsx', dir: '' },
        { id: 'routes/a/_layout', file: 'a/_layout.tsx', dir: 'a' },
      ],
      errors: [],
      notFounds: [],
    };

    const diag = await computeBundleDiagnostics({
      output: {
        output: [
          {
            type: 'chunk',
            fileName: 'assets/entry-a.js',
            name: 'entry-a',
            code: 'console.log("entry-a");',
            isEntry: true,
            facadeModuleId: `${root}/src/entry-a.tsx`,
            imports: [],
            dynamicImports: [
              'assets/root-layout.js',
              'assets/section-layout.js',
              'assets/route-a.js',
              'assets/lazy-a.js',
            ],
            modules: {},
            viteMetadata: { importedCss: new Set(['assets/entry-a.css']) },
          },
          {
            type: 'chunk',
            fileName: 'assets/entry-b.js',
            name: 'entry-b',
            code: 'console.log("entry-b");',
            isEntry: true,
            facadeModuleId: `${root}/src/entry-b.tsx`,
            imports: [],
            dynamicImports: ['assets/root-layout.js', 'assets/route-b.js', 'assets/lazy-b.js'],
            modules: {},
            viteMetadata: { importedCss: new Set(['assets/entry-b.css']) },
          },
          {
            type: 'chunk',
            fileName: 'assets/root-layout.js',
            name: 'root-layout',
            code: 'export const RootLayout = () => null;',
            isEntry: false,
            facadeModuleId: `${routesDir}/_layout.tsx`,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set(['assets/root-layout.css']) },
          },
          {
            type: 'chunk',
            fileName: 'assets/section-layout.js',
            name: 'section-layout',
            code: 'export const SectionLayout = () => null;',
            isEntry: false,
            facadeModuleId: `${routesDir}/a/_layout.tsx`,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set(['assets/section-layout.css']) },
          },
          {
            type: 'chunk',
            fileName: 'assets/route-a.js',
            name: 'route-a',
            code: 'export default function A() { return null; }',
            isEntry: false,
            facadeModuleId: `${routesDir}/a.tsx`,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/route-b.js',
            name: 'route-b',
            code: 'export default function B() { return null; }',
            isEntry: false,
            facadeModuleId: `${routesDir}/b.tsx`,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/lazy-a.js',
            name: 'lazy-a',
            code: 'export const lazyA = 1;',
            isEntry: false,
            facadeModuleId: null,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          {
            type: 'chunk',
            fileName: 'assets/lazy-b.js',
            name: 'lazy-b',
            code: 'export const lazyB = 2;',
            isEntry: false,
            facadeModuleId: null,
            imports: [],
            dynamicImports: [],
            modules: {},
            viteMetadata: { importedCss: new Set<string>() },
          },
          { type: 'asset', fileName: 'assets/entry-a.css', source: '.ea{}' },
          { type: 'asset', fileName: 'assets/entry-b.css', source: '.eb{}' },
          { type: 'asset', fileName: 'assets/root-layout.css', source: '.rl{}' },
          { type: 'asset', fileName: 'assets/section-layout.css', source: '.sl{}' },
        ],
      },
      root,
      routesDirAbsolute: routesDir,
      ssr: false,
      mode: 'production',
      base: '/',
      manifest,
    });

    const routeA = diag.routes.find((r) => r.id === 'routes/a');
    const routeB = diag.routes.find((r) => r.id === 'routes/b');
    const routeMissing = diag.routes.find((r) => r.id === 'routes/missing');

    // Route A associates only with Entry A and includes both root + section layouts
    expect(routeA?.entryAssociation).toBe('single');
    expect(routeA?.servingEntries).toEqual(['assets/entry-a.js']);
    expect(routeA?.reachableEager.assets.map((a) => a.fileName)).toEqual([
      'assets/entry-a.css',
      'assets/entry-a.js',
      'assets/root-layout.css',
      'assets/root-layout.js',
      'assets/route-a.js',
      'assets/section-layout.css',
      'assets/section-layout.js',
    ]);
    expect(routeA?.lazy.assets.map((a) => a.fileName)).toEqual(['assets/lazy-a.js']);

    // Route B associates only with Entry B and excludes Entry A assets
    expect(routeB?.entryAssociation).toBe('single');
    expect(routeB?.servingEntries).toEqual(['assets/entry-b.js']);
    expect(routeB?.reachableEager.assets.map((a) => a.fileName)).toEqual([
      'assets/entry-b.css',
      'assets/entry-b.js',
      'assets/root-layout.css',
      'assets/root-layout.js',
      'assets/route-b.js',
    ]);
    expect(routeB?.lazy.assets.map((a) => a.fileName)).toEqual(['assets/lazy-b.js']);

    // Shared root layout JS and CSS are classified as shared (section layout remains exclusive to A)
    expect(diag.shared.assets.map((a) => a.fileName)).toEqual([
      'assets/root-layout.css',
      'assets/root-layout.js',
    ]);
    expect(routeA?.exclusive.assets.map((a) => a.fileName)).toEqual([
      'assets/route-a.js',
      'assets/section-layout.css',
      'assets/section-layout.js',
    ]);

    // Missing route chunk does NOT infer entry association from shared root layout
    expect(routeMissing?.mappingStatus).toBe('missing');
    expect(routeMissing?.entryAssociation).toBe('none');
    expect(routeMissing?.servingEntries).toEqual([]);
    expect(
      diag.warnings.some(
        (w) =>
          w.includes('routes/missing') &&
          w.includes('no entry association was inferred from layouts'),
      ),
    ).toBe(true);
  });
});
