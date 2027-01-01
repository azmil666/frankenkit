import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseSync } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildProject,
  startDevServer,
  stripClientRouteModule,
  type AstNode,
  type FrankenKitDevServer,
} from './index.js';

const tempDirs: string[] = [];
const activeServers: FrankenKitDevServer[] = [];

async function makeTempDir(prefix = 'frankenkit-route-strip-test-'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function parse(code: string): AstNode {
  return parseSync('route.js', code).program as unknown as AstNode;
}

async function createSsrRouteApp(prefix = 'frankenkit-strip-app-'): Promise<string> {
  const appDir = await makeTempDir(prefix);
  const repoRoot = path.resolve(import.meta.dirname, '../../..');
  const exampleDir = path.join(repoRoot, 'examples/basic');

  await cp(exampleDir, appDir, {
    recursive: true,
    filter: (src) =>
      !src.includes('node_modules') && !src.includes('dist') && !src.includes('.frankenkit'),
  });

  const nmDir = path.join(appDir, 'node_modules');
  await mkdir(nmDir, { recursive: true });
  const dirSymlinkType = process.platform === 'win32' ? 'junction' : 'dir';
  const exampleNm = path.join(exampleDir, 'node_modules');
  for (const entry of await readdir(exampleNm)) {
    if (entry === '@frankenkit') continue;
    await symlink(path.join(exampleNm, entry), path.join(nmDir, entry), dirSymlinkType);
  }
  const frankenkitScope = path.join(nmDir, '@frankenkit');
  await mkdir(frankenkitScope, { recursive: true });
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
    path.join(repoRoot, 'packages/frankenkit-vite'),
    path.join(frankenkitScope, 'vite'),
    dirSymlinkType,
  );
  await symlink(
    path.join(repoRoot, 'packages/frankenkit-server'),
    path.join(frankenkitScope, 'server'),
    dirSymlinkType,
  );
  await symlink(
    path.join(repoRoot, 'packages/frankenkit-react'),
    path.join(frankenkitScope, 'react'),
    dirSymlinkType,
  );

  await writeFile(
    path.join(appDir, 'frankenkit.config.ts'),
    `import { defineConfig } from '@frankenkit/core';
export default defineConfig({ ssr: true, server: { host: '127.0.0.1' } });
`,
  );
  await writeFile(
    path.join(appDir, 'src/main.tsx'),
    `import { hydrateFrankenKit } from '@frankenkit/react/client';
import routes from 'virtual:frankenkit/routes';
hydrateFrankenKit({ manifest: routes.manifest, modules: routes.modules });
`,
  );

  return appDir;
}

afterEach(async () => {
  await Promise.all(activeServers.splice(0).map((s) => s.close()));
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 })),
  );
});

