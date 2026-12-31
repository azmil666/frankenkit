import { existsSync } from 'node:fs';
import { mkdir, readdir, symlink } from 'node:fs/promises';
import path from 'node:path';

const benchmarksDir = import.meta.dirname;
const repoRoot = path.resolve(benchmarksDir, '..');
const benchNodeModules = path.join(benchmarksDir, 'node_modules');
const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';

async function linkFixtureNodeModules(fixtureDir, includeCairn) {
  const targetNm = path.join(fixtureDir, 'node_modules');
  await mkdir(targetNm, { recursive: true });

  for (const entry of await readdir(benchNodeModules)) {
    if (entry === '.vite' || entry === '.bin' || entry === '@cairn') {
      continue;
    }
    const dest = path.join(targetNm, entry);
    if (!existsSync(dest)) {
      await symlink(path.join(benchNodeModules, entry), dest, dirSymlinkType);
    }
  }

  const binDir = path.join(benchNodeModules, '.bin');
  const targetBin = path.join(targetNm, '.bin');
  if (existsSync(binDir) && !existsSync(targetBin)) {
    await symlink(binDir, targetBin, dirSymlinkType);
  }

  if (includeCairn) {
    const cairnScope = path.join(targetNm, '@cairn');
    await mkdir(cairnScope, { recursive: true });
    for (const pkg of ['core', 'router', 'server', 'react', 'node', 'vite', 'cli']) {
      const dest = path.join(cairnScope, pkg);
      if (!existsSync(dest)) {
        await symlink(path.join(repoRoot, `packages/cairn-${pkg}`), dest, dirSymlinkType);
      }
    }
  }
}

export async function ensureBenchmarkFixturesLinked() {
  if (!existsSync(benchNodeModules)) {
    throw new Error(
      'Missing benchmarks/node_modules. Run: pnpm --dir benchmarks install --ignore-workspace',
    );
  }
  await linkFixtureNodeModules(path.join(benchmarksDir, 'fixtures/cairn'), true);
  await linkFixtureNodeModules(path.join(benchmarksDir, 'fixtures/react-router'), false);
  await linkFixtureNodeModules(path.join(benchmarksDir, 'fixtures/tanstack-start'), false);
  await linkFixtureNodeModules(path.join(benchmarksDir, 'fixtures/vite-minimal'), false);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await ensureBenchmarkFixturesLinked();
  console.log('Linked benchmark fixtures.');
}
