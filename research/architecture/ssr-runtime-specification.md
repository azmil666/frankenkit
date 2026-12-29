# Cairn M5 — SSR Runtime, Build Artifacts & Phase Acceptance Criteria

- **Status**: Proposed for M5 Implementation
- **Companion Spec**: `research/architecture/ssr-hydration-specification.md`

---

## 1. Package Responsibilities & Dependency Graph

All packages follow Cairn's acyclic ESM-only rules (`"type": "module"`, `isolatedDeclarations: true`, `verbatimModuleSyntax: true`):

```text
@cairn/core (zero runtime deps)
  ▲
@cairn/router (browser-safe; Node-only /scanner, /typegen)
  ▲
  ├── @cairn/react (React 19 SSR + hydration; /server, /client)
  │     ▲
  ├── @cairn/server (Web Fetch Request/Response handler + AsyncLocalStorage)
  │     ▲
  └── @cairn/node (node:http <-> Web Fetch bridge + static serving)
        ▲
@cairn/vite (dev SSR + createBuilder() wrapper; isolates Vite internals)
  ▲
@cairn/cli (cairn dev, cairn build, cairn typegen, cairn start)
```

### Package Contracts

1. **`@cairn/server`** (Public, Node 22+ / Web Standards):
   - Exports: `createCairnHandler(build)`, `getRequestContext()`, `redirect(url, status?)`, `type RequestContext`, `type CairnServerBuild`, `type ClientAssetManifest`.
   - Dependencies: `@cairn/core`, `@cairn/router`, `@cairn/react`. Uses `node:async_hooks` (`AsyncLocalStorage`). Zero Vite or `node:http` dependencies.
2. **`@cairn/react`** (Public, `/server` and `/client` subpaths):
   - Exports: `@cairn/react/server` (`renderCairnToStream`, `CairnServerApp`, `Html`, `Head`, `Links`, `Meta`, `Scripts`) and `@cairn/react/client` (`hydrateCairn`, `CairnClientApp`).
   - Dependencies: `@cairn/core`, `@cairn/router`; peerDeps: `react`, `react-dom`. Zero Node-only imports in `/client`.
3. **`@cairn/node`** (Public, Node-only):
   - Exports: `createNodeHandler(options)`, `startNodeServer(options)`, `type StartNodeServerOptions`.
   - Dependencies: `@cairn/core`, `@cairn/server`. Uses `node:http`, `node:fs`, `node:path`, `node:stream` (`Readable.fromWeb`, `Readable.toWeb`).

---

## 2. Complete Request Lifecycle (`@cairn/node` -> `@cairn/server` -> `@cairn/react`)

1. **Incoming Node Request & Premature Disconnect Contract (`@cairn/node`)**:
   - `http.Server` receives `(req, res)`. Static requests matching `<outDir>/client/assets/*` (under `base`) or `<outDir>/client/*` (`public/` files) are served directly (`Cache-Control: public, max-age=31536000, immutable` for `/assets/`).
   - Non-static requests convert `req` into a Web `Request` (reconstructing `URL` from `host`/`x-forwarded-*`, `Headers`, and `Readable.toWeb(req)` body for non-`GET`/`HEAD`).
   - **Disconnect lifecycle**: `ServerResponse`'s `'close'` event fires on **both** normal completion and premature client disconnect. Therefore, `@cairn/node` wires an `AbortController` (`request.signal`) that calls `abortController.abort()` in `res.on('close', onClose)` **only when `!res.writableFinished`** (premature termination), never on normal completion. Both normal `'finish'` and premature `'close'` detach `onClose`/`onFinish` listeners and clean up stream resources.
2. **Base & Context Initialization (`@cairn/server`)**:
   - `createCairnHandler(build)` verifies `url.pathname` matches `build.base` (returning `404` if outside a non-root `base`), strips `base`, and enters `requestStorage.run(context, ...)` (`AsyncLocalStorage<RequestContext>`).
   - `AsyncLocalStorage` preserves request isolation across `await` and React `renderToReadableStream` / `Suspense` callbacks.