describe('@frankenkit/vite M6.2 stripClientRouteModule AST transform', () => {
  it('returns undefined when no loader or action exports exist', () => {
    const src = `import { useState } from 'react';
export default function Page() {
  const [n] = useState(0);
  return n;
}
`;
    expect(stripClientRouteModule(src, parse, 'index.tsx')).toBeUndefined();
  });

  it('removes loader/action, server-only helpers, and server imports while preserving default, shared helpers, closures, and side effects', () => {
    const src = `import './style.css';
import { db, query } from './db.server.js';
import { serverOnlyHelper, sharedHelper, clientHelper } from './helpers.js';
import defaultServerMod from './server-default.server.js';
import * as ServerNs from './server-ns.server.js';

const SECRET = 'server-secret-token';

function formatForServer(v) {
  return query(v, SECRET, defaultServerMod, ServerNs.flag);
}

function sharedFormatter(x) {
  return sharedHelper(x);
}

export async function loader({ params }) {
  const data = db.get(params.id);
  return formatForServer(serverOnlyHelper(sharedFormatter(data)));
}

export const action = async ({ request }) => {
  return db.save(await request.text());
};

export default function Route() {
  const runClosure = () => sharedFormatter(clientHelper());
  return runClosure();
}
`;

    const result1 = stripClientRouteModule(src, parse, 'route.js');
    const result2 = stripClientRouteModule(src, parse, 'route.js');
    expect(result1).toBeDefined();
    expect(result1?.code).toBe(result2?.code);
    expect(result1?.map.version).toBe(3);
    expect(result1?.map.mappings.length).toBeGreaterThan(0);

    const mapSource = result1?.map.sourcesContent[0] ?? '';
    expect(mapSource).toContain('export default function Route()');
    expect(mapSource).toContain('function sharedFormatter');
    expect(mapSource).not.toContain('server-secret-token');
    expect(mapSource).not.toContain('db.get');
    expect(mapSource).not.toContain('db.save');
    expect(mapSource).not.toContain('formatForServer');
    expect(mapSource).not.toContain('./db.server.js');
    expect(mapSource.split('\n')).toHaveLength(src.split('\n').length);

    const out = result1?.code ?? '';
    expect(out).toContain("import './style.css'");
    expect(out).toContain('sharedHelper');
    expect(out).toContain('clientHelper');
    expect(out).toContain('function sharedFormatter');
    expect(out).toContain('export default function Route()');

    expect(out).not.toContain('loader');
    expect(out).not.toContain('action');
    expect(out).not.toContain('./db.server.js');
    expect(out).not.toContain('./server-default.server.js');
    expect(out).not.toContain('./server-ns.server.js');
    expect(out).not.toContain('serverOnlyHelper');
    expect(out).not.toContain('formatForServer');
    expect(out).not.toContain('server-secret-token');

    // Resulting code must parse cleanly as valid ESM
    expect(() => parse(out)).not.toThrow();
  });

  it('respects lexical shadowing so shadowed parameters do not retain top-level server imports', () => {
    const src = `import { db } from './db.server.js';

export async function loader() {
  return db.load();
}

export default function Route({ db }) {
  const inner = (x) => {
    const db = x + 1;
    return db;
  };
  return inner(db);
}
`;
    const result = stripClientRouteModule(src, parse, 'shadow.js');
    expect(result).toBeDefined();
    const out = result?.code ?? '';
    expect(out).not.toContain('./db.server.js');
    expect(out).toContain('export default function Route({ db })');
    expect(() => parse(out)).not.toThrow();
  });

  it('surgically removes grouped export specifiers and re-exports while rejecting export *', () => {
    const grouped = `import { getServer } from './api.server.js';
const myLoader = () => getServer();
const clientMeta = { title: 'Hi' };
export { myLoader as loader, clientMeta };
export { action } from './actions.server.js';
export default function Page() { return clientMeta.title; }
`;
    const result = stripClientRouteModule(grouped, parse, 'grouped.js');
    expect(result).toBeDefined();
    const out = result?.code ?? '';
    expect(out).toContain('clientMeta');
    expect(out).toContain('export { clientMeta }');
    expect(out).not.toContain('myLoader');
    expect(out).not.toContain('./api.server.js');
    expect(out).not.toContain('./actions.server.js');
    expect(() => parse(out)).not.toThrow();

    const starSrc = `export * from './server.server.js';
export default function Page() { return null; }
`;
    expect(() => stripClientRouteModule(starSrc, parse, 'star.js')).toThrow(
      /Wildcard re-export "export \*" is not supported/,
    );
  });

  it('integrates with Vite 8 TSX, query-string imports, dev SSR, and production client/server builds', async () => {
    const appDir = await createSsrRouteApp('frankenkit-strip-vite-');

    await writeFile(
      path.join(appDir, 'src/secret.server.ts'),
      `import 'frankenkit/server-only';
export const SERVER_ONLY_SECRET = 'DO_NOT_LEAK_TO_CLIENT_BUNDLE';
export function readServerData(id: string): string {
  return SERVER_ONLY_SECRET + ':' + id;
}
`,
    );
    await writeFile(
      path.join(appDir, 'src/shared.ts'),
      `export function formatLabel(name: string): string {
  return 'Label:' + name;
}
`,
    );
    await writeFile(
      path.join(appDir, 'app/routes/index.tsx'),
      `import type { Route } from './+types/index';
import { readServerData } from '../../src/secret.server.js?v=1';
import { formatLabel } from '../../src/shared.js';

export async function loader({ params }: Route.LoaderArgs) {
  return { text: readServerData(formatLabel(params['id'] ?? 'home')) };
}

export async function action({ request }: Route.ActionArgs) {
  return { ok: request.method === 'POST' };
}

export default function HomePage() {
  return <h1>{formatLabel('ClientOK')}</h1>;
}
`,
    );

    // 1. Production SSR + client build succeeds without FRANKENKIT_BOUNDARY_VIOLATION
    const built = await buildProject({ root: appDir, logLevel: 'silent' });
    const clientAssetsDir = path.join(built.clientOutDir ?? '', 'assets');
    const clientFiles = await readdir(clientAssetsDir);
    const clientRouteChunk = clientFiles.find((f) => f.startsWith('routes-') && f.endsWith('.js'));
    expect(clientRouteChunk).toBeDefined();
    const clientChunkCode = await readFile(
      path.join(clientAssetsDir, clientRouteChunk ?? ''),
      'utf8',
    );
    expect(clientChunkCode).toContain('ClientOK');
    expect(clientChunkCode).not.toContain('DO_NOT_LEAK_TO_CLIENT_BUNDLE');
    expect(clientChunkCode).not.toContain('readServerData');

    // SSR build preserves loader and action
    const serverDir = path.dirname(built.serverEntry ?? '');
    const serverFiles = await readdir(path.join(serverDir, 'assets'));
    const serverRouteChunk = serverFiles.find((f) => f.startsWith('routes-') && f.endsWith('.js'));
    expect(serverRouteChunk).toBeDefined();
    const serverChunkCode = await readFile(
      path.join(serverDir, 'assets', serverRouteChunk ?? ''),
      'utf8',
    );
    expect(serverChunkCode).toContain('DO_NOT_LEAK_TO_CLIENT_BUNDLE');
    expect(serverChunkCode).toContain('loader');
    expect(serverChunkCode).toContain('action');

    // 2. Dev server transforms client route without triggering frankenkit:boundaries
    const devServer = await startDevServer({
      root: appDir,
      handleSignals: false,
      log: () => undefined,
      logError: () => undefined,
    });
    activeServers.push(devServer);

    const clientTransform =
      await devServer.viteServer.environments.client.transformRequest('/app/routes/index.tsx');
    expect(clientTransform?.code).toContain('ClientOK');
    expect(clientTransform?.code).not.toContain('secret.server');
    expect(clientTransform?.code).not.toContain('readServerData');

    // 3. If the component itself imports a *.server.ts module, boundary still rejects!
    await writeFile(
      path.join(appDir, 'app/routes/bad.tsx'),
      `import { SERVER_ONLY_SECRET } from '../../src/secret.server.js';
export default function Bad() { return <h1>{SERVER_ONLY_SECRET}</h1>; }
`,
    );
    await expect(
      devServer.viteServer.environments.client.transformRequest('/app/routes/bad.tsx'),
    ).rejects.toThrow(/Server-only module/i);
  });

  it('preserves dependencies in nested destructuring defaults and respects shadowing', () => {
    const code = `
import { defaultTitle, defaultA, fallback, shadowedFallback } from './shared.js';
import { queryDb } from './db.server.js';

export async function loader() {
  return queryDb();
}

export function ObjectDefault({ title = defaultTitle }) {
  return title;
}

export function ArrayDefault([value = defaultA]) {
  return value;
}

export function NestedDefault({ options: { title = fallback } }) {
  return title;
}

export function ShadowedDefault({ shadowedFallback, value = shadowedFallback }) {
  return value;
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/defaults.tsx');
    expect(result).toBeDefined();
    expect(result?.code).not.toContain('db.server');
    expect(result?.code).not.toContain('loader');
    expect(result?.code).toContain('defaultTitle');
    expect(result?.code).toContain('defaultA');
    expect(result?.code).toContain('fallback');
    expect(result?.code).not.toContain(
      'import { defaultTitle, defaultA, fallback, shadowedFallback }',
    );
    expect(result?.code).toContain('defaultTitle');
    if (!result) throw new Error('Expected result');
    expect(() => parse(result.code)).not.toThrow();
  });

  it('preserves side-effectful top-level variable initializers and their dependencies', () => {
    const code = `
import { registerClientPlugin, Tracker, bump } from './client-effects.js';
import { queryDb } from './db.server.js';

const registration = registerClientPlugin();
const tracker = new Tracker();
let count = 0;
const updated = (count += 1);
const ticked = bump();
const pureUnused = 42;

export async function loader() {
  return queryDb();
}

export default function Route() {
  return 'ok';
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/effects.tsx');
    expect(result).toBeDefined();
    expect(result?.code).not.toContain('db.server');
    expect(result?.code).not.toContain('pureUnused');
    expect(result?.code).toContain('registerClientPlugin()');
    expect(result?.code).toContain('new Tracker()');
    expect(result?.code).toContain('count += 1');
    expect(result?.code).toContain('bump()');
    if (!result) throw new Error('Expected result');
    expect(() => parse(result.code)).not.toThrow();
  });

  it('handles SwitchStatement lexical scope and shadowing across cases', () => {
    const code = `
import { db } from './db.server.js';
import { clientDb } from './client.js';

export async function loader() {
  return db.query();
}

export default function Route(kind) {
  switch (kind) {
    case 1: {
      const db = clientDb;
      return db.read();
    }
    case 2:
      return 'two';
  }
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/switch.tsx');
    expect(result).toBeDefined();
    expect(result?.code).not.toContain('db.server');
    expect(result?.code).toContain('clientDb');
    if (!result) throw new Error('Expected result');
    expect(() => parse(result.code)).not.toThrow();

    const leakedCode = `
import { db } from './db.server.js';

export async function loader() {
  return db.query();
}

export default function Route(kind) {
  switch (kind) {
    case 1: {
      const db = 'local';
      return db;
    }
  }
  return db.read();
}
`;
    const leakedResult = stripClientRouteModule(leakedCode, parse, '/app/routes/switch-leak.tsx');
    expect(leakedResult).toBeDefined();
    expect(leakedResult?.code).toContain('db.server');
    if (!leakedResult) throw new Error('Expected leakedResult');
    expect(() => parse(leakedResult.code)).not.toThrow();
  });

  it('handles named and anonymous ClassExpression inner-name scoping', () => {
    const code = `
import { Inner } from './db.server.js';
import { clientHelper } from './client.js';

export async function loader() {
  return new Inner();
}

const MyWidget = class Inner {
  method() {
    return [Inner, clientHelper()];
  }
};

const AnonWidget = class {
  method() {
    return clientHelper();
  }
};

export default function Route() {
  return [MyWidget, AnonWidget];
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/class-expr.tsx');
    expect(result).toBeDefined();
    expect(result?.code).not.toContain('db.server');
    expect(result?.code).toContain('class Inner');
    expect(result?.code).toContain('clientHelper');
    if (!result) throw new Error('Expected result');
    expect(() => parse(result.code)).not.toThrow();
  });

  it('rejects destructured loader or action exports with FRANKENKIT_UNSUPPORTED_ROUTE_EXPORT', () => {
    const code = `
import { handlers } from './handlers.server.js';

export const { loader, clientMeta } = handlers;

export default function Route() {
  return 'ok';
}
`;
    expect(() => stripClientRouteModule(code, parse, '/app/routes/destructured.tsx')).toThrow(
      /FRANKENKIT_UNSUPPORTED_ROUTE_EXPORT|Destructured export of "loader"/,
    );

    const actionCode = `
export const { action } = { action: async () => null };
export default function Route() {
  return 'ok';
}
`;
    expect(() =>
      stripClientRouteModule(actionCode, parse, '/app/routes/destructured-action.tsx'),
    ).toThrow(/Destructured export of "action"/);
  });

  it('is deterministic across repeated transformations', () => {
    const code = `
import { queryDb } from './db.server.js';
import { formatTitle } from './shared.js';

export async function loader() {
  return queryDb();
}

export default function Route({ title = formatTitle('hi') }) {
  return title;
}
`;
    const first = stripClientRouteModule(code, parse, '/app/routes/determinism.tsx');
    const second = stripClientRouteModule(code, parse, '/app/routes/determinism.tsx');
    expect(first?.code).toBe(second?.code);
    expect(first?.removedExports).toEqual(second?.removedExports);
  });

  it('preserves template literal and unary coercion initializers while pruning pure ones', () => {
    const code = `
import { register } from './client-effects.js';
import { queryDb } from './db.server.js';

const sym = Symbol('x');
const symCoerce = \`\${sym}\`;
const obj = {
  toString() {
    register();
    return 'x';
  },
};
const tplCoerce = \`\${obj}\`;
const plusCoerce = +obj;
const minusCoerce = -obj;
const bitCoerce = ~obj;
const pureNum = -42;
const pureTpl = \`static-\${'ok'}\`;

export async function loader() {
  return queryDb();
}

export default function Route() {
  return 'ok';
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/coercion.tsx');
    expect(result).toBeDefined();
    if (!result) throw new Error('Expected result');
    expect(result.code).not.toContain('db.server');
    expect(result.code).not.toContain('pureNum');
    expect(result.code).not.toContain('pureTpl');
    expect(result.code).toContain('symCoerce');
    expect(result.code).toContain('tplCoerce');
    expect(result.code).toContain('plusCoerce');
    expect(result.code).toContain('minusCoerce');
    expect(result.code).toContain('bitCoerce');
    expect(result.code).toContain('register()');
    expect(() => parse(result.code)).not.toThrow();
  });

  it('preserves top-level ClassDeclaration with side-effectful initialization and prunes pure unused ones', () => {
    const code = `
import { registerClientPlugin, initializeBaseClass, computeKey, someRuntimeCall } from './client.js';
import { queryDb } from './db.server.js';

class StaticBlockInit {
  static {
    registerClientPlugin();
  }
}

class ExtendedInit extends initializeBaseClass() {}

class StaticFieldInit {
  static value = registerClientPlugin();
}

class ComputedKeyInit {
  [computeKey()]() {
    return 1;
  }
}

class PureUnused {
  method() {
    return someRuntimeCall();
  }
}

class ClientWidget {
  render() {
    return 'widget';
  }
}

export async function loader() {
  return queryDb();
}

export default function Route() {
  return new ClientWidget();
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/class-decl.tsx');
    expect(result).toBeDefined();
    if (!result) throw new Error('Expected result');
    expect(result.code).not.toContain('db.server');
    expect(result.code).not.toContain('PureUnused');
    expect(result.code).not.toContain('someRuntimeCall');
    expect(result.code).toContain('StaticBlockInit');
    expect(result.code).toContain('ExtendedInit');
    expect(result.code).toContain('initializeBaseClass()');
    expect(result.code).toContain('StaticFieldInit');
    expect(result.code).toContain('ComputedKeyInit');
    expect(result.code).toContain('computeKey()');
    expect(result.code).toContain('registerClientPlugin');
    expect(result.code).toContain('ClientWidget');
    expect(() => parse(result.code)).not.toThrow();
  });

  it('creates lexical scope for StaticBlock and nested blocks inside classes', () => {
    const code = `
import { db } from './db.server.js';
import { clientLog } from './client.js';

export async function loader() {
  return db.query();
}

export default function Route() {
  const Nested = class Inner {
    static {
      const db = 'client';
      {
        const other = 'nested';
        clientLog(db, other);
      }
    }
  };
  return Nested;
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/static-block.tsx');
    expect(result).toBeDefined();
    if (!result) throw new Error('Expected result');
    expect(result.code).not.toContain('db.server');
    expect(result.code).toContain('clientLog');
    expect(() => parse(result.code)).not.toThrow();
  });

  it('collects CatchClause parameter default references and respects catch shadowing', () => {
    const code = `
import { defaultMsg, fallbackA, shadowedDefault } from './shared.js';
import { queryDb } from './db.server.js';

export async function loader() {
  return queryDb();
}

export default function Route() {
  try {
    throw {};
  } catch ({ msg = defaultMsg, nested: [a = fallbackA] }) {
    return [msg, a];
  }
}

export function ShadowedCatch() {
  try {
    throw {};
  } catch ({ shadowedDefault, val = shadowedDefault }) {
    return val;
  }
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/catch-defaults.tsx');
    expect(result).toBeDefined();
    if (!result) throw new Error('Expected result');
    expect(result.code).not.toContain('db.server');
    expect(result.code).toContain('defaultMsg');
    expect(result.code).toContain('fallbackA');
    expect(result.code).not.toContain('import { defaultMsg, fallbackA, shadowedDefault }');
    expect(() => parse(result.code)).not.toThrow();
  });

  it('handles multiple declarators mixing effectful and pure initializers', () => {
    const code = `
import { registerPlugin } from './client.js';
import { queryDb } from './db.server.js';

const unused = registerPlugin(), serverOnly = 42;

export async function loader() {
  return queryDb(serverOnly);
}

export default function Route() {
  return 'ok';
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/multi-decl.tsx');
    expect(result).toBeDefined();
    if (!result) throw new Error('Expected result');
    expect(result.code).not.toContain('db.server');
    expect(result.code).not.toContain('serverOnly');
    expect(result.code).toContain('registerPlugin()');
    expect(() => parse(result.code)).not.toThrow();
  });

  it('preserves TDZ, typeof-TDZ, and unresolved-identifier reads instead of erasing ReferenceErrors', () => {
    const code = `
import { queryDb } from './db.server.js';

const removed = later;
const removedTypeof = typeof later;
const removedGlobal = unresolvedGlobalVar;
const later = 1;

export async function loader() {
  return queryDb();
}

export default function Route() {
  return 'ok';
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/tdz.tsx');
    expect(result).toBeDefined();
    if (!result) throw new Error('Expected result');
    expect(result.code).not.toContain('db.server');
    expect(result.code).not.toContain('loader');
    expect(result.code).toContain('const removed = later;');
    expect(result.code).toContain('const removedTypeof = typeof later;');
    expect(result.code).toContain('const removedGlobal = unresolvedGlobalVar;');
    expect(result.code).toContain('const later = 1;');
    expect(() => parse(result.code)).not.toThrow();
  });

  it('evaluates parameter defaults in parameter scope without body-level shadowing', () => {
    const code = `
import { value, value2, value3 } from './shared.js';
import { queryDb, bodyShadowed } from './db.server.js';

export async function loader() {
  return queryDb(bodyShadowed);
}

export default function Component() {
  function readValue(arg = value) {
    let value;
    return [arg, value];
  }

  const readFn = function (arg = value2) {
    const value2 = 'local';
    return [arg, value2];
  };

  const readArrow = (arg = value3) => {
    let value3 = 'arrow-local';
    return [arg, value3];
  };

  const useShadowedBody = () => {
    const bodyShadowed = 'client';
    return bodyShadowed;
  };

  return [readValue(), readFn(), readArrow(), useShadowedBody()];
}
`;
    const result = stripClientRouteModule(code, parse, '/app/routes/param-scope.tsx');
    expect(result).toBeDefined();
    if (!result) throw new Error('Expected result');
    expect(result.code).not.toContain('db.server');
    expect(result.code).not.toContain('queryDb');
    expect(result.code).toContain("import { value, value2, value3 } from './shared.js'");
    expect(() => parse(result.code)).not.toThrow();
  });
});
