# Cairn Post-Implementation Technical Audit

- **Audit Date**: 2026-12-30 (Reconciled post-M6)
- **Audited Baseline**: `main` (post-M6, `ee33ac2` + M4 `buildProject({ ssr })` override fix)
- **Scope**: Repository-wide read-only technical inspection of M1–M6 packages, execution paths, testing, CI, and security/reliability.

---

## 1. Repository Structure & Acyclic Dependency Map

```text
@cairn/core (0 runtime deps)
  ├── @cairn/router (core)
  │     ├── @cairn/server (core, router)
  │     │     ├── @cairn/react (core, router, server)
  │     │     └── @cairn/node (core, router, server)
  │     └── @cairn/vite (core, router, server, @vitejs/plugin-react)
  └── create-cairn (0 runtime deps)

@cairn/cli (core, node, router, vite, create-cairn)
```

- **Boundary assessment**: Clean and acyclic. Vite 8 (`vite`, `createBuilder`, `RunnableDevEnvironment`, `EnvironmentModuleGraph`) is strictly isolated inside `@cairn/vite`. Node HTTP (`node:http`) is isolated inside `@cairn/node`. `@cairn/server` and `@cairn/react` remain Web Fetch-native.

---

## 2. Traced Execution Paths

### Development (`cairn dev`)

1. `packages/cairn-cli/src/index.ts` (`handleDev`) → `packages/cairn-vite/src/dev-server.ts` (`startDevServer`).
2. `loadCairnConfig()` loads/validates `cairn.config.*`. If no `vite.config.*` exists, `cairn({ config })` is injected; if `vite.config.*` exists, it is delegated to Vite directly.
3. `packages/cairn-vite/src/plugin.ts` (`cairn:routes`) runs `generateRouteTypes()` (`@cairn/router/typegen`) on `buildStart` and `configureServer`, watches `app/routes/` (or nearest existing parent if missing), and invalidates `virtual:cairn/routes` on `client` and `ssr` environments.
4. When `ssr: true`, `cairn:foundation` sets `appType: 'custom'` and `configureServer` mounts `createDevSsrMiddleware()` ([dev-ssr.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-vite/src/dev-ssr.ts)) as a post-middleware, executing `server.environments.ssr.runner.import('virtual:cairn/server-entry')` and collecting CSS from `EnvironmentModuleGraph` before streaming via `createCairnHandler()`.

### Routing & Hydration

1. `@cairn/router/scanner` discovers `app/routes/` files, validates conflict rules (duplicate URLs, inconsistent dynamic param names), and builds `RouteManifest`.
2. `@cairn/router` (`matchRoutes`) ranks segments (`static > dynamic > catch-all`) and resolves `layoutIds`, `errorId`, `notFoundRoute`.
3. Client navigation uses `createRouter` + `<CairnRouter>` + `<Outlet>` + `<Link>` + `useNavigate()`; SSR uses `CairnServerApp` + `renderCairnToStream()` + `#__CAIRN_DATA__` + `hydrateCairn()` (which preloads initial lazy chunks before `hydrateRoot()`).

### Production Build & Node Serving (`cairn build` → `cairn start`)

1. `cairn build` → `buildProject()` ([build.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-vite/src/build.ts)):
   - `ssr: false`: runs Vite 8 `build()` → `dist/`.
   - `ssr: true`: runs `createBuilder()` (`builder.environments.client` → `.vite/manifest.json` → `buildClientAssetManifest()` → `builder.environments.ssr` → `dist/server/index.js`), restoring `process.env.NODE_ENV` in `finally`.
2. `cairn start` → `startNodeServer()` ([server.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-node/src/server.ts)):
   - Serves static assets from `dist/client/` ([static.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-node/src/static.ts)), converts remaining requests to Web `Request` ([request.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-node/src/request.ts)), delegates to `createCairnHandler()`, and streams `Response` via `pipeline(Readable.fromWeb(...), res)` ([response.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-node/src/response.ts)).

---

## 3. Security & Reliability Findings

| Severity          | Area                 | Finding                                                                                                                                                                                                    | Location                                                                                               |
| ----------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Low**           | Static assets        | **Open (Pre-M7)**: `createReadStream(candidatePath)` opens `candidatePath` after `realpath(candidatePath)` + `stat(realCandidate)` rather than opening `realCandidate` directly via `open()`.              | [static.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-node/src/static.ts#L117-L150)     |
| **Resolved**      | Dev SSR              | **Resolved in M6.4 / M6.5.3**: `dev-ssr.ts` `toWebRequest()` now forwards streaming request bodies via `createLimitedNodeBodyStream()` with `duplex: 'half'` and enforces `security.maxBodyBytes`.         | [dev-ssr.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-vite/src/dev-ssr.ts#L199-L205)   |
| **Low**           | Boundary diagnostics | **Open**: Aliased boundary violations caught in `load(id)` omit the `importer` file path (though the build still fails with `CAIRN_BOUNDARY_VIOLATION`).                                                   | [boundary.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-vite/src/boundary.ts#L118-L124) |
| **Informational** | Request context      | `Symbol.for('cairn.requestContextStorage')` shares `AsyncLocalStorage` across `src/` and `dist/` in the same Node process; concurrent request isolation is verified in `dev-ssr.test.ts`.                  | [context.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-server/src/context.ts#L16-L23)   |
| **Informational** | HTML serialization   | `serializeHydrationData()` escapes `<`, `>`, `&`, `\u2028`, `\u2029` to prevent `</script>` breakout XSS.                                                                                                  | `packages/cairn-react/src/shared/hydration-data.ts`                                                    |
| **Informational** | Reverse proxy        | `@cairn/node` and dev SSR default `security.trustProxy` to `false` (ignoring `X-Forwarded-Host` / `X-Forwarded-Proto`), with opt-in `trustProxy: true` validation and strict `security.origin` precedence. | [request.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-node/src/request.ts)             |

---

## 4. Technical Debt, Resolved Items & Unverified Areas

1. **AST server-export stripping (`Resolved in M6.2`)**: `cairn:route-strip` (`packages/cairn-vite/src/route-strip.ts`) removes `loader` and `action` exports and their exclusively server-reachable dependencies from client route modules.
2. **Inline-only `ssr: true` in `vite.config.*` (`Intentionally Unsupported`)**: Defining `ssr: true` solely inline in `vite.config.*` without `cairn.config.*` is unsupported (`docs/ssr.md`). Explicit `buildProject({ ssr })` overrides `vite.config.*` and `cairn.config.*`.
3. **Pre-release packaging (`Relevant before public release`)**: `@cairn/*` packages are not yet published to npm, and `.github/workflows/ci.yml` does not yet run `publint` or `@arethetypeswrong/cli`.
4. **Unbenchmarked performance (`Open`)**: Startup latency, HMR latency, SSR throughput, and bundle size comparisons against Vite/Next/Astro have not been measured.
5. **Unverified third-party React ecosystem compatibility (`Open`)**: Only React 19 core + `@cairn/*` components are tested; external UI/query/form libraries are untested.
6. **Unverified OS matrix in CI (`Open`)**: CI runs on `ubuntu-latest` (Node 22 & 24); macOS is verified locally, Windows is unverified in CI.
