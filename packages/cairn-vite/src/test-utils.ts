import { mkdir, readdir, symlink } from 'node:fs/promises';
import path from 'node:path';

/**
 * Creates an isolated `node_modules` directory by symlinking all top-level entries
 * from `sourceNodeModules` except `.vite`, so each test gets its own Vite cache.
 */
export async function linkIsolatedNodeModules(
  sourceNodeModules: string,
  targetNodeModules: string,
): Promise<void> {
  await mkdir(targetNodeModules, { recursive: true });
  const entries = await readdir(sourceNodeModules);
  const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
  await Promise.all(
    entries
      .filter((entry) => entry !== '.vite')
      .map((entry) =>
        symlink(
          path.join(sourceNodeModules, entry),
          path.join(targetNodeModules, entry),
          dirSymlinkType,
        ),
      ),
  );
}
