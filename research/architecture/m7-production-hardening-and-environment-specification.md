# Cairn M7 — Production Hardening, Environment Separation & SSR Scaffolding Specification

- **Status**: Proposed for Milestone 7 (M7)
- **Date**: 2026-12-31
- **Baseline**: Commit `286fe3a` (`main`), M0–M6 complete and verified.
- **Related ADRs**: `ADR-018-m7-production-hardening-and-ssr-scaffolding.md`, `ADR-005`, `ADR-016`.

---

## 1. Goals and Non-Goals

### Goals
1. Eliminate the `stat(realCandidate)` → `createReadStream(candidatePath)` path-re-resolution race in `@cairn/node` static file serving using descriptor-based `open()`.
2. Harden `startNodeServer().close()` shutdown semantics, validate `shutdownTimeoutMs`, and define a deterministic active-stream shutdown test strategy without arbitrary sleeps.
3. Establish an explicit build-time/runtime contract separating `VITE_*` client-exposed variables from server-only environment variables, with compile-time client leak prevention.
4. Design `create-cairn --ssr` (and `cairn create --ssr`) to scaffold complete, typechecked SSR applications matching `examples/ssr`.

### Non-Goals
- Platform-specific kernel secure-open APIs (`O_NOFOLLOW` / Linux `openat2` / `RESOLVE_BENEATH`), which are not portably exposed in Node's `node:fs/promises` API.
- Supporting WebSockets or HTTP `Upgrade` connections in `@cairn/node` (out of M7 scope).
- Adding non-Node runtime adapters (Cloudflare Workers, Bun, Deno) or publishing `@cairn/*` packages to npm.

---

## 2. Static File Serving Hardening (`@cairn/node`)

### 2.1 Current Gap & Exact Security Guarantees
In `packages/cairn-node/src/static.ts` (`L111–L165`), `tryServeStaticAsset()` resolves `realCandidate = await realpath(candidatePath)` and `await stat(realCandidate)`, then calls `createReadStream(candidatePath)` using the pre-realpath `candidatePath`.

#### What Descriptor-Based `open()` + `handle.stat()` Guarantees (and Does Not Guarantee)
- **Eliminates `stat(realCandidate)` → `createReadStream(candidatePath)` race**: Opening `const handle = await open(realCandidate, 'r')` and calling `await handle.stat()` + `handle.createReadStream()` ensures `stat()` and streaming operate on the **exact same open inode/file descriptor** (`realCandidate`), never re-resolving `candidatePath`.
- **Remaining OS-level limitation**: In portable Node.js (`node:fs/promises`), a narrow race still exists between `realpath(candidatePath)` and `open(realCandidate, 'r')` if a local attacker with write access to `dist/client/` mutates a parent directory or replaces `realCandidate` with a symlink between those two syscalls. Closing that kernel-level window requires OS-specific `openat2` / `RESOLVE_BENEATH` syscalls, which are out of scope for M7.

