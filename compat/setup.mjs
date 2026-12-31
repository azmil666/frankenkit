import { existsSync } from 'node:fs';
import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const compatDir = import.meta.dirname;
const repoRoot = path.resolve(compatDir, '..');
const compatNm = path.join(compatDir, 'node_modules');
const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';

export async function ensureCompatLinks() {
  if (!existsSync(compatNm)) {
    throw new Error(
      'Missing compat/node_modules. Run: pnpm --dir compat install --ignore-workspace',
    );
  }
  const frankenkitScope = path.join(compatNm, '@frankenkit');
  await mkdir(frankenkitScope, { recursive: true });
  for (const pkg of ['core', 'router', 'server', 'react', 'node', 'vite', 'cli']) {
    const dest = path.join(frankenkitScope, pkg);
    if (!existsSync(dest)) {
      await symlink(path.join(repoRoot, `packages/frankenkit-${pkg}`), dest, dirSymlinkType);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await ensureCompatLinks();
  console.log('Linked @frankenkit/* packages into compat/node_modules.');
}
