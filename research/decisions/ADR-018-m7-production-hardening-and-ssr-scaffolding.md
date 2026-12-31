# ADR-018: M7 Production Hardening, Environment Separation & SSR Scaffolding

- **Status**: Proposed for Milestone 7 (M7)
- **Date**: 2026-12-31
- **Baseline**: Commit `286fe3a` (`main`), M0–M6 complete.
- **Related**: `m7-production-hardening-and-environment-specification.md`, `ADR-005`, `ADR-016`.

---

## Context

The post-M6 audit identified four production-hardening and developer-experience gaps:
1. `packages/cairn-node/src/static.ts` opens `candidatePath` via `createReadStream(candidatePath)` after `realpath`/`stat(realCandidate)`, leaving a path-re-resolution TOCTOU window.
2. `packages/cairn-node/src/server.ts` resolves `close()` immediately inside the `shutdownTimeoutMs` timer without awaiting `server.close()` and does not validate `shutdownTimeoutMs`.
3. Cairn relies implicitly on Vite's `VITE_*` prefix without a documented contract or compile-time client guard against `process.env.*` secret reads.
4. `create-cairn` and `cairn create` only scaffold SPA (`ssr: false`) projects.

## Decisions

1. **Descriptor-Based Static File Serving (`@cairn/node`)**
   - After `realpath` containment verification, `tryServeStaticAsset()` opens `realCandidate` via `fs/promises.open(realCandidate, 'r')`, stats the open `FileHandle`, streams via `handle.createReadStream({ autoClose: false })`, and owns deterministic cleanup in `finally` (`stream.destroy()` + `await handle.close().catch(() => undefined)`) so cleanup errors never mask original errors and no premature/double-close race occurs.
   - This eliminates the `stat(realCandidate)` → `createReadStream(candidatePath)` race; OS-specific `openat2`/`O_NOFOLLOW` guarantees against concurrent parent-directory mutation remain out of scope for portable Node.js in M7.
   - `EACCES`/`ELOOP` return `403` without exposing filesystem paths.

2. **Validated, Awaited Graceful Shutdown (`@cairn/node`)**
   - `startNodeServer()` validates `shutdownTimeoutMs` as a finite non-negative number (`CAIRN_INVALID_CONFIG`, 400).
   - `close()` is idempotent, sets `isShuttingDown = true` (`503` + `Connection: close` for new requests), calls `server.closeIdleConnections()`, invokes `server.closeAllConnections()` on timeout (closing active streams and any sockets), and resolves `closePromise` only inside `server.close()`'s callback.
   - Tested deterministically using a controlled `ReadableStream` without arbitrary `setTimeout` sleeps.

3. **Explicit `VITE_*` vs. Server-Only Environment Contract**
   - `import.meta.env.VITE_*` is the sole client-exposed env mechanism (build-time inlined).
   - Server secrets are read via `process.env` at runtime in server-only contexts.
   - `cairn:boundaries` rejects `process.env.*` reads (excluding `process.env.NODE_ENV`) in the `client` environment with `CAIRN_BOUNDARY_VIOLATION`.

4. **`create-cairn --ssr` Template Flag**
   - Add `--ssr` to `create-cairn` and `cairn create` (`CreateProjectOptions.ssr?: boolean`, default `false`).
   - Generates a complete SSR project (`ssr: true`, `cairn start`, `@cairn/react`, `@cairn/server`, `@cairn/node`, `hydrateCairn()`, client-safe `_layout.tsx` with `<Link>`/`<Outlet>`, `_not-found.tsx`) matching `examples/ssr/`.

## Consequences

- **Positive**: Eliminates the static-serving `stat`→`open` path race, makes Node shutdown deterministic under active streams, prevents accidental client `process.env` secret leaks, and enables one-command SSR scaffolding.
- **Negative / Risks**: External libraries reading `process.env.NODE_ENV` must remain exempt from the client `process.env` boundary check, and `create-cairn --ssr` remains dependent on local tarball overrides outside the monorepo until `@cairn/*` packages are published to npm.