3. **Route Matching & Module Preloading**:
   - `parseLocationString` + `matchRoutes(build.manifest, strippedPathname)` resolves the matched route or `_not-found.tsx` (`status = 404`).
   - Matched server route and layout modules are preloaded before rendering.
4. **Redirect & Header Finalization**:
   - If a route/handler throws or returns a `Response` redirect (`301`–`308`), `createCairnHandler` returns it immediately.
   - `renderCairnToStream()` invokes `renderToPipeableStream(<CairnServerApp ... />, ...)` piped into a `PassThrough` -> `Readable.toWeb()` stream:
     - **Shell error (`onShellError`)**: no bytes sent yet; `@cairn/server` catches, renders `_error.tsx` (or `500` fallback), and returns HTTP `500`.
     - **Normal shell ready (`onShellReady` / `onAllReady`)**: HTTP `status` (`200` or `404`) and `Content-Type: text/html; charset=utf-8` headers become **final** and the `Response` begins streaming immediately (or after `onAllReady` in crawler mode). Redirects/status changes cannot occur after this point.
     - **Post-shell error (`onError`)**: logged; React emits client error boundary fallback.
     - **Abort (`request.signal`)**: calls `pipeable.abort()` and tears down the `PassThrough` stream.
5. **Outgoing Node Response (`@cairn/node`)**:
   - Writes `response.status` and `response.headers` to `res`, then pipes `response.body` via `Readable.fromWeb(response.body).pipe(res)` with backpressure and disconnect cleanup.

---

## 3. SSR Build Artifact Contract (`ssr: true`)

```text
<outDir>/ (dist/ by default)
├── client/
│   ├── assets/                 # Hashed JS/CSS/media (public URL: <base>assets/...)
│   ├── .vite/manifest.json     # Vite client manifest
│   └── ...                     # Copied public/ static files
└── server/
    └── index.js                # ESM server bundle exporting `default: CairnServerBuild`
```

- **`buildProject()` Return Contract**: Preserves `root`, `outDir`, `outDirAbsolute`, `base`, `mode`, `output`, and adds `ssr: boolean`, `clientOutDir?: string`, `serverEntry?: string` when `ssr: true`.
- **SSR Configuration Wiring**: Consistent with M4 configuration rules, `buildProject()` determines SSR mode from `BuildProjectOptions.ssr` or `cairn.config.*` (`ssr: true`). When a `vite.config.*` file is also present, `cairn.config.ts` must still declare `ssr: true` and be wired into `vite.config.ts` via `cairn({ config: cairnConfig })` (defining `ssr: true` solely inline inside `vite.config.*` without `cairn.config.*` or `options.ssr` is not supported, avoiding a second Vite config evaluation).
- **`CairnServerBuild` (`dist/server/index.js` export)**:
  - `manifest: RouteManifest`
  - `modules: RouteModuleRegistry` (lazy/server-bundled imports)
  - `clientManifest: ClientAssetManifest` (entry script, entry CSS, and per-route JS/CSS/preload URLs already resolved against `base`)
  - `base: string`
- **`@cairn/node` Discovery**: Serves static files from `path.join(outDirAbsolute, 'client')` (respecting `base`) and dynamically imports `path.join(outDirAbsolute, 'server/index.js')`.

---

## 4. `cairn start` CLI Contract (`@cairn/cli`)

- `cairn start [--host <host>] [-p, --port <port>] [--root <dir>] [-h, --help]`
- Verifies `ssr: true` and `dist/server/index.js` exist; starts `@cairn/node` with graceful `SIGINT`/`SIGTERM` shutdown.

---

## 5. M5 Implementation Phases & Acceptance Criteria

