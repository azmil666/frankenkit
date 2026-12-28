# Cairn M5 — SSR & Hydration Architecture Specification

- **Status**: Proposed for M5 Implementation
- **Milestone**: M5 — SSR & Hydration
- **Prerequisite Milestones**: M1 (Foundation), M2 (Dev Engine), M3 (Routing & Typegen), M4 (Client Production Build)
- **Deferred Beyond M5 MVP**: `loader`/`action`, `defineServerFn`, per-route SSG (`prerender`), non-Node adapters, RSC

---

## 1. Verified Technology & Vite Compatibility Boundary

Verified directly against installed workspace packages:

### React `19.3.1` (`node_modules/react-dom`)

- **`react-dom/server`** (`server.node.js`): exports stable `renderToReadableStream`, `renderToPipeableStream`, `renderToString`, `renderToStaticMarkup`, `resume`, and `resumeToPipeableStream`.
- **`react-dom/client`**: exports stable `hydrateRoot` and `createRoot`.
- **`react-server-dom-*`**: internal/experimental; excluded from M5.

### Node.js `>= 22.12.0` (CI Node 22 & 24)

- Native Web `fetch`, `Request`, `Response`, `Headers`, `ReadableStream`, `AbortController`, `node:stream` (`Readable.fromWeb` / `Readable.toWeb`), and `node:async_hooks` (`AsyncLocalStorage`) are stable.

### Vite `8.4.6` Compatibility Boundary (`node_modules/vite/dist/node/index.d.ts`)

| Vite API | Classification in `8.4.6` | Role in M5 |
| :--- | :--- | :--- |
| `build()`, `preview()`, `createServer()` | **Stable** | Client-only builds, preview, dev server base |
| `Environment API` (`DevEnvironment`, `RunnableDevEnvironment`, `createRunnableDevEnvironment`, `server.environments`) | **Release Candidate** (Vite 8 Environment API) | Dev SSR module loading (`server.environments.ssr.runner.import`) |
| `createBuilder()`, `ViteBuilder`, `BuildEnvironment.manifest`, `createServerModuleRunner` | **`@experimental`** (in `index.d.ts`) | Multi-environment `client` -> `ssr` production build |

- **Isolation Contract**: All Vite Environment APIs (`createBuilder`, `RunnableDevEnvironment`, `EnvironmentModuleGraph`, Vite `Manifest`) remain strictly internal to `@cairn/vite`. `@cairn/server`, `@cairn/react`, and `@cairn/node` depend only on Cairn-owned interfaces (`CairnServerBuild`, `ClientAssetManifest`).
- **Fallback Viability**: If `createBuilder()` breaks in a future Vite 8.x patch, `@cairn/vite` can fall back internally to two sequential `vite.build()` calls (1st `client` with `manifest: true`, 2nd `ssr` reading `dist/client/.vite/manifest.json`) without changing `buildProject()` or downstream packages.
- **Version-Pinned Integration Tests**: `@cairn/vite` includes integration tests pinned to Vite `8.4.6` exercising `createBuilder()` and `RunnableDevEnvironment` so upstream signature changes fail immediately in CI.

---

## 2. M5 MVP Scope

### Required for the First M5 Release

- Opt-in SSR mode (`ssr: true` in `cairn.config.ts`, defaulting to `false` for M1–M4 compatibility).
- Server-side matching of existing `app/routes/**` via `@cairn/router` (`matchRoutes` + `createRouter({ initialUrl, base })`).
- `@cairn/react` (`@cairn/react/server` + `@cairn/react/client`) progressive streaming with `renderToReadableStream` and client hydration with `hydrateRoot`.
- `@cairn/server` Fetch-native `createCairnHandler(build)` with `AsyncLocalStorage<RequestContext>`.
- `@cairn/node` (`node:http` <-> Fetch bridge, `Readable.fromWeb` streaming, static asset serving) and `cairn start` CLI command.
- `@cairn/vite` multi-environment SSR dev (`RunnableDevEnvironment` + CSS FOUC prevention) and multi-environment prod build (`client` -> `ssr`) behind `buildProject()`.
- Build-time and dev-time boundary enforcement (`cairn/server-only`, `cairn/client-only`, `*.server.*`, `*.client.*`).
- Error (`_error.tsx`), not-found (`_not-found.tsx` -> HTTP `404`), and redirect (`301`/`302`/`303`/`307`/`308`) responses.

