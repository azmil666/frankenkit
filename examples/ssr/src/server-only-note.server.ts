import 'cairn/server-only';

/**
 * Example server-only module guarded by `cairn/server-only` and `.server.ts`.
 * Importing this file from a client-bundled route will fail with CAIRN_BOUNDARY_VIOLATION.
 */
export function getServerRuntimeInfo(): string {
  return `Node ${process.version}`;
}