### Phase 5.1 — Core SSR Contracts (`@cairn/core`, `@cairn/router`, `@cairn/server`)
- **Depends on**: M4 complete + M5 runtime/artifact contracts finalized.
- **Scope**: Add `ssr?: boolean` (default `false`) to `CairnConfig`; add `base` support to `@cairn/router` (`createRouter`, `CairnRouter`, `href`, `<Link>`); implement `@cairn/server` (`createCairnHandler`, `AsyncLocalStorage`, `redirect`, 404/500).
- **Non-goals**: React `renderToReadableStream`, Vite `createBuilder()`, `@cairn/node`.
- **Tests & Acceptance**: Unit tests for `base` parity, `AsyncLocalStorage` isolation across concurrent async requests, `404`/`500`/redirect responses, and `Request` abort propagation.

### Phase 5.2 — React 19 Rendering & Hydration (`@cairn/react`)
- **Depends on**: Phase 5.1.
- **Scope**: Implement `@cairn/react/server` (`renderCairnToStream`, shell `<Html>/<Head>/<Links>/<Meta>/<Scripts>`, XSS-safe `#__CAIRN_DATA__`, progressive streaming + `allReady` mode) and `@cairn/react/client` (`hydrateCairn` preloading initial lazy chunks before `hydrateRoot`).
- **Non-goals**: Vite plugin changes, `@cairn/node`.
- **Tests & Acceptance**: Progressive streaming (`onShellReady`), `onAllReady` crawler mode, `onShellError` `500` vs post-shell `onError`, `abort()` + `PassThrough` cleanup, XSS escaping, and jsdom `hydrateCairn()` with zero hydration warnings.

### Phase 5.3 — Vite Multi-Env Build & Boundaries (`@cairn/vite`)
- **Depends on**: Phases 5.1, 5.2.
- **Scope**: Implement `cairn/server-only`, `cairn/client-only`, `*.server.*`, `*.client.*` boundary enforcement; evolve `buildProject()` to `createBuilder()` (`client` -> `ssr`) when `ssr: true`, emitting `dist/client/` + `dist/server/index.js`, while preserving `vite.build()` when `ssr: false`.
- **Non-goals**: Dev SSR middleware, `cairn start`.
- **Tests & Acceptance**: Version-pinned Vite `8.4.6` `createBuilder()` test, real SSR build artifact inspection (`dist/client/` + `dist/server/index.js`), direct + transitive boundary violation failure tests, M4 `ssr: false` regression tests.

### Phase 5.4 — Development SSR (`@cairn/vite`)
- **Depends on**: Phase 5.3.
- **Scope**: Dev SSR middleware (`RunnableDevEnvironment`), CSS FOUC collection via `EnvironmentModuleGraph`, dual-environment `virtual:cairn/routes` invalidation, dev boundary error surfacing.
- **Non-goals**: `@cairn/node`, `cairn start`.
- **Tests & Acceptance**: Live dev SSR HTML response test, CSS `<link>` injection test, React Fast Refresh HMR after hydration test, `ssr: false` dev-server regression tests.

### Phase 5.5 — Node Adapter, `cairn start`, Templates & E2E (`@cairn/node`, `@cairn/cli`, `create-cairn`)
- **Depends on**: Phases 5.3, 5.4.
- **Scope**: Implement `@cairn/node` (`createNodeHandler`, `startNodeServer`, `Readable.fromWeb` streaming, immutable asset caching, `SIGINT`/`SIGTERM` shutdown), `cairn start` CLI command, `--ssr` template option, and Playwright E2E suite.
- **Non-goals**: `loader`/`action`, `defineServerFn`, SSG `prerender`, non-Node adapters.
- **Tests & Acceptance**: `cairn start` integration + shutdown tests; disconnect lifecycle tests verifying (1) normal completion does not trigger disconnect cancellation, (2) disconnect before `onShellReady` cancels rendering, (3) disconnect during streaming cancels remaining rendering work, and (4) both completion and cancellation clean up listeners/resources; `curl`/Playwright E2E verifying SSR HTML on `/`, `/docs/[slug]`, `404` on `/missing`, `500` on `/boom`, zero hydration warnings, and client navigation after hydration.
