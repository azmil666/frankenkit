import path from 'node:path';
import { FrankenKitError } from '@frankenkit/core';
import type { Plugin } from 'vite';
import type { AstNode } from './route-strip.js';

export const SERVER_ONLY_ID = 'frankenkit/server-only';
export const RESOLVED_SERVER_ONLY_ID = '\0virtual:frankenkit/server-only';
export const CLIENT_ONLY_ID = 'frankenkit/client-only';
export const RESOLVED_CLIENT_ONLY_ID = '\0virtual:frankenkit/client-only';

const SERVER_ROUTE_BASENAME_RE = /^(?:route|_middleware)\.(?:ts|js)$/;

type EnvironmentKind = 'client' | 'ssr';

/**
 * Options for `createBoundaryPlugin()`.
 */
export interface CreateBoundaryPluginOptions {
  readonly getRoutesDirAbsolute?: (() => string) | undefined;
}

function stripQueryAndHash(id: string): string {
  const index = id.search(/[?#]/);
  return index === -1 ? id : id.slice(0, index);
}

function getBasename(id: string): string {
  return path.posix.basename(stripQueryAndHash(id).replace(/\\/g, '/'));
}

/**
 * Returns `true` when `id` refers to a server-only file (`*.server.*` or `*.server`).
 */
export function isServerOnlyFile(id: string): boolean {
  return /\.server(?:\.[^.]+)*$/.test(getBasename(id));
}

/**
 * Returns `true` when `id` refers to a client-only file (`*.client.*` or `*.client`).
 */
export function isClientOnlyFile(id: string): boolean {
  return /\.client(?:\.[^.]+)*$/.test(getBasename(id));
}

function isInsideRoot(candidatePath: string, rootDir: string): boolean {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedRoot = path.resolve(rootDir);
  return (
    resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)
  );
}

/**
 * Returns `true` when `id` (optionally resolved from `importer`) refers to a server-only
 * `route.ts`/`route.js` or `_middleware.ts`/`_middleware.js` file inside `routesDirAbsolute`.
 */
export function isServerRouteFile(
  id: string,
  routesDirAbsolute?: string,
  importer?: string,
): boolean {
  const cleanId = stripQueryAndHash(id);
  const baseName = path.posix.basename(cleanId.replace(/\\/g, '/'));
  if (!SERVER_ROUTE_BASENAME_RE.test(baseName)) {
    return false;
  }
  if (!routesDirAbsolute) {
    return true;
  }
  if (path.isAbsolute(cleanId)) {
    return isInsideRoot(cleanId, routesDirAbsolute);
  }
  if (importer && cleanId.startsWith('.')) {
    const resolved = path.resolve(path.dirname(stripQueryAndHash(importer)), cleanId);
    return isInsideRoot(resolved, routesDirAbsolute);
  }
  return false;
}

function isStaticProperty(
  propNode: AstNode | undefined,
  computed: boolean,
  expectedName: string,
): boolean {
  if (!propNode) {
    return false;
  }
  if (!computed) {
    return propNode.type === 'Identifier' && propNode['name'] === expectedName;
  }
  if (propNode.type === 'Literal') {
    return propNode['value'] === expectedName;
  }
  if (propNode.type === 'TemplateLiteral') {
    const exprs: unknown = propNode['expressions'];
    const quasis: unknown = propNode['quasis'];
    if (
      Array.isArray(exprs) &&
      exprs.length === 0 &&
      Array.isArray(quasis) &&
      quasis.length === 1
    ) {
      const firstQuasi = quasis[0] as AstNode | undefined;
      const val = firstQuasi?.['value'] as { readonly cooked?: unknown } | undefined;
      return val?.cooked === expectedName;
    }
  }
  return false;
}

const GLOBAL_OBJECT_NAMES = new Set(['globalThis', 'window', 'self']);

function isProcessObject(node: AstNode | undefined): boolean {
  if (!node) {
    return false;
  }
  if (node.type === 'Identifier' && node['name'] === 'process') {
    return true;
  }
  if (node.type === 'MemberExpression') {
    const obj = node['object'] as AstNode | undefined;
    const prop = node['property'] as AstNode | undefined;
    const computed = node['computed'] === true;
    return (
      obj?.type === 'Identifier' &&
      typeof obj['name'] === 'string' &&
      GLOBAL_OBJECT_NAMES.has(obj['name']) &&
      isStaticProperty(prop, computed, 'process')
    );
  }
  return false;
}

function isProcessEnvMember(node: AstNode): boolean {
  if (node.type !== 'MemberExpression') {
    return false;
  }
  const obj = node['object'] as AstNode | undefined;
  const prop = node['property'] as AstNode | undefined;
  const computed = node['computed'] === true;
  return isProcessObject(obj) && isStaticProperty(prop, computed, 'env');
}

function isAllowedNodeEnvAccess(outer: AstNode): boolean {
  if (outer.type !== 'MemberExpression') {
    return false;
  }
  const obj = outer['object'] as AstNode | undefined;
  if (!obj || !isProcessEnvMember(obj)) {
    return false;
  }
  const prop = outer['property'] as AstNode | undefined;
  const computed = outer['computed'] === true;
  return isStaticProperty(prop, computed, 'NODE_ENV');
}

function patternBindsProperty(pattern: AstNode | undefined, propName: string): boolean {
  if (!pattern) {
    return false;
  }
  switch (pattern.type) {
    case 'Identifier':
      return pattern['name'] === propName;
    case 'ObjectPattern': {
      const props = pattern['properties'];
      if (!Array.isArray(props)) {
        return false;
      }
      for (const prop of props) {
        if (!prop || typeof prop !== 'object') {
          continue;
        }
        const p = prop as AstNode;
        if (p.type === 'RestElement') {
          if (patternBindsProperty(p['argument'] as AstNode | undefined, propName)) {
            return true;
          }
          continue;
        }
        const key = p['key'] as AstNode | undefined;
        const computed = p['computed'] === true;
        if (isStaticProperty(key, computed, propName)) {
          return true;
        }
      }
      return false;
    }
    case 'AssignmentPattern':
      return patternBindsProperty(pattern['left'] as AstNode | undefined, propName);
    default:
      return false;
  }
}

function collectBoundNamesFromPattern(pattern: AstNode | undefined, out: Set<string>): void {
  if (!pattern) {
    return;
  }
  switch (pattern.type) {
    case 'Identifier':
      if (typeof pattern['name'] === 'string') {
        out.add(pattern['name']);
      }
      break;
    case 'ObjectPattern': {
      const props = pattern['properties'];
      if (Array.isArray(props)) {
        for (const prop of props) {
          if (!prop || typeof prop !== 'object') {
            continue;
          }
          const p = prop as AstNode;
          if (p.type === 'RestElement') {
            collectBoundNamesFromPattern(p['argument'] as AstNode | undefined, out);
          } else {
            collectBoundNamesFromPattern(p['value'] as AstNode | undefined, out);
          }
        }
      }
      break;
    }
    case 'ArrayPattern': {
      const elements = pattern['elements'];
      if (Array.isArray(elements)) {
        for (const el of elements) {
          if (el && typeof el === 'object') {
            collectBoundNamesFromPattern(el as AstNode, out);
          }
        }
      }
      break;
    }
    case 'RestElement':
      collectBoundNamesFromPattern(pattern['argument'] as AstNode | undefined, out);
      break;
    case 'AssignmentPattern':
      collectBoundNamesFromPattern(pattern['left'] as AstNode | undefined, out);
      break;
  }
}

function visitAstNodes(node: unknown, visitor: (n: AstNode) => boolean): void {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      visitAstNodes(item, visitor);
    }
    return;
  }
  const ast = node as AstNode;
  if (typeof ast.type === 'string') {
    const descend = visitor(ast);
    if (!descend) {
      return;
    }
  }
  for (const [key, value] of Object.entries(ast)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') {
      continue;
    }
    if (value && typeof value === 'object') {
      visitAstNodes(value, visitor);
    }
  }
}

