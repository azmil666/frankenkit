import 'frankenkit/server-only';

/**
 * Example server-only module guarded by `frankenkit/server-only` and `.server.ts`.
 * Importing this file from a client-bundled route will fail with FRANKENKIT_BOUNDARY_VIOLATION.
 */
export function getServerRuntimeInfo(): string {
  return `Node ${process.version}`;
}