### Deferred After the SSR Foundation

- Route `loader` and `action` exports + AST export stripping/DCE.
- `defineServerFn` 3-way RPC compiler transform.
- Per-route SSG (`export const prerender = true` via `react-dom/static` `prerender()`).
- Middleware ecosystem, advanced data caching, non-Node adapters (Cloudflare, Vercel, Bun, Deno), and RSC.

---

## 3. React Streaming Decision & Rendering Contract

### `renderToPipeableStream()` vs `renderToReadableStream()`

React officially recommends `renderToPipeableStream()` for Node.js because Node Streams are faster in Node and integrate naturally with Node's streaming and compression ecosystem.

| Criterion | `renderToPipeableStream()` (Chosen for Node) | `renderToReadableStream()` |
| :--- | :--- | :--- |
| **React Recommendation** | Recommended for Node.js (`server.node.js`) | Recommended for Web/Edge runtimes |
| **Stream Primitive** | Node `Writable` (`PassThrough` -> `Readable.toWeb()`) | Native Web `ReadableStream` |
| **Lifecycle Hooks** | `onShellReady`, `onShellError`, `onAllReady`, `onError`, `abort()` | Promise resolution/rejection + `.allReady` + `AbortSignal` |
| **Fetch `Response` Contract** | Bridged via `PassThrough` + `Readable.toWeb()` in `@cairn/react/server` | Direct `new Response(stream)` |
| **Node Performance / Ecosystem** | Native Node stream backpressure & `zlib` compatibility | Requires `Readable.fromWeb()` in Node adapter |

- **Decision**: Choose **`renderToPipeableStream()`** internally in `@cairn/react/server` for Node M5, piping into a Node `PassThrough` stream wrapped with `Readable.toWeb()` so `@cairn/server`'s `createCairnHandler(build)` preserves its Fetch `Response` API. (Future non-Node edge adapters can target `renderToReadableStream()` under `@cairn/react/server`'s conditional exports.)
- **Lifecycle Semantics**:
  - **`onShellReady` (Normal Progressive Streaming)**: Resolves the render promise as soon as the outer shell is ready; `PassThrough` is piped (`pipe(passThrough)`) and returned as `new Response(Readable.toWeb(passThrough), { status, headers })` so `Suspense` boundaries stream progressively.
  - **`onAllReady` (Crawler / Completed-Render Mode)**: When `awaitAllReady: true` (e.g. crawler/bot user-agents), waits for `onAllReady` before piping `passThrough` and resolving `Response` with complete HTML.
  - **`onShellError` (Shell Error)**: Fires *before* any bytes or headers are sent; rejects the render promise so `@cairn/server` catches it, renders `_error.tsx` (or `500` HTML fallback), and returns HTTP `500`.
  - **`onError` (Post-Shell Error)**: Logs errors occurring inside deferred `Suspense` boundaries after `200` headers/shell have flushed; HTTP status cannot change, and React emits client error-boundary fallback markers.
  - **`abort()` (Disconnect / Cancellation)**: `request.signal` abort listener calls `pipeable.abort()` and destroys/closes the `PassThrough` stream cleanly, detaching all listeners.

### Document Shell, Assets & Hydration

- **Document Shell**: `@cairn/react` provides `<Html>`, `<Head>`, `<Links />`, `<Meta />`, `<Scripts />`, and `<CairnServerApp />` (or optional `app/root.tsx` with a default HTML5 shell fallback).
- **Stylesheet & Preload Injection**:
  - **Production**: `ssr` embeds `ClientAssetManifest` (mapped from `client` `BuildEnvironment.manifest`) so `<Links />` emits `<link rel="stylesheet">` for entry + matched route chunks and `<link rel="modulepreload">` for entry + matched route/layout chunks.
  - **Development**: `@cairn/vite` walks `EnvironmentModuleGraph` (`client`/`ssr`) for CSS dependencies of matched route files and injects `<link rel="stylesheet">` tags to prevent FOUC.