/**
 * Rejects `process.env` reads (except `process.env.NODE_ENV`), including computed access
 * (`process['env']`), global object reads (`globalThis.process.env`), and `env`/`process`
 * destructuring or aliasing in client modules.
 */
export function assertNoClientProcessEnv(
  code: string,
  id: string,
  parse: (src: string) => AstNode,
): void {
  if (!code.includes('process')) {
    return;
  }
  const ast = parse(code);
  const throwEnvViolation = (): never => {
    throw new FrankenKitError(
      `[frankenkit] Server-only environment variable access ("process.env") is not allowed in client module "${id}". Use import.meta.env.VITE_* for browser-exposed variables, or move server secrets into loader, action, route.ts, _middleware.ts, or *.server.ts.`,
      { code: 'FRANKENKIT_BOUNDARY_VIOLATION', statusCode: 500 },
    );
  };

  visitAstNodes(ast, (node) => {
    if (isAllowedNodeEnvAccess(node)) {
      return false;
    }
    if (isProcessEnvMember(node)) {
      throwEnvViolation();
    }
    if (node.type === 'VariableDeclarator') {
      const init = node['init'] as AstNode | undefined;
      const varId = node['id'] as AstNode | undefined;
      if (isProcessObject(init) && patternBindsProperty(varId, 'env')) {
        throwEnvViolation();
      }
      if (
        init?.type === 'Identifier' &&
        typeof init['name'] === 'string' &&
        GLOBAL_OBJECT_NAMES.has(init['name']) &&
        patternBindsProperty(varId, 'process')
      ) {
        throwEnvViolation();
      }
    }
    return true;
  });
}

