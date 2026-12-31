import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const benchmarksDir = import.meta.dirname;
const repoRoot = path.resolve(benchmarksDir, '..');

const { buildProject } = await import(
  pathToFileURL(path.join(repoRoot, 'packages/frankenkit-vite/dist/index.js')).href
);

const configPath = path.join(benchmarksDir, 'bundle-budgets.json');
const config = JSON.parse(await readFile(configPath, 'utf8'));

const failures = [];

for (const target of config.targets) {
  const targetRoot = path.resolve(repoRoot, target.root);
  const result = await buildProject({
    root: targetRoot,
    ssr: target.ssr,
    diagnostics: true,
    logLevel: 'silent',
  });

  if (!result.diagnostics) {
    failures.push(`${target.name}: buildProject() did not return bundle diagnostics.`);
    continue;
  }

  const diag = result.diagnostics;
  const { budgets } = target;

  const entryGzip = diag.initialEntry.sizes.gzipBytes;
  if (entryGzip > budgets.initialEntryGzipBytes) {
    failures.push(
      `${target.name} initialEntry.gzipBytes (${String(entryGzip)} B) exceeded budget (${String(budgets.initialEntryGzipBytes)} B).`,
    );
  }

  const totalGzip = diag.totals.uniqueClientAssets.sizes.gzipBytes;
  if (totalGzip > budgets.uniqueClientAssetsGzipBytes) {
    failures.push(
      `${target.name} totals.uniqueClientAssets.gzipBytes (${String(totalGzip)} B) exceeded budget (${String(budgets.uniqueClientAssetsGzipBytes)} B).`,
    );
  }

  for (const route of diag.routes) {
    const routeGzip = route.reachableEager.sizes.gzipBytes;
    if (routeGzip > budgets.maxRouteReachableEagerGzipBytes) {
      failures.push(
        `${target.name} route "${route.path}" (${route.id}) reachableEager.gzipBytes (${String(routeGzip)} B) exceeded budget (${String(budgets.maxRouteReachableEagerGzipBytes)} B).`,
      );
    }
  }

  console.log(
    `[budget OK] ${target.name}: initialEntry=${String(entryGzip)} B, uniqueTotal=${String(totalGzip)} B, routes=${String(diag.routes.length)}`,
  );
}

if (failures.length > 0) {
  console.error('\nBundle budget check FAILED:');
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

console.log('All deterministic bundle payload budgets passed.');
