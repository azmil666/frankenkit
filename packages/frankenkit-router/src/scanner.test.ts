import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FrankenKitError } from '@frankenkit/core';
import { matchRoutes } from './matcher.js';
import { scanRoutes } from './scanner.js';

const tempDirs: string[] = [];

async function createRoutesFixture(files: readonly string[]): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'frankenkit-scanner-test-'));
  tempDirs.push(dir);
  for (const rel of files) {
    const full = path.join(dir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, 'export default function Route() { return null; }\n', 'utf8');
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('@frankenkit/router/scanner', () => {
  it('discovers root, static, nested, dynamic, multi-param, and catch-all routes', async () => {
    const dir = await createRoutesFixture([
      'index.tsx',
      'about.tsx',
      'dashboard/index.tsx',
      'dashboard/settings.tsx',
      'users/[userId].tsx',
      'orgs/[orgId]/repos/[repoId].tsx',
      'docs/[...slug].tsx',
    ]);

    const manifest = await scanRoutes(dir);
    const byPath = new Map(manifest.routes.map((r) => [r.path, r]));

    expect(byPath.get('/')).toMatchObject({
      id: 'routes/index',
      isIndex: true,
      paramNames: [],
    });
    expect(byPath.get('/about')).toMatchObject({
      id: 'routes/about',
      isIndex: false,
    });
    expect(byPath.get('/dashboard')).toMatchObject({
      id: 'routes/dashboard/index',
      isIndex: true,
    });
    expect(byPath.get('/dashboard/settings')).toMatchObject({
      id: 'routes/dashboard/settings',
    });
    expect(byPath.get('/users/:userId')).toMatchObject({
      id: 'routes/users/[userId]',
      paramNames: ['userId'],
    });
    expect(byPath.get('/orgs/:orgId/repos/:repoId')).toMatchObject({
      id: 'routes/orgs/[orgId]/repos/[repoId]',
      paramNames: ['orgId', 'repoId'],
    });
    expect(byPath.get('/docs/*slug')).toMatchObject({
      id: 'routes/docs/[...slug]',
      paramNames: ['slug'],
    });
  });

  it('scopes route groups to layouts while omitting groups from URLs', async () => {
    const dir = await createRoutesFixture([
      '_layout.tsx',
      '_error.tsx',
      '_not-found.tsx',
      '(marketing)/_layout.tsx',
      '(marketing)/about.tsx',
      '(dashboard)/_layout.tsx',
      '(dashboard)/_error.tsx',
      '(dashboard)/settings.tsx',
    ]);

    const manifest = await scanRoutes(dir);
    const byId = new Map(manifest.routes.map((r) => [r.id, r]));

    const about = byId.get('routes/(marketing)/about');
    expect(about).toMatchObject({
      path: '/about',
      layoutIds: ['routes/_layout', 'routes/(marketing)/_layout'],
      parentId: 'routes/(marketing)/_layout',
      errorId: 'routes/_error',
      notFoundId: 'routes/_not-found',
    });

    const settings = byId.get('routes/(dashboard)/settings');
    expect(settings).toMatchObject({
      path: '/settings',
      layoutIds: ['routes/_layout', 'routes/(dashboard)/_layout'],
      parentId: 'routes/(dashboard)/_layout',
      errorId: 'routes/(dashboard)/_error',
      notFoundId: 'routes/_not-found',
    });
  });

  it('ignores dotfiles, tests, declarations, non-route assets, and underscore helpers', async () => {
    const dir = await createRoutesFixture([
      'index.tsx',
      '.DS_Store',
      'about.test.tsx',
      'about.spec.ts',
      'types.d.ts',
      'styles.css',
      '_helpers.ts',
      '_components/Button.tsx',
    ]);

    const manifest = await scanRoutes(dir);
    expect(manifest.routes).toHaveLength(1);
    expect(manifest.routes[0]?.id).toBe('routes/index');
  });

  it('throws FrankenKitError when routes directory does not exist', async () => {
    const missing = path.join(tmpdir(), 'frankenkit-nonexistent-routes-dir-12345');
    await expect(scanRoutes(missing)).rejects.toThrow(FrankenKitError);
  });

  it('allows different complete URL patterns like users/[id].tsx and users/[userId]/posts.tsx', async () => {
    const dir = await createRoutesFixture(['users/[id].tsx', 'users/[userId]/posts.tsx']);
    const manifest = await scanRoutes(dir);
    expect(manifest.routes.map((r) => r.path)).toEqual(['/users/:userId/posts', '/users/:id']);
  });

  it('rejects duplicate URL patterns and cross-group conflicts', async () => {
    const dupUsers = await createRoutesFixture(['users/index.tsx', 'users.tsx']);
    await expect(scanRoutes(dupUsers)).rejects.toThrow('Duplicate route pattern');

    const dupGroups = await createRoutesFixture(['(marketing)/index.tsx', '(dashboard)/index.tsx']);
    await expect(scanRoutes(dupGroups)).rejects.toThrow('Duplicate route pattern');
  });

  it('rejects conflicting dynamic parameter names at the same URL pattern or branch node', async () => {
    const sameLeaf = await createRoutesFixture(['users/[id].tsx', 'users/[userId].tsx']);
    await expect(scanRoutes(sameLeaf)).rejects.toThrow('Duplicate route pattern');

    const sameBranch = await createRoutesFixture([
      'users/[id]/settings.tsx',
      'users/[userId]/posts.tsx',
    ]);
    await expect(scanRoutes(sameBranch)).rejects.toThrow('Conflicting dynamic parameter names');

    const nestedCatchAllBranch = await createRoutesFixture([
      'orgs/[orgId]/repos/[repoId].tsx',
      'orgs/[org]/repos/[...rest].tsx',
    ]);
    await expect(scanRoutes(nestedCatchAllBranch)).rejects.toThrow(
      'Conflicting dynamic parameter names',
    );

    const indexBranchConflict = await createRoutesFixture([
      'users/[id]/index.tsx',
      'users/[userId]/posts.tsx',
    ]);
    await expect(scanRoutes(indexBranchConflict)).rejects.toThrow(
      'Conflicting dynamic parameter names',
    );

    const indexBranchConsistent = await createRoutesFixture([
      'users/[id]/index.tsx',
      'users/[id]/posts.tsx',
    ]);
    const consistentManifest = await scanRoutes(indexBranchConsistent);
    expect(consistentManifest.routes.map((r) => r.path)).toEqual([
      '/users/:id/posts',
      '/users/:id',
    ]);
  });

  it('recognizes _not-found.tsx as a boundary while ignoring _not_found.tsx', async () => {
    const dir = await createRoutesFixture(['index.tsx', '_not-found.tsx', '_not_found.tsx']);
    const manifest = await scanRoutes(dir);

    expect(manifest.routes.map((r) => r.id)).toEqual(['routes/index']);
    expect(manifest.notFounds.map((nf) => nf.id)).toEqual(['routes/_not-found']);
  });

  it('returns an empty manifest for an empty routes directory', async () => {
    const dir = await createRoutesFixture([]);
    const manifest = await scanRoutes(dir);

    expect(manifest.routes).toEqual([]);
    expect(manifest.layouts).toEqual([]);
    expect(manifest.errors).toEqual([]);
    expect(manifest.notFounds).toEqual([]);
  });

  it('skips symlinked files and directories without traversing outside routesDir', async () => {
    const outsideDir = await createRoutesFixture(['secret.tsx']);
    const routesDir = await createRoutesFixture(['index.tsx']);

    await symlink(
      outsideDir,
      path.join(routesDir, 'linked-dir'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    try {
      await symlink(
        path.join(outsideDir, 'secret.tsx'),
        path.join(routesDir, 'linked-file.tsx'),
        'file',
      );
    } catch (error) {
      if (!(
        process.platform === 'win32' &&
        error instanceof Error &&
        'code' in error &&
        error.code === 'EPERM'
      )) {
        throw error;
      }
    }

    const manifest = await scanRoutes(routesDir);
    expect(manifest.routes.map((r) => r.id)).toEqual(['routes/index']);
  });

  it('performs a scanRoutes -> matchRoutes roundtrip preserving group isolation on 404s', async () => {
    const dir = await createRoutesFixture([
      '_layout.tsx',
      '(marketing)/_layout.tsx',
      '(marketing)/_not-found.tsx',
      '(marketing)/about.tsx',
      '(dashboard)/_layout.tsx',
      '(dashboard)/settings.tsx',
      'docs/_layout.tsx',
      'docs/index.tsx',
    ]);

    const manifest = await scanRoutes(dir);

    // Matched routes inside groups retain their respective group layouts
    const aboutMatch = matchRoutes(manifest, '/about');
    expect(aboutMatch.isNotFound).toBe(false);
    expect(aboutMatch.layoutIds).toEqual(['routes/_layout', 'routes/(marketing)/_layout']);

    const settingsMatch = matchRoutes(manifest, '/settings');
    expect(settingsMatch.isNotFound).toBe(false);
    expect(settingsMatch.layoutIds).toEqual(['routes/_layout', 'routes/(dashboard)/_layout']);

    // Global 404 must NOT include group layouts or group _not-found.tsx
    const global404 = matchRoutes(manifest, '/unknown');
    expect(global404.isNotFound).toBe(true);
    expect(global404.notFoundRoute).toBeUndefined();
    expect(global404.layoutIds).toEqual(['routes/_layout']);

    // Non-group nested layout still resolves on 404 under /docs/*
    const docs404 = matchRoutes(manifest, '/docs/missing');
    expect(docs404.isNotFound).toBe(true);
    expect(docs404.layoutIds).toEqual(['routes/_layout', 'routes/docs/_layout']);
  });

  it('rejects invalid parameter names, catch-all positions, malformed brackets, and special conflicts', async () => {
    await expect(scanRoutes(await createRoutesFixture(['[user-id].tsx']))).rejects.toThrow(
      'Invalid dynamic parameter name',
    );
    await expect(scanRoutes(await createRoutesFixture(['[123].tsx']))).rejects.toThrow(
      'Invalid dynamic parameter name',
    );
    await expect(scanRoutes(await createRoutesFixture(['[...bad-slug].tsx']))).rejects.toThrow(
      'Invalid catch-all parameter name',
    );
    await expect(
      scanRoutes(await createRoutesFixture(['docs/[...slug]/page.tsx'])),
    ).rejects.toThrow('terminal position');
    await expect(scanRoutes(await createRoutesFixture(['[].tsx']))).rejects.toThrow(
      'empty or nested brackets',
    );
    await expect(scanRoutes(await createRoutesFixture(['[[id]].tsx']))).rejects.toThrow(
      'empty or nested brackets',
    );
    await expect(scanRoutes(await createRoutesFixture(['prefix-[id].tsx']))).rejects.toThrow(
      'brackets must wrap the entire segment',
    );
    await expect(scanRoutes(await createRoutesFixture(['(marketing).tsx']))).rejects.toThrow(
      'may only be used on directories',
    );
    await expect(
      scanRoutes(await createRoutesFixture(['_layout.tsx', '_layout.ts'])),
    ).rejects.toThrow('Conflicting "layout" special files');
  });

  it('discovers root, nested, dynamic, and catch-all API routes separately from page routes', async () => {
    const rootApiDir = await createRoutesFixture(['route.ts']);
    const rootManifest = await scanRoutes(rootApiDir);
    expect(rootManifest.routes).toEqual([]);
    expect(rootManifest.apiRoutes?.map((r) => ({ id: r.id, path: r.path }))).toEqual([
      { id: 'routes/route', path: '/' },
    ]);

    const apiDir = await createRoutesFixture([
      'index.tsx',
      'api/health/route.js',
      'api/users/[id]/route.ts',
      'api/files/[...path]/route.ts',
      '(v1)/api/ping/route.ts',
    ]);
    const manifest = await scanRoutes(apiDir);

    expect(manifest.routes.map((r) => r.path)).toEqual(['/']);
    expect(manifest.apiRoutes?.map((r) => ({ path: r.path, params: r.paramNames }))).toEqual([
      { path: '/api/files/*path', params: ['path'] },
      { path: '/api/health', params: [] },
      { path: '/api/ping', params: [] },
      { path: '/api/users/:id', params: ['id'] },
    ]);
  });

  it('discovers _middleware.ts/.js and records outer-to-inner middlewareIds on pages and API routes', async () => {
    const dir = await createRoutesFixture([
      '_middleware.ts',
      'index.tsx',
      'api/_middleware.js',
      'api/users/[id]/_middleware.ts',
      'api/users/[id]/route.ts',
      'dashboard/_middleware.ts',
      'dashboard/settings.tsx',
    ]);
    const manifest = await scanRoutes(dir);

    expect(manifest.routes.map((r) => r.path)).toEqual(['/dashboard/settings', '/']);
    expect(manifest.middlewares?.map((m) => ({ id: m.id, scopePath: m.scopePath }))).toEqual([
      { id: 'routes/_middleware', scopePath: '/' },
      { id: 'routes/api/_middleware', scopePath: '/api' },
      { id: 'routes/api/users/[id]/_middleware', scopePath: '/api/users/:id' },
      { id: 'routes/dashboard/_middleware', scopePath: '/dashboard' },
    ]);

    const home = manifest.routes.find((r) => r.path === '/');
    const settings = manifest.routes.find((r) => r.path === '/dashboard/settings');
    const userApi = manifest.apiRoutes?.find((r) => r.path === '/api/users/:id');

    expect(home?.middlewareIds).toEqual(['routes/_middleware']);
    expect(settings?.middlewareIds).toEqual(['routes/_middleware', 'routes/dashboard/_middleware']);
    expect(userApi?.middlewareIds).toEqual([
      'routes/_middleware',
      'routes/api/_middleware',
      'routes/api/users/[id]/_middleware',
    ]);
  });

  it('rejects page/API conflicts, duplicate API/middleware files, and unsupported .tsx/.jsx extensions', async () => {
    await expect(scanRoutes(await createRoutesFixture(['index.tsx', 'route.ts']))).rejects.toThrow(
      'Conflicting page and API route pattern',
    );
    await expect(
      scanRoutes(await createRoutesFixture(['users.tsx', 'users/route.ts'])),
    ).rejects.toThrow('Conflicting page and API route pattern');
    await expect(
      scanRoutes(await createRoutesFixture(['api/route.ts', 'api/route.js'])),
    ).rejects.toThrow('Conflicting API route files');
    await expect(
      scanRoutes(await createRoutesFixture(['_middleware.ts', '_middleware.js'])),
    ).rejects.toThrow('Conflicting middleware files');
    await expect(scanRoutes(await createRoutesFixture(['api/route.tsx']))).rejects.toThrow(
      'only ".ts" and ".js" extensions are supported',
    );
    await expect(scanRoutes(await createRoutesFixture(['_middleware.jsx']))).rejects.toThrow(
      'only ".ts" and ".js" extensions are supported',
    );
  });
});
