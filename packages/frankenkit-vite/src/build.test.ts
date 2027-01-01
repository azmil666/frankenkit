import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FrankenKitError } from '@frankenkit/core';
import { afterEach, describe, expect, it } from 'vitest';
import { buildProject, loadFrankenKitConfig } from './index.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'frankenkit-build-test-'): Promise<string> {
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

async function copyExampleApp(prefix = 'frankenkit-build-app-'): Promise<string> {
  const appDir = await makeTempDir(prefix);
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
  return appDir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

describe('@frankenkit/vite buildProject & build-aware config', () => {
  it('loads build-mode config and rejects outDir resolving to projectRoot', async () => {
    const dir = await makeTempDir('frankenkit-config-build-');
    await writeFile(
      path.join(dir, 'frankenkit.config.mjs'),
      `export default ({ command, mode }) => ({
        outDir: command === 'build' && mode === 'staging' ? 'dist-staging' : 'dist',
        base: '/docs/',
        build: { sourcemap: 'hidden', manifest: true },
      });\n`,
      'utf8',
    );

    const loaded = await loadFrankenKitConfig(dir, { command: 'build', mode: 'staging' });
    expect(loaded.config.outDir).toBe('dist-staging');
    expect(loaded.config.base).toBe('/docs/');
    expect(loaded.config.build).toEqual({
      sourcemap: 'hidden',
      minify: true,
      emptyOutDir: undefined,
      manifest: true,
    });

    await writeFile(
      path.join(dir, 'frankenkit.config.mjs'),
      `export default { outDir: '.' };\n`,
      'utf8',
    );
    await expect(loadFrankenKitConfig(dir, { command: 'build' })).rejects.toThrow(FrankenKitError);
    await expect(loadFrankenKitConfig(dir, { command: 'build' })).rejects.toThrow(
      'cannot resolve to the project root',
    );
  });

  it('builds a real FrankenKit project with lazy route chunks, CSS, manifest, and no leaked filesystem paths', async () => {
    const appDir = await copyExampleApp();
    const prevNodeEnv = process.env['NODE_ENV'];
    process.env['NODE_ENV'] = 'production';

    let result;
    try {
      result = await buildProject({
        root: appDir,
        manifest: true,
        logLevel: 'silent',
      });
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env['NODE_ENV'];
      } else {
        process.env['NODE_ENV'] = prevNodeEnv;
      }
    }

    expect(result.outDir).toBe('dist');
    expect(result.outDirAbsolute).toBe(path.join(await realpath(appDir), 'dist'));
    expect(await fileExists(path.join(result.outDirAbsolute, 'index.html'))).toBe(true);
    expect(await fileExists(path.join(result.outDirAbsolute, '.vite/manifest.json'))).toBe(true);
    expect(await fileExists(path.join(appDir, '.frankenkit/types/routes.d.ts'))).toBe(true);

    const assetsDir = path.join(result.outDirAbsolute, 'assets');
    const assetFiles = await readdir(assetsDir);
    const jsFiles = assetFiles.filter((f) => f.endsWith('.js'));
    const cssFiles = assetFiles.filter((f) => f.endsWith('.css'));

    expect(cssFiles.length).toBeGreaterThanOrEqual(1);
    // Entry chunk + lazy route/layout chunks (_layout, index, about)
    expect(jsFiles.length).toBeGreaterThanOrEqual(4);
    expect(jsFiles.some((f) => f.startsWith('about-'))).toBe(true);
    expect(jsFiles.some((f) => f.startsWith('_layout-'))).toBe(true);

    const bundleContents = await Promise.all(
      jsFiles.map((file) => readFile(path.join(assetsDir, file), 'utf8')),
    );
    const combinedJs = bundleContents.join('\n');

    expect(combinedJs).toContain('routes/index');
    expect(combinedJs).toContain('routes/about');
    // Must not leak local temporary directory paths into emitted browser JS
    expect(combinedJs).not.toContain(appDir);
    expect(combinedJs).not.toContain('node:fs');
  });

  it('builds without vite.config.ts using frankenkit.config.ts and preserves user vite.config.ts plugins', async () => {
    const appDir = await copyExampleApp('frankenkit-build-no-vite-');
    await rm(path.join(appDir, 'vite.config.ts'));
    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';
      export default defineConfig({ outDir: 'build-out', base: '/sub/' });\n`,
      'utf8',
    );

    const noViteResult = await buildProject({ root: appDir, logLevel: 'silent' });
    expect(noViteResult.outDir).toBe('build-out');
    expect(noViteResult.base).toBe('/sub/');

    const indexHtml = await readFile(path.join(appDir, 'build-out/index.html'), 'utf8');
    expect(indexHtml).toContain('/sub/assets/');
  });

  it('fails the build on invalid routes and updates output on repeated programmatic builds', async () => {
    const appDir = await copyExampleApp('frankenkit-build-repeat-');

    // First build succeeds
    const first = await buildProject({ root: appDir, logLevel: 'silent' });
    const firstAssets = await readdir(path.join(first.outDirAbsolute, 'assets'));
    expect(firstAssets.some((f) => f.startsWith('contact-'))).toBe(false);

    // Add an invalid route -> build must fail with FrankenKitError
    const badPath = path.join(appDir, 'app/routes/[bad-param].tsx');
    await writeFile(badPath, 'export default function Bad() { return null; }\n', 'utf8');
    await expect(buildProject({ root: appDir, logLevel: 'silent' })).rejects.toThrow(
      FrankenKitError,
    );

    // Fix invalid route and add contact.tsx -> repeated build picks up new route
    await rm(badPath);
    await writeFile(
      path.join(appDir, 'app/routes/contact.tsx'),
      'export default function Contact() { return <h1>ContactPage</h1>; }\n',
      'utf8',
    );

    const second = await buildProject({ root: appDir, logLevel: 'silent' });
    const secondAssets = await readdir(path.join(second.outDirAbsolute, 'assets'));
    expect(secondAssets.some((f) => f.startsWith('contact-'))).toBe(true);

    // Rejects outDir === projectRoot
    await expect(buildProject({ root: appDir, outDir: '.', logLevel: 'silent' })).rejects.toThrow(
      'cannot resolve to the project root',
    );
  });

  it('preserves user vite.config.ts plugins, resolve.alias, define, and returns Vite-resolved metadata', async () => {
    const appDir = await copyExampleApp('frankenkit-vite-preserve-');
    const prevNodeEnv = process.env['NODE_ENV'];
    process.env['NODE_ENV'] = 'production';

    try {
      await writeFile(
        path.join(appDir, 'src/greeter.ts'),
        `export const GREETING = 'AliasResolvedOk';\n`,
        'utf8',
      );
      await writeFile(
        path.join(appDir, 'app/routes/index.tsx'),
        `import { GREETING } from '@app/greeter';
        declare const __FRANKENKIT_CUSTOM_DEFINE__: string;
        export default function Home() {
          return <main>{GREETING}:{__FRANKENKIT_CUSTOM_DEFINE__}</main>;
        }\n`,
        'utf8',
      );
      await writeFile(
        path.join(appDir, 'vite.config.ts'),
        `import { writeFileSync } from 'node:fs';
        import path from 'node:path';
        import { frankenkit } from '@frankenkit/vite';
        import { defineConfig } from 'vite';
        export default defineConfig({
          base: '/vite-base/',
          mode: 'staging',
          resolve: {
            alias: {
              '@app': path.resolve(import.meta.dirname, 'src'),
            },
          },
          define: {
            __FRANKENKIT_CUSTOM_DEFINE__: JSON.stringify('DefinedBannerValue'),
          },
          build: {
            outDir: 'vite-custom-dist',
          },
          plugins: [
            {
              name: 'test:marker-plugin',
              buildStart() {
                writeFileSync(path.join(import.meta.dirname, '.plugin-ran'), 'yes', 'utf8');
              },
            },
            frankenkit(),
          ],
        });\n`,
        'utf8',
      );

      const result = await buildProject({ root: appDir, logLevel: 'silent' });
      expect(result.outDir).toBe('vite-custom-dist');
      expect(result.outDirAbsolute).toBe(path.join(await realpath(appDir), 'vite-custom-dist'));
      expect(result.base).toBe('/vite-base/');
      expect(result.mode).toBe('staging');
      expect(await readFile(path.join(appDir, '.plugin-ran'), 'utf8')).toBe('yes');

      const assetsDir = path.join(result.outDirAbsolute, 'assets');
      const jsFiles = (await readdir(assetsDir)).filter((f) => f.endsWith('.js'));
      const combinedJs = (
        await Promise.all(jsFiles.map((f) => readFile(path.join(assetsDir, f), 'utf8')))
      ).join('\n');

      expect(combinedJs).toContain('AliasResolvedOk');
      expect(combinedJs).toContain('DefinedBannerValue');
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env['NODE_ENV'];
      } else {
        process.env['NODE_ENV'] = prevNodeEnv;
      }
    }
  });

  it('supports explicit frankenkit({ config: frankenkitConfig }) wiring without duplicate plugins or silent merging', async () => {
    const appDir = await copyExampleApp('frankenkit-explicit-wiring-');

    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';
      export default defineConfig({ routesDir: 'app/routes', outDir: 'frankenkit-out', base: '/frankenkit/' });\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'vite.config.ts'),
      `import { frankenkit } from '@frankenkit/vite';
      import { defineConfig } from 'vite';
      import frankenkitConfig from './frankenkit.config.js';
      let frankenkitFoundationCount = 0;
      export default defineConfig({
        plugins: [
          frankenkit({ config: frankenkitConfig }),
          {
            name: 'test:count-frankenkit-plugins',
            configResolved(resolved) {
              frankenkitFoundationCount = resolved.plugins.filter((p) => p.name === 'frankenkit:foundation').length;
              if (frankenkitFoundationCount !== 1) {
                throw new Error('Expected exactly 1 frankenkit:foundation plugin, got ' + frankenkitFoundationCount);
              }
            },
          },
        ],
      });\n`,
      'utf8',
    );

    const result = await buildProject({ root: appDir, logLevel: 'silent' });
    expect(result.outDir).toBe('frankenkit-out');
    expect(result.base).toBe('/frankenkit/');
    expect(await fileExists(path.join(appDir, '.frankenkit/types/routes.d.ts'))).toBe(true);
    expect(await fileExists(path.join(appDir, 'frankenkit-out/index.html'))).toBe(true);
  });

  it('enforces documented precedence: buildProject options > vite.config.ts > frankenkit.config.ts > defaults', async () => {
    const appDir = await copyExampleApp('frankenkit-precedence-');

    await writeFile(
      path.join(appDir, 'frankenkit.config.ts'),
      `import { defineConfig } from '@frankenkit/core';
      export default defineConfig({
        outDir: 'frankenkit-out',
        base: '/frankenkit/',
        build: { sourcemap: false, minify: true },
      });\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'vite.config.ts'),
      `import { frankenkit } from '@frankenkit/vite';
      import { defineConfig } from 'vite';
      import frankenkitConfig from './frankenkit.config.js';
      export default defineConfig({
        base: '/vite/',
        mode: 'vite-mode',
        build: {
          outDir: 'vite-out',
          sourcemap: true,
        },
        plugins: [frankenkit({ config: frankenkitConfig })],
      });\n`,
      'utf8',
    );

    // Layer 2 (vite.config.ts) overrides Layer 3 (frankenkit.config.ts), while frankenkit.config.ts minify: true still applies
    const viteWins = await buildProject({ root: appDir, logLevel: 'silent' });
    expect(viteWins.outDir).toBe('vite-out');
    expect(viteWins.base).toBe('/vite/');
    expect(viteWins.mode).toBe('vite-mode');
    const viteAssets = await readdir(path.join(viteWins.outDirAbsolute, 'assets'));
    expect(viteAssets.some((f) => f.endsWith('.js.map'))).toBe(true);

    // Layer 1 (explicit buildProject options) overrides vite.config.ts and frankenkit.config.ts
    const cliWins = await buildProject({
      root: appDir,
      outDir: 'cli-out',
      base: '/cli/',
      mode: 'cli-mode',
      sourcemap: false,
      minify: false,
      logLevel: 'silent',
    });
    expect(cliWins.outDir).toBe('cli-out');
    expect(cliWins.base).toBe('/cli/');
    expect(cliWins.mode).toBe('cli-mode');
    const cliAssets = await readdir(path.join(cliWins.outDirAbsolute, 'assets'));
    expect(cliAssets.some((f) => f.endsWith('.js.map'))).toBe(false);
    const entryJs = cliAssets.find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(entryJs).toBeDefined();
    if (entryJs) {
      const code = await readFile(path.join(cliWins.outDirAbsolute, 'assets', entryJs), 'utf8');
      // Unminified code retains multiline formatting/whitespace
      expect(code).toContain('\n');
    }
  });

  it('protects external outDir when emptyOutDir is undefined and cleans it when emptyOutDir is true', async () => {
    const workspaceDir = await makeTempDir('frankenkit-external-workspace-');
    const appDir = await copyExampleApp('frankenkit-external-app-');
    const externalOutDir = path.join(workspaceDir, 'external-dist');
    await mkdir(externalOutDir, { recursive: true });
    const sentinelPath = path.join(externalOutDir, 'keep-me.txt');

    // Case A: emptyOutDir undefined -> Vite preserves existing files outside project root
    await writeFile(sentinelPath, 'preserve', 'utf8');
    await buildProject({
      root: appDir,
      outDir: externalOutDir,
      logLevel: 'silent',
    });
    expect(await fileExists(sentinelPath)).toBe(true);
    expect(await fileExists(path.join(externalOutDir, 'index.html'))).toBe(true);

    // Case B: emptyOutDir: true -> external outDir is emptied before writing output
    await writeFile(sentinelPath, 'remove', 'utf8');
    await buildProject({
      root: appDir,
      outDir: externalOutDir,
      emptyOutDir: true,
      logLevel: 'silent',
    });
    expect(await fileExists(sentinelPath)).toBe(false);
    expect(await fileExists(path.join(externalOutDir, 'index.html'))).toBe(true);
  });

  it('emits valid HTML asset references, copies public/ files, and bundles imported static assets', async () => {
    const appDir = await copyExampleApp('frankenkit-assets-');
    await mkdir(path.join(appDir, 'public'), { recursive: true });
    await writeFile(path.join(appDir, 'public/robots.txt'), 'User-agent: *\nAllow: /\n', 'utf8');
    await writeFile(
      path.join(appDir, 'src/badge.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="8"/></svg>\n',
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `import badgeUrl from '../../src/badge.svg';
      export default function Home() {
        return <main><img src={badgeUrl} alt="badge" /></main>;
      }\n`,
      'utf8',
    );

    const result = await buildProject({ root: appDir, logLevel: 'silent' });
    expect(await readFile(path.join(result.outDirAbsolute, 'robots.txt'), 'utf8')).toContain(
      'User-agent: *',
    );

    const html = await readFile(path.join(result.outDirAbsolute, 'index.html'), 'utf8');
    const assetMatches = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
    expect(assetMatches.length).toBeGreaterThanOrEqual(2);
    for (const assetPath of assetMatches) {
      if (!assetPath) continue;
      const diskPath = path.join(result.outDirAbsolute, assetPath.replace(/^\/+/, ''));
      expect(await fileExists(diskPath)).toBe(true);
    }

    const assetsDir = path.join(result.outDirAbsolute, 'assets');
    const jsFiles = (await readdir(assetsDir)).filter((f) => f.endsWith('.js'));
    const combinedJs = (
      await Promise.all(jsFiles.map((f) => readFile(path.join(assetsDir, f), 'utf8')))
    ).join('\n');
    expect(combinedJs).not.toMatch(/["']node:[^"']+["']/);
    expect(combinedJs).not.toContain('@frankenkit/router/scanner');
    expect(combinedJs).not.toContain('@frankenkit/router/typegen');
  });

  it('supports sourcemap modes (false, true, inline, hidden) and propagates bundler errors', async () => {
    const appDir = await copyExampleApp('frankenkit-sourcemaps-');

    // Default (false): no .map files, no sourceMappingURL
    const offRes = await buildProject({ root: appDir, outDir: 'dist-off', logLevel: 'silent' });
    const offAssets = await readdir(path.join(offRes.outDirAbsolute, 'assets'));
    expect(offAssets.some((f) => f.endsWith('.map'))).toBe(false);

    // true: .js.map files + sourceMappingURL
    const onRes = await buildProject({
      root: appDir,
      outDir: 'dist-on',
      sourcemap: true,
      logLevel: 'silent',
    });
    const onAssets = await readdir(path.join(onRes.outDirAbsolute, 'assets'));
    expect(onAssets.some((f) => f.endsWith('.js.map'))).toBe(true);
    const onEntry = onAssets.find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(onEntry).toBeDefined();
    if (onEntry) {
      const code = await readFile(path.join(onRes.outDirAbsolute, 'assets', onEntry), 'utf8');
      expect(code).toContain('//# sourceMappingURL=');
    }

    // inline: no .map files, inline data: URL in JS
    const inlineRes = await buildProject({
      root: appDir,
      outDir: 'dist-inline',
      sourcemap: 'inline',
      logLevel: 'silent',
    });
    const inlineAssets = await readdir(path.join(inlineRes.outDirAbsolute, 'assets'));
    expect(inlineAssets.some((f) => f.endsWith('.map'))).toBe(false);
    const inlineEntry = inlineAssets.find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(inlineEntry).toBeDefined();
    if (inlineEntry) {
      const code = await readFile(
        path.join(inlineRes.outDirAbsolute, 'assets', inlineEntry),
        'utf8',
      );
      expect(code).toContain('//# sourceMappingURL=data:application/json;base64,');
    }

    // hidden: .js.map files emitted, no sourceMappingURL in JS
    const hiddenRes = await buildProject({
      root: appDir,
      outDir: 'dist-hidden',
      sourcemap: 'hidden',
      logLevel: 'silent',
    });
    const hiddenAssets = await readdir(path.join(hiddenRes.outDirAbsolute, 'assets'));
    expect(hiddenAssets.some((f) => f.endsWith('.js.map'))).toBe(true);
    const hiddenEntry = hiddenAssets.find((f) => f.startsWith('index-') && f.endsWith('.js'));
    expect(hiddenEntry).toBeDefined();
    if (hiddenEntry) {
      const code = await readFile(
        path.join(hiddenRes.outDirAbsolute, 'assets', hiddenEntry),
        'utf8',
      );
      expect(code).not.toContain('//# sourceMappingURL=');
    }

    // Bundler error (missing import) fails with FrankenKitError
    await writeFile(
      path.join(appDir, 'app/routes/broken.tsx'),
      `import { nope } from './does-not-exist-anywhere';
      export default function Broken() { return <div>{String(nope)}</div>; }\n`,
      'utf8',
    );
    await expect(buildProject({ root: appDir, logLevel: 'silent' })).rejects.toThrow(
      FrankenKitError,
    );
  }, 20_000);

  it('code-splits representative routes, layouts, groups, and boundaries without leaking Node modules', async () => {
    const appDir = await copyExampleApp('frankenkit-routing-split-');
    await mkdir(path.join(appDir, 'app/routes/docs/nested'), { recursive: true });
    await mkdir(path.join(appDir, 'app/routes/(marketing)'), { recursive: true });

    await writeFile(
      path.join(appDir, 'app/routes/_error.tsx'),
      `export default function RootError() { return <div>Error</div>; }\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'app/routes/_not-found.tsx'),
      `export default function NotFound() { return <div>NotFound</div>; }\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'app/routes/docs/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
      export default function DocsLayout() { return <section data-docs><Outlet /></section>; }\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'app/routes/docs/[slug].tsx'),
      `export default function DocSlug() { return <div>DocSlugMarker</div>; }\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'app/routes/docs/nested/guide.tsx'),
      `export default function NestedGuide() { return <div>NestedGuideMarker</div>; }\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'app/routes/(marketing)/_layout.tsx'),
      `import { Outlet } from '@frankenkit/router';
      export default function MarketingLayout() { return <div data-mkt><Outlet /></div>; }\n`,
      'utf8',
    );
    await writeFile(
      path.join(appDir, 'app/routes/(marketing)/pricing.tsx'),
      `export default function Pricing() { return <div>PricingGroupMarker</div>; }\n`,
      'utf8',
    );

    const result = await buildProject({ root: appDir, manifest: true, logLevel: 'silent' });
    const viteManifestRaw = await readFile(
      path.join(result.outDirAbsolute, '.vite/manifest.json'),
      'utf8',
    );
    const viteManifest = JSON.parse(viteManifestRaw) as Record<
      string,
      { readonly file: string; readonly isDynamicEntry?: boolean }
    >;

    const dynamicChunks = Object.values(viteManifest).filter((entry) => entry.isDynamicEntry);
    // index, about, _layout, _error, _not-found, docs/_layout, docs/[slug], docs/nested/guide, (marketing)/_layout, (marketing)/pricing
    expect(dynamicChunks.length).toBeGreaterThanOrEqual(10);

    const assetsDir = path.join(result.outDirAbsolute, 'assets');
    const jsFiles = (await readdir(assetsDir)).filter((f) => f.endsWith('.js'));
    const combinedJs = (
      await Promise.all(jsFiles.map((f) => readFile(path.join(assetsDir, f), 'utf8')))
    ).join('\n');

    expect(combinedJs).toContain('routes/(marketing)/pricing');
    expect(combinedJs).toMatch(/["'`]\/pricing["'`]/);
    expect(combinedJs).not.toMatch(/["'`]\/\(marketing\)\/pricing["'`]/);
    expect(combinedJs).toContain('DocSlugMarker');
    expect(combinedJs).toContain('NestedGuideMarker');
    expect(combinedJs).toContain('PricingGroupMarker');
    expect(combinedJs).not.toMatch(/["']node:[^"']+["']/);
    expect(combinedJs).not.toContain('@frankenkit/router/scanner');
  });
});