- **Lazy-Chunk Preload Before `hydrateRoot()`**: `hydrateCairn()` in `@cairn/react/client` parses `#__CAIRN_DATA__`, creates the router with `{ manifest, modules, initialUrl, base }`, **awaits resolution of the initial matched route/layout chunks**, and then calls `hydrateRoot()`.
- **XSS Safety**: `#__CAIRN_DATA__` (`<script id="__CAIRN_DATA__" type="application/json">`) escapes `<`, `>`, `&`, `\u2028`, and `\u2029` to `\u003c`, `\u003e`, `\u0026`, `\u2028`, `\u2029`.

---

## 4. Concrete Server/Client Boundary Enforcement

Because `loader`/`action`/`defineServerFn` are deferred past M5 MVP, Cairn enforces boundaries without AST transforms using Vite/Rolldown `resolveId` hooks in `@cairn/vite`:

1. **Direct & Transitive Marker Imports (`cairn/server-only`, `cairn/client-only`)**:
   - Whenever Vite/Rolldown resolves any module in the `client` environment—including **transitive** imports (`route.tsx -> utils.ts -> db.ts -> cairn/server-only`)—`resolveId` sees `this.environment.name === 'client'` and throws a `CairnError` naming both `importer` and `cairn/server-only`.
   - Conversely, importing `cairn/client-only` in `this.environment.name === 'ssr'` throws a `CairnError` naming `importer` and `cairn/client-only`.
2. **File Naming Conventions (`*.server.*`, `*.client.*`)**:
   - In `client`: resolving any `*.server.{ts,tsx,js,jsx}` module fails in `resolveId` with `CAIRN_BOUNDARY_VIOLATION`.
   - In `ssr`: resolving any `*.client.{ts,tsx,js,jsx}` module fails in `resolveId` with `CAIRN_BOUNDARY_VIOLATION`.
3. **Dev vs Production Behavior**:
   - **Dev (`cairn dev`)**: Triggers on-demand when the offending route is transformed in `client` or `ssr`, surfacing in Vite's error overlay and `stderr`.
   - **Production (`cairn build`)**: Fails the `client` or `ssr` Rolldown build before output is emitted (exit `1`).
4. **Known Limitation (Explicitly Documented)**:
   - Unmarked shared files that import Node built-ins (`node:fs`) without `cairn/server-only` or `.server.ts` will fail at Rolldown's browser built-in resolution rather than Cairn's boundary message; arbitrary server-only export stripping inside a single route file requires AST transforms (deferred with `loader`/`action`).

---

## 5. Vite Build & Dev Orchestration (`@cairn/vite`)

- **`ssr: false` (Default, M1–M4)**: `buildProject()` calls stable `vite.build()`, and `startDevServer()` runs M2/M3 SPA dev mode unchanged.
- **`ssr: true` (M5 Opt-In)**:
  - **Production**: `buildProject()` calls internal `buildSsrProject()` wrapping `createBuilder()`:
    1. Builds `client` environment to `<outDir>/client/` with `build.manifest: true`.
    2. Maps `builder.environments.client.manifest` into Cairn's `ClientAssetManifest`.
    3. Builds `ssr` environment (`virtual:cairn/server-entry`) to `<outDir>/server/index.js` (`build.ssr: true`), embedding `virtual:cairn/client-manifest`.
  - **Development**: `configureServer` mounts an SSR middleware (after Vite's static/asset middlewares) invoking `ssrEnv.runner.import('virtual:cairn/server-entry')` via `RunnableDevEnvironment`, invalidating `virtual:cairn/routes` in both `client` and `ssr` on route changes.