/**
 * Statically validates that any `export ... csrf` in an API `route.ts`/`route.js` file
 * is a boolean literal `const` (`export const csrf = false;` or `export const csrf = true;`),
 * rejecting destructured `csrf` exports and `export *` wildcard re-exports.
 */
export function validateApiRouteCsrfExport(
  code: string,
  id: string,
  parse: (src: string) => AstNode,
): void {
  if (!code.includes('csrf') && !code.includes('*')) {
    return;
  }
  const ast = parse(code);
  const body = Array.isArray(ast['body']) ? (ast['body'] as readonly AstNode[]) : [];
  for (const stmt of body) {
    if (stmt.type === 'ExportAllDeclaration' && stmt['exported'] == null) {
      throw new FrankenKitError(
        `[frankenkit] Wildcard re-export "export *" is not allowed in API route "${id}": declare handlers and optional "export const csrf = false;" explicitly.`,
        { code: 'FRANKENKIT_INVALID_ROUTE_CONFIG', statusCode: 400 },
      );
    }
    if (stmt.type !== 'ExportNamedDeclaration') {
      continue;
    }
    const specifiers = Array.isArray(stmt['specifiers'])
      ? (stmt['specifiers'] as readonly AstNode[])
      : [];
    for (const spec of specifiers) {
      const exported = spec['exported'] as AstNode | undefined;
      if (exported?.type === 'Identifier' && exported['name'] === 'csrf') {
        throw new FrankenKitError(
          `[frankenkit] Invalid "csrf" export in API route "${id}": expected "export const csrf = false;" or "export const csrf = true;".`,
          { code: 'FRANKENKIT_INVALID_ROUTE_CONFIG', statusCode: 400 },
        );
      }
    }
    const decl = stmt['declaration'] as AstNode | undefined;
    if (decl?.type === 'VariableDeclaration') {
      const declarations = Array.isArray(decl['declarations'])
        ? (decl['declarations'] as readonly AstNode[])
        : [];
      for (const declarator of declarations) {
        const varId = declarator['id'] as AstNode | undefined;
        if (varId?.type === 'Identifier' && varId['name'] === 'csrf') {
          const init = declarator['init'] as AstNode | undefined;
          const isValidBooleanConst =
            decl['kind'] === 'const' &&
            init?.type === 'Literal' &&
            typeof init['value'] === 'boolean';
          if (!isValidBooleanConst) {
            throw new FrankenKitError(
              `[frankenkit] Invalid "csrf" export in API route "${id}": expected "export const csrf = false;" or "export const csrf = true;".`,
              { code: 'FRANKENKIT_INVALID_ROUTE_CONFIG', statusCode: 400 },
            );
          }
          continue;
        }
        const boundNames = new Set<string>();
        collectBoundNamesFromPattern(varId, boundNames);
        if (boundNames.has('csrf')) {
          throw new FrankenKitError(
            `[frankenkit] Invalid "csrf" export in API route "${id}": expected "export const csrf = false;" or "export const csrf = true;".`,
            { code: 'FRANKENKIT_INVALID_ROUTE_CONFIG', statusCode: 400 },
          );
        }
      }
    }
  }
}

