import path from 'node:path';
import { CairnError } from '@cairn/core';
import type { Plugin } from 'vite';

export const SERVER_ONLY_ID = 'cairn/server-only';
export const RESOLVED_SERVER_ONLY_ID = '\0virtual:cairn/server-only';
export const CLIENT_ONLY_ID = 'cairn/client-only';
export const RESOLVED_CLIENT_ONLY_ID = '\0virtual:cairn/client-only';

type EnvironmentKind = 'client' | 'ssr';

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
): CairnError {
  const fromSuffix = importer !== undefined ? ` (imported from "${importer}")` : '';
  if (kind === 'server-in-client') {
    return new CairnError(
      `[cairn] Server-only module "${target}" cannot be imported in the client environment${fromSuffix}.`,
      { code: 'CAIRN_BOUNDARY_VIOLATION', statusCode: 500 },
    );
  }
  return new CairnError(
    `[cairn] Client-only module "${target}" cannot be imported in the SSR environment${fromSuffix}.`,
    { code: 'CAIRN_BOUNDARY_VIOLATION', statusCode: 500 },
  );
}

/**
 * Vite plugin enforcing server/client import boundaries across `client` and `ssr` environments.
 * Blocks `cairn/server-only` and `*.server.*` in the client bundle, and `cairn/client-only` and
 * `*.client.*` in the SSR bundle.
 */
export function createBoundaryPlugin(): Plugin {
  return {
    name: 'cairn:boundaries',
    enforce: 'pre',
    resolveId(source, importer, options) {
      const envKind = getEnvironmentKind(this.environment.name, options.ssr);
      const cleanSource = stripQueryAndHash(source);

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

      if (isServerOnlyFile(cleanSource) && envKind === 'client') {
        throw createBoundaryError('server-in-client', source, importer);
      }

      if (isClientOnlyFile(cleanSource) && envKind === 'ssr') {
        throw createBoundaryError('client-in-ssr', source, importer);
      }

      return undefined;
    },
    load(id) {
      const envKind = getEnvironmentKind(this.environment.name, undefined);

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
      if (isServerOnlyFile(cleanId) && envKind === 'client') {
        throw createBoundaryError('server-in-client', cleanId);
      }
      if (isClientOnlyFile(cleanId) && envKind === 'ssr') {
        throw createBoundaryError('client-in-ssr', cleanId);
      }

      return undefined;
    },
  };
}
