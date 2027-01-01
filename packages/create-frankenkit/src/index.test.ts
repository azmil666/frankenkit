import { execFile } from 'node:child_process';
import { access, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { scaffoldProject } from './index.js';

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'frankenkit-scaffold-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })),
  );
});

const CHILD_PROCESS_TIMEOUT_MS = 25_000;

async function runNodeScript(
  cwd: string,
  scriptPath: string,
  args: readonly string[],
): Promise<void> {
  try {
    await execFileAsync(process.execPath, [scriptPath, ...args], {
      cwd,
      timeout: CHILD_PROCESS_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
  } catch (error: unknown) {
    const execErr = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(
      `Command "${scriptPath} ${args.join(' ')}" failed:\n${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}\n${execErr.message ?? ''}`,
      { cause: error },
    );
  }
}

async function runScaffoldVerification(targetDir: string): Promise<void> {
  const frankenkitEntry = path.join(targetDir, 'node_modules/@frankenkit/cli/bin/frankenkit.js');
  const tscEntry = path.join(targetDir, 'node_modules/typescript/bin/tsc');

  await runNodeScript(targetDir, frankenkitEntry, ['typegen']);
  await runNodeScript(targetDir, tscEntry, ['--noEmit']);
  await runNodeScript(targetDir, frankenkitEntry, ['build']);
}

describe('create-frankenkit', () => {
  it('scaffolds a minimal React + TypeScript + Vite 8 application', async () => {
    const dir = await makeTempDir();
    const targetDir = path.join(dir, 'my-frankenkit-app');

    const result = await scaffoldProject({ targetDir });

    expect(result.projectName).toBe('my-frankenkit-app');
    expect(result.createdFiles).toContain('package.json');
    expect(result.createdFiles).toContain('frankenkit.config.ts');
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
    expect(pkg.name).toBe('my-frankenkit-app');
    expect(pkg.scripts['dev']).toBe('frankenkit dev');
    expect(pkg.scripts['typegen']).toBe('frankenkit typegen');
    expect(pkg.scripts['typecheck']).toBe('tsc --noEmit');
    expect(pkg.scripts['build']).toBe('frankenkit typegen && tsc --noEmit && frankenkit build');
    expect(pkg.scripts['preview']).toBe('vite preview');
    expect(pkg.dependencies['react']).toBe('^19.3.1');
    expect(pkg.dependencies['@frankenkit/core']).toBe('^0.1.0');
    expect(pkg.dependencies['@frankenkit/router']).toBe('^0.1.0');
    expect(pkg.devDependencies['@frankenkit/cli']).toBe('^0.1.0');
    expect(pkg.devDependencies['@frankenkit/vite']).toBe('^0.1.0');

    const tsconfigRaw = await readFile(path.join(targetDir, 'tsconfig.json'), 'utf8');
    const tsconfig = JSON.parse(tsconfigRaw) as {
      compilerOptions: { types: string[]; rootDirs: string[] };
      include: string[];
    };
    expect(tsconfig.compilerOptions.types).toContain('vite/client');
    expect(tsconfig.compilerOptions.types).toContain('@frankenkit/vite/client');
    expect(tsconfig.compilerOptions.rootDirs).toEqual(['.', './.frankenkit/types']);
    expect(tsconfig.include).toContain('.frankenkit/types/**/*');

    const appTsx = await readFile(path.join(targetDir, 'src/App.tsx'), 'utf8');
    expect(appTsx).toContain("import routes from 'virtual:frankenkit/routes';");
    expect(appTsx).toContain(
      '<FrankenKitRouter manifest={routes.manifest} modules={routes.modules} />',
    );

    // Link workspace node_modules and verify the generated project runs typegen -> tsc -> frankenkit build
    const exampleNodeModules = path.resolve(
      import.meta.dirname,
      '../../../examples/basic/node_modules',
    );
    await symlink(
      exampleNodeModules,
      path.join(targetDir, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    await runScaffoldVerification(targetDir);

    await access(path.join(targetDir, 'dist/index.html'));
    const assets = await readdir(path.join(targetDir, 'dist/assets'));
    expect(assets.some((f) => f.endsWith('.js'))).toBe(true);
    expect(assets.some((f) => f.endsWith('.css'))).toBe(true);
  }, 45_000);

  it('rejects non-empty directory unless force is true', async () => {
    const dir = await makeTempDir();
    await writeFile(path.join(dir, 'existing.txt'), 'hello', 'utf8');

    await expect(scaffoldProject({ targetDir: dir })).rejects.toThrow('not empty');
    await expect(scaffoldProject({ targetDir: dir, force: true })).resolves.toMatchObject({
      targetDir: dir,
    });
  });

  it('scaffolds an SSR application with --ssr that runs typegen, tsc, and frankenkit build', async () => {
    const dir = await makeTempDir();
    const targetDir = path.join(dir, 'my-ssr-app');

    const result = await scaffoldProject({ targetDir, ssr: true });

    expect(result.projectName).toBe('my-ssr-app');
    expect(result.createdFiles).toContain('package.json');
    expect(result.createdFiles).toContain('frankenkit.config.ts');
    expect(result.createdFiles).toContain('src/main.tsx');
    expect(result.createdFiles).toContain('app/routes/_layout.tsx');
    expect(result.createdFiles).toContain('app/routes/_not-found.tsx');
    expect(result.createdFiles).not.toContain('src/App.tsx');

    const pkgRaw = await readFile(path.join(targetDir, 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw) as {
      scripts: Record<string, string>;
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.scripts['start']).toBe('frankenkit start');
    expect(pkg.scripts['preview']).toBeUndefined();
    expect(pkg.dependencies['@frankenkit/react']).toBe('^0.1.0');
    expect(pkg.dependencies['@frankenkit/server']).toBe('^0.1.0');
    expect(pkg.devDependencies['@frankenkit/node']).toBe('^0.1.0');

    const frankenkitConfig = await readFile(path.join(targetDir, 'frankenkit.config.ts'), 'utf8');
    expect(frankenkitConfig).toContain('ssr: true');

    const mainTsx = await readFile(path.join(targetDir, 'src/main.tsx'), 'utf8');
    expect(mainTsx).toContain("import { hydrateFrankenKit } from '@frankenkit/react/client';");

    const layoutTsx = await readFile(path.join(targetDir, 'app/routes/_layout.tsx'), 'utf8');
    expect(layoutTsx).toContain("from '@frankenkit/router'");
    expect(layoutTsx).not.toContain('@frankenkit/react/server');

    const ssrExampleNodeModules = path.resolve(
      import.meta.dirname,
      '../../../examples/ssr/node_modules',
    );
    await symlink(
      ssrExampleNodeModules,
      path.join(targetDir, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    await runScaffoldVerification(targetDir);

    await access(path.join(targetDir, 'dist/client/index.html'));
    await access(path.join(targetDir, 'dist/client/.vite/manifest.json'));
    await access(path.join(targetDir, 'dist/server/index.js'));
  }, 45_000);

  it('strips multiple leading dots/underscores in projectName and gives a clear error when target path is a file', async () => {
    const dir = await makeTempDir();
    const nestedDir = path.join(dir, '..__my-app');
    const result = await scaffoldProject({ targetDir: nestedDir });
    expect(result.projectName).toBe('my-app');

    const fileTarget = path.join(dir, 'existing-file');
    await writeFile(fileTarget, 'not a dir', 'utf8');
    await expect(scaffoldProject({ targetDir: fileTarget })).rejects.toThrow(
      /exists and is not a directory/,
    );
  });
});
