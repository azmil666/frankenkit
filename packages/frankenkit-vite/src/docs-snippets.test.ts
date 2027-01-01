import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { generateRouteTypes } from '@frankenkit/router/typegen';
import { afterEach, describe, expect, it } from 'vitest';
import { DOC_PAGES } from '../../../apps/website/src/data/docs.js';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

describe('apps/website documentation code snippets', () => {
  it('typechecks every TS/TSX snippet from DOC_PAGES against @frankenkit/* declarations', async () => {
    const appDir = await mkdtemp(path.join(tmpdir(), 'frankenkit-docs-snippets-'));
    tempDirs.push(appDir);

    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const exampleNm = path.join(repoRoot, 'examples/basic/node_modules');
    const nmDir = path.join(appDir, 'node_modules');
    await mkdir(nmDir, { recursive: true });
    const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';

    for (const entry of await readdir(exampleNm)) {
      if (entry === '@frankenkit') continue;
      await symlink(path.join(exampleNm, entry), path.join(nmDir, entry), dirSymlinkType);
    }

    const frankenkitScope = path.join(nmDir, '@frankenkit');
    await mkdir(frankenkitScope, { recursive: true });
    for (const pkg of ['core', 'router', 'server', 'react', 'vite']) {
      await symlink(
        path.join(repoRoot, `packages/frankenkit-${pkg}`),
        path.join(frankenkitScope, pkg),
        dirSymlinkType,
      );
    }

    let snippetCount = 0;
    for (const page of DOC_PAGES) {
      for (const section of page.sections) {
        const snippet = section.code;
        if (!snippet?.filename || (snippet.language !== 'ts' && snippet.language !== 'tsx')) {
          continue;
        }
        const targetFile = path.join(appDir, snippet.filename);
        await mkdir(path.dirname(targetFile), { recursive: true });
        await writeFile(targetFile, `${snippet.code}\n`, 'utf8');
        snippetCount += 1;
      }
    }
    expect(snippetCount).toBeGreaterThanOrEqual(7);

    // Ensure target routes referenced by doc snippets exist for typegen
    await writeFile(
      path.join(appDir, 'app/routes/thanks.tsx'),
      `export default function ThanksPage() { return <h1>Thanks</h1>; }\n`,
      'utf8',
    );
    await writeFile(path.join(appDir, 'src/index.css'), 'body { margin: 0; }\n', 'utf8');

    await writeFile(
      path.join(appDir, 'tsconfig.json'),
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            lib: ['ES2022', 'DOM', 'DOM.Iterable'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            strict: true,
            noUncheckedIndexedAccess: true,
            verbatimModuleSyntax: true,
            isolatedModules: true,
            skipLibCheck: true,
            noEmit: true,
            types: ['vite/client', '@frankenkit/vite/client'],
            rootDirs: ['.', './.frankenkit/types'],
          },
          include: ['src', 'app', '.frankenkit/types/**/*', 'frankenkit.config.ts'],
        },
        null,
        2,
      ),
      'utf8',
    );

    await generateRouteTypes({
      root: appDir,
      routesDir: path.join(appDir, 'app/routes'),
    });

    const fixtureRequire = createRequire(path.join(appDir, 'package.json'));
    const tscEntry = fixtureRequire.resolve('typescript/bin/tsc');
    const result = await execFileAsync(process.execPath, [tscEntry, '--noEmit'], { cwd: appDir });
    expect(result.stderr).toBe('');
  });
});