### 2.2 Hardened Static Serving Flow
1. **Method & path preflight** (`L63–L109` preserved):
   - Only `GET` and `HEAD` are eligible; others return `false`.
   - Strip query string and base path; `decodeURIComponent` errors or `\0` / `\` characters return `400 Bad Request`.
   - Exclude `''`, `'index.html'`, `'.vite'`, and `.vite/*` (fall through to SSR).
   - Lexical containment check: `!isInsideRoot(candidatePath, clientDirAbsolute)` → `403 Forbidden`.
2. **Realpath & descriptor open**:
   - Resolve `realRoot = await realpath(clientDirAbsolute)` and `realCandidate = await realpath(candidatePath)`.
   - Verify `isInsideRoot(realCandidate, realRoot)` → `403 Forbidden` on symlink escape.
   - Open `const handle = await open(realCandidate, 'r')` and call `const fileStat = await handle.stat()`.
   - If `!fileStat.isFile()`, close `handle` and return `false`.
3. **Handle ownership, streaming & cleanup (`autoClose: false`)**:
   - `tryServeStaticAsset()` retains sole, deterministic ownership of `handle` by creating `const stream = handle.createReadStream({ autoClose: false })`.
   - Set `content-type` (from `realCandidate`), `content-length` (`fileStat.size`), and `cache-control` (`immutable` for `assets/*`, `max-age=3600` otherwise).
   - **HEAD requests**: Return `true` after `res.end()`; `finally` closes `handle`.
   - **GET requests**: Run `await pipeline(stream, res)`.
   - **Normal completion, errors, aborts & disconnects**: Because `autoClose` is `false`, `createReadStream` never races with manual cleanup or closes `handle` prematurely. In `finally`, if `stream && !stream.destroyed`, call `stream.destroy()`, then `await handle.close().catch(() => undefined)` so cleanup errors never mask an original stream/pipeline error and descriptors never leak.
4. **Error sanitization**:
   - On `ENOENT` / `ENOTDIR`: return `404 Not Found` for `assets/*`, or `false` (fall through to SSR) otherwise.
   - On `EACCES` / `ELOOP`: return `403 Forbidden` without leaking `realCandidate` or `error.message`.
   - Never include filesystem paths or OS error messages in HTTP responses.

---

## 3. Graceful Shutdown Hardening (`@cairn/node`)

### 3.1 Current Gap
In `packages/cairn-node/src/server.ts` (`L90, L214–L240`), `shutdownTimeoutMs` is unvalidated and `close()` resolves immediately inside the `setTimeout` callback after `server.closeAllConnections()` without waiting for `server.close()`'s callback.

### 3.2 Hardened Shutdown Contract
1. **Configuration validation**: `shutdownTimeoutMs` (default `5000`) MUST be a finite non-negative number (`typeof value === 'number' && Number.isFinite(value) && value >= 0`); otherwise `startNodeServer()` throws `CairnError` (`CAIRN_INVALID_CONFIG`, 400).
2. **Idempotency**: Repeated calls to `close()` return the same `closePromise`; signal handlers (`SIGINT`, `SIGTERM` when `handleSignals: true`) are detached on the first `close()` call.
3. **Requests arriving after shutdown begins**: `isShuttingDown = true` causes `requestListener` to immediately return `503 Service Unavailable` with `Connection: close`.
4. **Keep-alive connections**: `server.closeIdleConnections()` is called immediately after `server.close(...)` to close idle keep-alive sockets without interrupting active requests.
5. **Active requests, response streams & upgraded connections**:
   - `server.close(callback)` stops accepting new TCP connections and waits for in-flight HTTP requests and active response streams to complete.
   - Cairn M7 does not support WebSockets or HTTP `Upgrade` handlers; any unexpected upgraded sockets are closed when `server.closeAllConnections()` runs on timeout.
6. **Timeout expiration, forced closure & promise completion**:
   - If `timer` (`shutdownTimeoutMs`) expires while active requests/streams remain open, `server.closeAllConnections()` destroys all remaining sockets, triggering `server.close()`'s callback.
   - `closePromise` resolves **only** inside `server.close()`'s callback (clearing `timer`), guaranteeing the underlying `http.Server` has fully closed before `close()` resolves.

### 3.3 Deterministic Active-Stream Testing Strategy
Avoid arbitrary `setTimeout` sleeps:
1. Start `startNodeServer()` with a handler returning a `ReadableStream` backed by an externally controlled controller (`let controller!`) and `shutdownTimeoutMs: 150`.
2. Send a `GET` request and `await reader.read()` for the first chunk (`'chunk-1\n'`). Receipt of the first chunk deterministically proves the stream is active on the server.
3. Call `const closePromise = server.close()`.
4. **Graceful completion case**: Enqueue `'chunk-2\n'` and `controller.close()`; assert `await closePromise` resolves and the client receives the complete body.
5. **Forced timeout case**: Leave the stream open; assert a concurrent request receives `503` (or `ECONNREFUSED`), wait for `closePromise` to resolve via `closeAllConnections()`, and assert the client stream errors/terminates without hanging.

---

## 4. Environment Variable Separation

### 4.1 Contract
- **Browser-exposed (`VITE_*`)**: Variables prefixed with `VITE_` are exposed to both client and server code via `import.meta.env.VITE_*` (Vite 8 default `envPrefix: 'VITE_'`), inlined at build time.
- **Server-only**: All unprefixed variables (e.g., `DATABASE_URL`, `SESSION_SECRET`, `STRIPE_SECRET_KEY`) are read at runtime via `process.env` exclusively inside server-only execution contexts (`loader`, `action`, `route.ts`, `_middleware.ts`, `*.server.*`, `cairn/server-only`).
- **Development vs. Production**:
  - In `cairn dev`, Vite loads `.env*` into `import.meta.env` (for `VITE_*`) and Node `process.env` (for server code).
  - In `cairn build` + `cairn start`, `VITE_*` values are statically baked into `dist/client/` assets, while server `process.env.*` reads remain dynamic runtime lookups so secrets are never written into `dist/` and can rotate per environment.

### 4.2 Compile-Time & Runtime Prevention
1. **Route stripping (`cairn:route-strip`)**: Removes `loader` and `action` (and their `process.env` reads) from client route chunks; `route.ts` and `_middleware.ts` are excluded from client graphs.
2. **Module boundaries (`cairn:boundaries`)**:
   - Blocks `*.server.*` and `cairn/server-only` imports in `client`.
   - **M7 Addition**: In `this.environment.name === 'client'`, inspect transformed project source modules for `process.env.<NAME>` or `process.env[...]` references (excluding `process.env.NODE_ENV`, which React/Vite use for dev/prod branching). Fail the build with `CAIRN_BOUNDARY_VIOLATION` so accidental server-secret reads in client components are caught at build/dev time.
3. **Hydration safety**: `assertJsonSerializable()` validates `loaderData` / `actionData`, and documentation warns never to return raw `process.env` objects from loaders.

#### Positive & Negative Examples
```ts
// POSITIVE: Server-only loader reads process.env at runtime (stripped from client bundle)
export async function loader() {
  const apiKey = process.env['INTERNAL_API_KEY'];
  return { status: apiKey ? 'configured' : 'missing' };
}

// POSITIVE: Client component reads VITE_-prefixed public variable
export default function Banner() {
  return <p>{import.meta.env.VITE_APP_NAME}</p>;
}

// NEGATIVE: Client component reads process.env.SECRET -> blocked by cairn:boundaries
export default function BadComponent() {
  return <p>{process.env['DATABASE_URL']}</p>; // CAIRN_BOUNDARY_VIOLATION
}
```

---

## 5. `create-cairn --ssr` Scaffolding Design

### 5.1 CLI & Programmatic API
- `create-cairn [directory] [--ssr] [-f, --force] [-h, --help] [-v, --version]`
- `cairn create [directory] [--ssr] [-f, --force] [-h, --help]`
- `CreateProjectOptions` in `packages/create-cairn/src/index.ts`:
  ```ts
  export interface CreateProjectOptions {
    readonly targetDir: string;
    readonly projectName?: string | undefined;
    readonly force?: boolean | undefined;
    readonly ssr?: boolean | undefined;
  }
  ```
- When `ssr` is omitted or `false`, the existing 12-file SPA template is generated unchanged.

### 5.2 Generated SSR Project (`ssr: true`)
1. `package.json`:
   - `scripts`: `dev: 'cairn dev'`, `typegen: 'cairn typegen'`, `typecheck: 'tsc --noEmit'`, `build: 'cairn typegen && tsc --noEmit && cairn build'`, `start: 'cairn start'`.
   - `dependencies`: `@cairn/core`, `@cairn/react`, `@cairn/router`, `@cairn/server`, `react`, `react-dom`.
   - `devDependencies`: `@cairn/cli`, `@cairn/node`, `@cairn/vite`, `@types/react`, `@types/react-dom`, `typescript`, `vite`.
2. `cairn.config.ts`: `defineConfig({ routesDir: 'app/routes', outDir: 'dist', ssr: true })`.
3. `vite.config.ts` & `tsconfig.json`: Same structure as `examples/ssr/`.
4. `src/main.tsx`: Calls `hydrateCairn({ manifest: routes.manifest, modules: routes.modules })` from `'@cairn/react/client'` (no `src/App.tsx`).
5. `app/routes/_layout.tsx`: Mirrors `examples/ssr/app/routes/_layout.tsx` using client-compatible imports (`Link`, `Outlet` from `'@cairn/router'`) to render the inner application shell (`<nav>`, `<main><Outlet /></main>`). Does **not** import `@cairn/react/server`; `CairnServerApp` owns document-level `<Html>`, `<Head>`, `<Meta>`, `<Links>`, and `<Scripts>` rendering automatically.
6. `app/routes/index.tsx`, `app/routes/about.tsx`, `app/routes/_not-found.tsx`: Minimal working SSR + 404 routes.

### 5.3 Standalone Verification Outside Workspace
Until `@cairn/*` packages are published to npm, pack all required workspace packages (`@cairn/core`, `@cairn/router`, `@cairn/react`, `@cairn/server`, `@cairn/node`, `@cairn/vite`, `@cairn/cli`, `create-cairn`) with `pnpm pack` and inject `pnpm.overrides` in the scaffolded project's `package.json`, then verify `pnpm install --ignore-workspace && pnpm build && pnpm typecheck` and `cairn start` in an isolated temp directory.

---

## 6. Acceptance Criteria
1. `static.ts` opens `realCandidate` via `open(realCandidate, 'r')` + `handle.stat()` + `handle.createReadStream()`, closing handles in `finally` on all paths.
2. `startNodeServer()` validates `shutdownTimeoutMs` and resolves `close()` only inside `server.close()`'s callback, verified by deterministic active-stream tests.
3. Client-bundle `process.env.*` reads (excluding `NODE_ENV`) fail with `CAIRN_BOUNDARY_VIOLATION`.
4. `create-cairn --ssr` and `cairn create --ssr` scaffold a buildable, typecheckable, runnable SSR project.