function getEnvironmentKind(
  envName: string | undefined,
  ssrOption: boolean | undefined,
): EnvironmentKind {
  if (envName === 'ssr' || ssrOption === true) {
    return 'ssr';
  }
  return 'client';
}

function createBoundaryError(
  kind: 'server-in-client' | 'client-in-ssr',
  target: string,
  importer?: string,
): FrankenKitError {
  const fromSuffix = importer !== undefined ? ` (imported from "${importer}")` : '';
  if (kind === 'server-in-client') {
    return new FrankenKitError(
      `[frankenkit] Server-only module "${target}" cannot be imported in the client environment${fromSuffix}.`,
      { code: 'FRANKENKIT_BOUNDARY_VIOLATION', statusCode: 500 },
    );
  }
  return new FrankenKitError(
    `[frankenkit] Client-only module "${target}" cannot be imported in the SSR environment${fromSuffix}.`,
    { code: 'FRANKENKIT_BOUNDARY_VIOLATION', statusCode: 500 },
  );
}

/**
 * Vite plugin enforcing server/client import boundaries across `client` and `ssr` environments.
 * Blocks `frankenkit/server-only` and `*.server.*` in the client bundle, and `frankenkit/client-only` and
 * `*.client.*` in the SSR bundle.
 */
export function createBoundaryPlugin(pluginOptions?: CreateBoundaryPluginOptions): Plugin {
  return {
    name: 'frankenkit:boundaries',
    enforce: 'pre',
    resolveId(source, importer, options) {
      const envKind = getEnvironmentKind(this.environment.name, options.ssr);
      const cleanSource = stripQueryAndHash(source);
      const routesDir = pluginOptions?.getRoutesDirAbsolute?.();

      if (cleanSource === SERVER_ONLY_ID || cleanSource === RESOLVED_SERVER_ONLY_ID) {
        if (envKind === 'client') {
          throw createBoundaryError('server-in-client', source, importer);
        }
        return RESOLVED_SERVER_ONLY_ID;
      }

      if (cleanSource === CLIENT_ONLY_ID || cleanSource === RESOLVED_CLIENT_ONLY_ID) {
        if (envKind === 'ssr') {
          throw createBoundaryError('client-in-ssr', source, importer);
        }
        return RESOLVED_CLIENT_ONLY_ID;
      }

      if (
        (isServerOnlyFile(cleanSource) || isServerRouteFile(cleanSource, routesDir, importer)) &&
        envKind === 'client'
      ) {
        throw createBoundaryError('server-in-client', source, importer);
      }

      if (isClientOnlyFile(cleanSource) && envKind === 'ssr') {
        throw createBoundaryError('client-in-ssr', source, importer);
      }

      return undefined;
    },
    load(id) {
      const envKind = getEnvironmentKind(this.environment.name, undefined);
      const routesDir = pluginOptions?.getRoutesDirAbsolute?.();

      if (id === RESOLVED_SERVER_ONLY_ID) {
        if (envKind === 'client') {
          throw createBoundaryError('server-in-client', SERVER_ONLY_ID);
        }
        return 'export {};\n';
      }

      if (id === RESOLVED_CLIENT_ONLY_ID) {
        if (envKind === 'ssr') {
          throw createBoundaryError('client-in-ssr', CLIENT_ONLY_ID);
        }
        return 'export {};\n';
      }

      const cleanId = stripQueryAndHash(id);
      if (
        (isServerOnlyFile(cleanId) || isServerRouteFile(cleanId, routesDir)) &&
        envKind === 'client'
      ) {
        throw createBoundaryError('server-in-client', cleanId);
      }
      if (isClientOnlyFile(cleanId) && envKind === 'ssr') {
        throw createBoundaryError('client-in-ssr', cleanId);
      }

      return undefined;
    },
  };
}
