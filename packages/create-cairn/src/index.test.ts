import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scaffoldProject } from './index.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cairn-scaffold-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('create-cairn', () => {
  it('scaffolds a minimal React + TypeScript + Vite 8 application', async () => {
    const dir = await makeTempDir();
    const targetDir = path.join(dir, 'my-cairn-app');

    const result = await scaffoldProject({ targetDir });

    expect(result.projectName).toBe('my-cairn-app');
    expect(result.createdFiles).toContain('package.json');
    expect(result.createdFiles).toContain('cairn.config.ts');
    expect(result.createdFiles).toContain('vite.config.ts');
    expect(result.createdFiles).toContain('src/main.tsx');
    expect(result.createdFiles).toContain('src/App.tsx');
    expect(result.createdFiles).toContain('src/index.css');
    expect(result.createdFiles).toContain('app/routes/_layout.tsx');
    expect(result.createdFiles).toContain('app/routes/index.tsx');
    expect(result.createdFiles).toContain('app/routes/about.tsx');

    const pkgRaw = await readFile(path.join(targetDir, 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw) as {
      name: string;
      scripts: Record<string, string>;
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.name).toBe('my-cairn-app');
    expect(pkg.scripts['dev']).toBe('cairn dev');
    expect(pkg.scripts['typecheck']).toBe('cairn typegen && tsc --noEmit');
    expect(pkg.scripts['build']).toBe('cairn typegen && tsc --noEmit && vite build');
    expect(pkg.dependencies['react']).toBe('^19.3.1');
    expect(pkg.dependencies['@cairn/core']).toBe('^0.1.0');
    expect(pkg.devDependencies['@cairn/cli']).toBe('^0.1.0');

    const tsconfigRaw = await readFile(path.join(targetDir, 'tsconfig.json'), 'utf8');
    const tsconfig = JSON.parse(tsconfigRaw) as {
      compilerOptions: { types: string[]; rootDirs: string[] };
      include: string[];
    };
    expect(tsconfig.compilerOptions.types).toContain('vite/client');
    expect(tsconfig.compilerOptions.types).toContain('@cairn/vite/client');
    expect(tsconfig.compilerOptions.rootDirs).toEqual(['.', './.cairn/types']);
    expect(tsconfig.include).toContain('.cairn/types/**/*');

    const appTsx = await readFile(path.join(targetDir, 'src/App.tsx'), 'utf8');
    expect(appTsx).toContain("import routes from 'virtual:cairn/routes';");
    expect(appTsx).toContain('<CairnRouter manifest={routes.manifest} modules={routes.modules} />');
  });

  it('rejects non-empty directory unless force is true', async () => {
    const dir = await makeTempDir();
    await writeFile(path.join(dir, 'existing.txt'), 'hello', 'utf8');

    await expect(scaffoldProject({ targetDir: dir })).rejects.toThrow('not empty');
    await expect(scaffoldProject({ targetDir: dir, force: true })).resolves.toMatchObject({
      targetDir: dir,
    });
  });
});
