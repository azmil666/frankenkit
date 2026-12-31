import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFrankenKitHandler } from '@frankenkit/server';
import { buildProject, startDevServer, type FrankenKitDevServer } from '@frankenkit/vite';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureCompatLinks } from './setup.mjs';

const compatDir = import.meta.dirname;
const activeServers: FrankenKitDevServer[] = [];

afterEach(async () => {
  await Promise.all(activeServers.splice(0).map((s) => s.close()));
});

describe('M8.4 third-party React compatibility (dev, build, SSR isolation)', () => {
  it('builds with zero duplicate React installations, emits CSS Modules, and isolates concurrent SSR requests', async () => {
    await ensureCompatLinks();

    const built = await buildProject({
      root: compatDir,
      diagnostics: true,
      logLevel: 'silent',
    });

    expect(built.ssr).toBe(true);
    expect(built.diagnostics).toBeDefined();

    // No duplicate React or React DOM packages in the client bundle
    const duplicates = built.diagnostics?.attribution.duplicatePackages ?? [];
    expect(duplicates.some((d) => d.packageName === 'react' || d.packageName === 'react-dom')).toBe(
      false,
    );

    // Emitted CSS includes CSS Module styles
    const assetsDir = path.join(built.clientOutDir ?? '', 'assets');
    const cssFiles = (await readdir(assetsDir)).filter((f) => f.endsWith('.css'));
    expect(cssFiles.length).toBeGreaterThan(0);
    const allCss = (
      await Promise.all(cssFiles.map((f) => readFile(path.join(assetsDir, f), 'utf8')))
    ).join('\n');
    expect(allCss).toContain('37');

    // Load built SSR server and verify concurrent request isolation for Zustand & TanStack Query
    const serverMod = (await import(pathToFileURL(built.serverEntry ?? '').href)) as {
      default: Parameters<typeof createFrankenKitHandler>[0];
    };
    const handler = createFrankenKitHandler(serverMod.default);

    const [resAlice, resBob] = await Promise.all([
      handler(new Request('http://127.0.0.1/?user=alice&count=11')),
      handler(new Request('http://127.0.0.1/?user=bob&count=77')),
    ]);

    expect(resAlice.status).toBe(200);
    expect(resBob.status).toBe(200);

    const [htmlAlice, htmlBob] = await Promise.all([resAlice.text(), resBob.text()]);

    expect(htmlAlice).toContain('Hello alice from SSR prefetch');
    expect(htmlAlice).toContain('11');
    expect(htmlAlice).not.toContain('Hello bob from SSR prefetch');
    expect(htmlAlice).not.toContain('Count: <!-- -->77');

    expect(htmlBob).toContain('Hello bob from SSR prefetch');
    expect(htmlBob).toContain('77');
    expect(htmlBob).not.toContain('Hello alice from SSR prefetch');
    expect(htmlBob).not.toContain('Count: <!-- -->11');
  });

  it('starts dev server, renders SSR HTML with all compatibility libraries, and supports HMR edits', async () => {
    await ensureCompatLinks();

    const server = await startDevServer({
      root: compatDir,
      host: '127.0.0.1',
      port: 0,
      logLevel: 'silent',
    });
    activeServers.push(server);

    const res = await fetch(`${server.url}?user=devuser&count=5`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('FrankenKit Third-Party React Compatibility');
    expect(html).toContain('Hello devuser from SSR prefetch');
    expect(html).toContain('5');

    // Verify HMR / SSR module invalidation on a component edit
    const routeFile = path.join(compatDir, 'app/routes/index.tsx');
    const original = await readFile(routeFile, 'utf8');
    try {
      const updated = original.replace(
        '<h1>FrankenKit Third-Party React Compatibility</h1>',
        '<h1>FrankenKit Third-Party React Compatibility HMR</h1>',
      );
      await writeFile(routeFile, updated, 'utf8');

      let observed = false;
      for (let i = 0; i < 40; i++) {
        const check = await fetch(`${server.url}?user=devuser&count=5`);
        const body = await check.text();
        if (body.includes('FrankenKit Third-Party React Compatibility HMR')) {
          observed = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(observed).toBe(true);
    } finally {
      await writeFile(routeFile, original, 'utf8');
    }
  });
});
