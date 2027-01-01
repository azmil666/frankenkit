import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { generateRouteTypes } from './typegen.js';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const tscEntry = require.resolve('typescript/bin/tsc');
const tempDirs: string[] = [];

async function runTscNoEmit(tsconfigPath: string): Promise<void> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [
      tscEntry,
      '--noEmit',
      '-p',
      tsconfigPath,
    ]);
    expect(stdout).toBe('');
    expect(stderr).toBe('');
  } catch (error: unknown) {
    const execErr = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(
      `tsc --noEmit failed:\n${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}\n${execErr.message ?? ''}`,
      { cause: error },
    );
  }
}

async function makeTempDir(prefix = 'frankenkit-typegen-test-'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createRouteFiles(routesDir: string, files: readonly string[]): Promise<void> {
  for (const rel of files) {
    const full = path.join(routesDir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, 'export default function Route() { return null; }\n', 'utf8');
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('@frankenkit/router/typegen', () => {
  it('generates deterministic declarations for static, index, dynamic, multi-param, catch-all, and grouped routes', async () => {
    const root = await makeTempDir();
    const routesDir = path.join(root, 'app/routes');
    await createRouteFiles(routesDir, [
      'index.tsx',
      'about.tsx',
      'users/index.tsx',
      'users/[userId].tsx',
      'orgs/[orgId]/repos/[repoId].tsx',
      'docs/[...slug].tsx',
      '(marketing)/pricing.tsx',
      '_layout.tsx',
      '_error.tsx',
      '_not-found.tsx',
      '_components/Button.tsx',
      'about.test.tsx',
    ]);

    const result = await generateRouteTypes({ root, routesDir });

    expect(result.routeCount).toBe(7);
    expect(result.removedFiles).toEqual([]);
    expect(result.writtenFiles).toHaveLength(8); // routes.d.ts + 7 route +types files

    const registry = await readFile(path.join(result.outDir, 'routes.d.ts'), 'utf8');
    expect(registry).toContain("'/': {\n      readonly id: 'routes/index';");
    expect(registry).toContain("'/about': {\n      readonly id: 'routes/about';");
    expect(registry).toContain("'/pricing': {\n      readonly id: 'routes/(marketing)/pricing';");
    expect(registry).toContain("'/users': {\n      readonly id: 'routes/users/index';");
    expect(registry).toContain('readonly params: { readonly userId: string };');
    expect(registry).toContain(
      'readonly params: { readonly orgId: string; readonly repoId: string };',
    );
    expect(registry).toContain('readonly params: { readonly slug: string };');

    // Identical basenames in separate directories do not collide
    const rootIndexDecl = await readFile(
      path.join(result.outDir, 'app/routes/+types/index.d.ts'),
      'utf8',
    );
    const usersIndexDecl = await readFile(
      path.join(result.outDir, 'app/routes/users/+types/index.d.ts'),
      'utf8',
    );
    expect(rootIndexDecl).toContain("export type Id = 'routes/index';");
    expect(usersIndexDecl).toContain("export type Id = 'routes/users/index';");

    const userDecl = await readFile(
      path.join(result.outDir, 'app/routes/users/+types/[userId].d.ts'),
      'utf8',
    );
    expect(userDecl).toContain("export type Destination = '/users/[userId]';");
    expect(userDecl).toContain('readonly userId: string;');

    // Special and ignored files do not emit per-route +types files
    expect(await exists(path.join(result.outDir, 'app/routes/+types/_layout.d.ts'))).toBe(false);
    expect(await exists(path.join(result.outDir, 'app/routes/+types/_error.d.ts'))).toBe(false);
    expect(await exists(path.join(result.outDir, 'app/routes/+types/_not-found.d.ts'))).toBe(false);
    expect(
      await exists(path.join(result.outDir, 'app/routes/_components/+types/Button.d.ts')),
    ).toBe(false);
  });

  it('is idempotent on re-run, cleans stale declarations on removal/rename, and preserves unrelated files', async () => {
    const root = await makeTempDir();
    const routesDir = path.join(root, 'app/routes');
    await createRouteFiles(routesDir, ['index.tsx', 'old-page.tsx']);

    const first = await generateRouteTypes({ root, routesDir });
    expect(first.writtenFiles).toHaveLength(3);

    // Unrelated user file inside .frankenkit/ and .frankenkit/types/ must never be deleted
    const unrelatedInFrankenKit = path.join(root, '.frankenkit/notes.txt');
    const unrelatedInTypes = path.join(root, '.frankenkit/types/custom.d.ts');
    await writeFile(unrelatedInFrankenKit, 'keep me', 'utf8');
    await writeFile(unrelatedInTypes, '// custom user declaration\n', 'utf8');

    // Second run with no changes writes zero files
    const second = await generateRouteTypes({ root, routesDir });
    expect(second.writtenFiles).toEqual([]);
    expect(second.unchangedFiles).toHaveLength(3);
    expect(second.removedFiles).toEqual([]);

    // Rename old-page.tsx -> new-page.tsx
    await rm(path.join(routesDir, 'old-page.tsx'));
    await createRouteFiles(routesDir, ['new-page.tsx']);

    const third = await generateRouteTypes({ root, routesDir });
    expect(third.removedFiles).toEqual([
      path.join(third.outDir, 'app/routes/+types/old-page.d.ts'),
    ]);
    expect(await exists(path.join(third.outDir, 'app/routes/+types/old-page.d.ts'))).toBe(false);
    expect(await exists(path.join(third.outDir, 'app/routes/+types/new-page.d.ts'))).toBe(true);
    expect(await readFile(unrelatedInFrankenKit, 'utf8')).toBe('keep me');
    expect(await readFile(unrelatedInTypes, 'utf8')).toBe('// custom user declaration\n');
  });

  it('handles empty routesDir, spaces in paths, custom routesDir, and preserves valid output on error', async () => {
    const emptyRoot = await makeTempDir();
    const emptyRoutes = path.join(emptyRoot, 'app/routes');
    await mkdir(emptyRoutes, { recursive: true });
    const emptyResult = await generateRouteTypes({ root: emptyRoot, routesDir: emptyRoutes });
    expect(emptyResult.routeCount).toBe(0);
    expect(await exists(path.join(emptyResult.outDir, 'routes.d.ts'))).toBe(true);

    // Spaces in path + custom routesDir
    const spacedRoot = await makeTempDir('frankenkit space test-');
    const customRoutes = path.join(spacedRoot, 'src/pages');
    await createRouteFiles(customRoutes, ['index.tsx', 'blog/[slug].tsx']);
    const spacedResult = await generateRouteTypes({ root: spacedRoot, routesDir: customRoutes });
    expect(await exists(path.join(spacedResult.outDir, 'src/pages/blog/+types/[slug].d.ts'))).toBe(
      true,
    );

    // Invalid route added later must fail without deleting previous valid declarations
    await createRouteFiles(customRoutes, ['[bad-param].tsx']);
    await expect(generateRouteTypes({ root: spacedRoot, routesDir: customRoutes })).rejects.toThrow(
      'Invalid dynamic parameter name',
    );
    expect(await exists(path.join(spacedResult.outDir, 'src/pages/blog/+types/[slug].d.ts'))).toBe(
      true,
    );
  });

  it('passes real tsc --noEmit type-level checks for Route types, href(), and <Link>', async () => {
    const fixtureRoot = await makeTempDir('frankenkit-tsc-fixture-');
    const routesDir = path.join(fixtureRoot, 'app/routes');
    await createRouteFiles(routesDir, [
      'index.tsx',
      'about.tsx',
      'users/[userId].tsx',
      'docs/[...slug].tsx',
    ]);

    await generateRouteTypes({ root: fixtureRoot, routesDir });

    // Link workspace node_modules packages so tsc resolves @frankenkit/router, react, and @types/react
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const fixtureNodeModules = path.join(fixtureRoot, 'node_modules');
    await mkdir(path.join(fixtureNodeModules, '@frankenkit'), { recursive: true });
    await mkdir(path.join(fixtureNodeModules, '@types'), { recursive: true });
    const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(
      path.join(repoRoot, 'packages/frankenkit-router'),
      path.join(fixtureNodeModules, '@frankenkit/router'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'packages/frankenkit-core'),
      path.join(fixtureNodeModules, '@frankenkit/core'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'node_modules/react'),
      path.join(fixtureNodeModules, 'react'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'node_modules/@types/react'),
      path.join(fixtureNodeModules, '@types/react'),
      dirSymlinkType,
    );

    await writeFile(
      path.join(fixtureRoot, 'tsconfig.json'),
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
            skipLibCheck: true,
            noEmit: true,
            rootDirs: ['.', './.frankenkit/types'],
          },
          include: ['app', '.frankenkit/types/**/*'],
        },
        null,
        2,
      ),
      'utf8',
    );

    await writeFile(
      path.join(routesDir, 'users/[userId].tsx'),
      `import type { ReactElement } from 'react';
import { href, Link, useNavigate } from '@frankenkit/router';
import type { Route } from './+types/[userId]';

const _id: Route.Id = 'routes/users/[userId]';
const _path: Route.Path = '/users/:userId';
const _dest: Route.Destination = '/users/[userId]';
void _id;
void _path;
void _dest;

export default function UserPage({ params }: Route.ComponentProps): ReactElement {
  const uid: string = params.userId;

  // Valid href() calls
  const h1 = href('/');
  const h2 = href('/about');
  const h3 = href('/about?tab=team#bio');
  const h4 = href('/users/[userId]', { userId: uid });
  const h5 = href('/docs/[...slug]', { slug: 'guides/intro' });
  void [h1, h2, h3, h4, h5];

  // Invalid href() calls caught at compile time:
  // @ts-expect-error unknown destination
  href('/does-not-exist');
  // @ts-expect-error missing required parameter
  href('/users/[userId]');
  // @ts-expect-error wrong parameter name
  href('/users/[userId]', { id: uid });
  // @ts-expect-error unnecessary parameter on static route
  href('/about', { extra: '1' });

  const navigate = useNavigate();
  void navigate('/');
  void navigate('/about', { replace: true });
  void navigate('/about?tab=1#top');
  void navigate(href('/'));
  void navigate(href('/users/[userId]', { userId: uid }));
  void navigate(href('/users/[userId]?tab=profile', { userId: uid }));
  // @ts-expect-error unknown navigate destination
  void navigate('/does-not-exist');
  // @ts-expect-error raw dynamic pattern without href()
  void navigate('/users/[userId]');

  return (
    <div>
      <Link to="/">Home</Link>
      <Link to="/about">About</Link>
      <Link to="/about?ref=nav#top">AboutSuffix</Link>
      <Link to="/users/[userId]" params={{ userId: uid }}>
        User
      </Link>
      <Link to="/docs/[...slug]" params={{ slug: 'a/b' }}>
        Docs
      </Link>
      <Link to="https://example.com">External</Link>

      {/* @ts-expect-error unknown Link destination */}
      <Link to="/does-not-exist">Invalid</Link>
      {/* @ts-expect-error missing required Link params */}
      <Link to="/users/[userId]">MissingParams</Link>
      {/* @ts-expect-error wrong Link param key */}
      <Link to="/users/[userId]" params={{ wrong: uid }}>
        WrongParam
      </Link>
    </div>
  );
}
`,
      'utf8',
    );

    await runTscNoEmit(path.join(fixtureRoot, 'tsconfig.json'));
  });

  it('infers M6.1 LoaderArgs, ActionArgs, SearchValidator, LoaderData, ActionData, RegisteredRouteId, and Link search via tsc --noEmit', async () => {
    const fixtureRoot = await makeTempDir('frankenkit-typegen-m6-tsc-');
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const routesDir = path.join(fixtureRoot, 'app/routes');

    const nmDir = path.join(fixtureRoot, 'node_modules');
    const frankenkitScope = path.join(nmDir, '@frankenkit');
    await mkdir(frankenkitScope, { recursive: true });
    const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(
      path.join(repoRoot, 'packages/frankenkit-core'),
      path.join(frankenkitScope, 'core'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'packages/frankenkit-router'),
      path.join(frankenkitScope, 'router'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'node_modules/react'),
      path.join(nmDir, 'react'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'node_modules/@types/react'),
      path.join(nmDir, '@types-react-link'),
      dirSymlinkType,
    );
    await mkdir(path.join(nmDir, '@types'), { recursive: true });
    await symlink(
      path.join(repoRoot, 'node_modules/@types/react'),
      path.join(nmDir, '@types/react'),
      dirSymlinkType,
    );

    await writeFile(
      path.join(fixtureRoot, 'tsconfig.json'),
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            strict: true,
            noUncheckedIndexedAccess: true,
            noEmit: true,
            skipLibCheck: true,
            rootDirs: ['.', './.frankenkit/types'],
          },
          include: ['app', 'src', '.frankenkit/types/**/*'],
        },
        null,
        2,
      ),
      'utf8',
    );

    await mkdir(path.join(routesDir, 'users'), { recursive: true });
    await writeFile(
      path.join(routesDir, 'index.tsx'),
      `import type { Route } from './+types/index';

export default function HomePage({ loaderData, actionData }: Route.ComponentProps) {
  const checkUndefinedLoader: undefined = loaderData;
  const checkUndefinedAction: undefined = actionData;
  void checkUndefinedLoader;
  void checkUndefinedAction;
  return null;
}
`,
      'utf8',
    );

    await writeFile(
      path.join(routesDir, 'users/[userId].tsx'),
      `import type { SearchValidator } from '@frankenkit/router';
import type { Route } from './+types/[userId]';

export const validateSearch: SearchValidator<{ readonly page: number; readonly filter?: string }> = (raw) => ({
  page: Number(raw['page'] ?? 1),
  ...(typeof raw['filter'] === 'string' ? { filter: raw['filter'] } : {}),
});

export async function loader({ params, search, context }: Route.LoaderArgs) {
  const uid: string = params.userId;
  const page: number = search.page;
  const url: URL = context.url;
  void url;
  if (uid === 'redirect') {
    return new Response(null, { status: 302, headers: { location: '/' } });
  }
  return { uid, page, role: 'member' as const };
}

export async function action({ params, request }: Route.ActionArgs) {
  const form = await request.formData();
  return { updated: params.userId, ok: form.has('name') };
}

export default function UserPage({ params, loaderData, search, actionData }: Route.ComponentProps) {
  const uid: string = params.userId;
  const page: number | undefined = search?.page;
  const role: 'member' | undefined = loaderData?.role;
  const updated: string | undefined = actionData?.updated;
  // @ts-expect-error Response is excluded from LoaderData
  const badLoader: Response | undefined = loaderData;
  void uid;
  void page;
  void role;
  void updated;
  void badLoader;
  return null;
}
`,
      'utf8',
    );

    await generateRouteTypes({ root: fixtureRoot, routesDir });

    await mkdir(path.join(fixtureRoot, 'src'), { recursive: true });
    await writeFile(
      path.join(fixtureRoot, 'src/check.tsx'),
      `import { Link, type RegisteredRouteId } from '@frankenkit/router';

const validId: RegisteredRouteId = 'routes/users/[userId]';
// @ts-expect-error unregistered route id
const invalidId: RegisteredRouteId = 'routes/missing';
void validId;
void invalidId;

export function NavCheck() {
  return (
    <div>
      <Link to="/users/[userId]" params={{ userId: 'ada' }} search={{ page: 2, filter: 'active' }}>
        User
      </Link>
      {/* @ts-expect-error wrong search property type */}
      <Link to="/users/[userId]" params={{ userId: 'ada' }} search={{ page: 'two' }}>
        BadSearchType
      </Link>
      {/* @ts-expect-error search not accepted on route without validateSearch */}
      <Link to="/" search={{ extra: true }}>
        BadHomeSearch
      </Link>
    </div>
  );
}
`,
      'utf8',
    );

    await runTscNoEmit(path.join(fixtureRoot, 'tsconfig.json'));
  });

  it('generates API route +types/route.d.ts, excludes API routes from FrankenKitRouteRegistry, and types FrankenKitAppLocals via @frankenkit/router augmentation', async () => {
    const fixtureRoot = await makeTempDir('frankenkit-typegen-m7-tsc-');
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const routesDir = path.join(fixtureRoot, 'app/routes');

    const nmDir = path.join(fixtureRoot, 'node_modules');
    const frankenkitScope = path.join(nmDir, '@frankenkit');
    await mkdir(frankenkitScope, { recursive: true });
    const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(
      path.join(repoRoot, 'packages/frankenkit-core'),
      path.join(frankenkitScope, 'core'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'packages/frankenkit-router'),
      path.join(frankenkitScope, 'router'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'node_modules/react'),
      path.join(nmDir, 'react'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'node_modules/@types/react'),
      path.join(nmDir, '@types-react-link'),
      dirSymlinkType,
    );
    await mkdir(path.join(nmDir, '@types'), { recursive: true });
    await symlink(
      path.join(repoRoot, 'node_modules/@types/react'),
      path.join(nmDir, '@types/react'),
      dirSymlinkType,
    );

    await mkdir(path.join(routesDir, 'api/users/[id]'), { recursive: true });
    await mkdir(path.join(fixtureRoot, 'src'), { recursive: true });

    await writeFile(
      path.join(fixtureRoot, 'tsconfig.json'),
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            strict: true,
            noUncheckedIndexedAccess: true,
            noEmit: true,
            skipLibCheck: true,
            rootDirs: ['.', './.frankenkit/types'],
          },
          include: ['src', 'app', '.frankenkit/types/**/*'],
        },
        null,
        2,
      ),
      'utf8',
    );

    await writeFile(
      path.join(fixtureRoot, 'src/env.d.ts'),
      `import '@frankenkit/router';

declare module '@frankenkit/router' {
  interface FrankenKitAppLocals {
    requestId: string;
    user: {
      id: string;
    } | null;
  }
}
`,
      'utf8',
    );

    await writeFile(
      path.join(routesDir, '_middleware.ts'),
      `import type { FrankenKitMiddleware } from '@frankenkit/router';

export const middleware: FrankenKitMiddleware = async (context, next) => {
  context.locals.requestId = 'req-1';
  context.locals.user = { id: 'u-1' };
  // @ts-expect-error unknown locals key rejected when FrankenKitAppLocals is augmented
  context.locals.unknownKey = true;
  return next();
};
`,
      'utf8',
    );

    await writeFile(
      path.join(routesDir, 'index.tsx'),
      `import type { Route } from './+types/index';

export function loader({ context }: Route.LoaderArgs) {
  const reqId: string = context.locals.requestId;
  return { reqId };
}

export default function Home({ loaderData }: Route.ComponentProps) {
  return <div>{loaderData?.reqId}</div>;
}
`,
      'utf8',
    );

    await writeFile(
      path.join(routesDir, 'api/users/[id]/route.ts'),
      `import type { Route } from './+types/route';

export const GET: Route.ApiHandler = async ({ params, locals }) => {
  const id: string = params.id;
  const reqId: string = locals.requestId;
  const userId: string | undefined = locals.user?.id;
  return Response.json({ id, reqId, userId });
};
`,
      'utf8',
    );

    await generateRouteTypes({ root: fixtureRoot, routesDir });

    const registryDts = await readFile(
      path.join(fixtureRoot, '.frankenkit/types/routes.d.ts'),
      'utf8',
    );
    expect(registryDts).toContain("'/'");
    expect(registryDts).not.toContain('/api/users/[id]');

    const apiRouteDts = await readFile(
      path.join(fixtureRoot, '.frankenkit/types/app/routes/api/users/[id]/+types/route.d.ts'),
      'utf8',
    );
    expect(apiRouteDts).toContain("export type Id = 'routes/api/users/[id]/route';");
    expect(apiRouteDts).toContain("export type Path = '/api/users/:id';");
    expect(apiRouteDts).toContain('export type ApiArgs = FrankenKitApiHandlerArgs<Params>;');
    expect(apiRouteDts).toContain('export type ApiHandler = FrankenKitApiHandler<Params>;');

    await writeFile(
      path.join(fixtureRoot, 'src/usage.tsx'),
      `import { href } from '@frankenkit/router';

export function checkPageOnlyRegistry() {
  void href('/');
  // @ts-expect-error API route must not be a page registry destination
  void href('/api/users/[id]', { id: '1' });
}
`,
      'utf8',
    );

    await runTscNoEmit(path.join(fixtureRoot, 'tsconfig.json'));
  });

  it('supports NodeNext moduleResolution and useLoaderData<typeof loader>() / useActionData<typeof action>() inference', async () => {
    const fixtureRoot = await makeTempDir();
    const routesDir = path.join(fixtureRoot, 'app/routes');
    await mkdir(path.join(routesDir, 'posts'), { recursive: true });
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
    const nmDir = path.join(fixtureRoot, 'node_modules');
    await mkdir(path.join(nmDir, '@frankenkit'), { recursive: true });
    await mkdir(path.join(nmDir, '@types'), { recursive: true });
    await symlink(
      path.join(repoRoot, 'packages/frankenkit-router'),
      path.join(nmDir, '@frankenkit/router'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'packages/frankenkit-core'),
      path.join(nmDir, '@frankenkit/core'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'node_modules/react'),
      path.join(nmDir, 'react'),
      dirSymlinkType,
    );
    await symlink(
      path.join(repoRoot, 'node_modules/@types/react'),
      path.join(nmDir, '@types/react'),
      dirSymlinkType,
    );
    await writeFile(
      path.join(fixtureRoot, 'package.json'),
      JSON.stringify({ name: 'nodenext-fixture', type: 'module' }, null, 2),
      'utf8',
    );
    await writeFile(
      path.join(fixtureRoot, 'tsconfig.json'),
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            jsx: 'react-jsx',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            rootDirs: ['.', '.frankenkit/types'],
          },
          include: ['app/**/*.ts', 'app/**/*.tsx', '.frankenkit/types/**/*.d.ts'],
        },
        null,
        2,
      ),
      'utf8',
    );

    await writeFile(
      path.join(routesDir, 'posts/[id].tsx'),
      `import { Link, href, useActionData, useLoaderData, useRouteLoaderData } from '@frankenkit/router';
import type { SearchValidator } from '@frankenkit/router';
import type { Route } from './+types/[id].js';

export const validateSearch: SearchValidator<{ readonly tab?: string }> = (raw) => ({
  ...(typeof raw['tab'] === 'string' ? { tab: raw['tab'] } : {}),
});

export function loader({ params }: Route.LoaderArgs) {
  return { id: params.id, count: 42 };
}

export function action() {
  return { saved: true };
}

export default function PostPage() {
  const data = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const sameData = useRouteLoaderData<typeof loader>('routes/posts/[id]');
  const _id: string = data.id;
  const _count: number = data.count;
  const _saved: boolean | undefined = actionData?.saved;
  const _sameCount: number | undefined = sameData?.count;
  const url = href('/posts/[id]', { id: _id }, { tab: 'info' });
  const target: '/posts/[id]' | '/about' = '/posts/[id]' as '/posts/[id]' | '/about';
  return (
    <div>
      <span>{url}</span>
      <span>{_count}</span>
      <span>{String(_saved)}</span>
      <span>{String(_sameCount)}</span>
      <Link to={target} params={{ id: _id }}>Next</Link>
    </div>
  );
}
`,
      'utf8',
    );
    await writeFile(
      path.join(routesDir, 'about.tsx'),
      `export default function About() { return <div>About</div>; }\n`,
      'utf8',
    );

    await generateRouteTypes({ root: fixtureRoot, routesDir });

    const registryDts = await readFile(
      path.join(fixtureRoot, '.frankenkit/types/routes.d.ts'),
      'utf8',
    );
    expect(registryDts).toContain("from './app/routes/posts/[id].js'");

    const postDts = await readFile(
      path.join(fixtureRoot, '.frankenkit/types/app/routes/posts/+types/[id].d.ts'),
      'utf8',
    );
    expect(postDts).toContain("import type * as RouteModule from '../[id].js';");

    await runTscNoEmit(path.join(fixtureRoot, 'tsconfig.json'));
  });
});
