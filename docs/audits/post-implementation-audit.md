# Cairn Post-Implementation Technical Audit

- **Audit Date**: 2026-12-29
- **Audited Commit**: `b09ed2e` (`main`)
- **Scope**: Repository-wide read-only technical inspection of M1–M5 packages, execution paths, testing, CI, and security/reliability.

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

| Severity          | Area                 | Finding                                                                                                                                                                                   | Location                                                                                               |
| ----------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Low**           | Static assets        | `createReadStream(candidatePath)` opens `candidatePath` after `realpath(candidatePath)` + `stat(realCandidate)` rather than opening `realCandidate` directly.                             | [static.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-node/src/static.ts#L117-L150)     |
| **Low**           | Dev SSR              | `dev-ssr.ts` `toWebRequest()` omits `body` on `POST`/`PUT`/`PATCH` and uses `res.setHeader` in `forEach` (overwriting duplicate `set-cookie`).                                            | [dev-ssr.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-vite/src/dev-ssr.ts#L140-L256)   |
| **Low**           | Boundary diagnostics | Aliased boundary violations caught in `load(id)` omit the `importer` file path (though the build still fails with `CAIRN_BOUNDARY_VIOLATION`).                                            | [boundary.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-vite/src/boundary.ts#L118-L124) |
| **Informational** | Request context      | `Symbol.for('cairn.requestContextStorage')` shares `AsyncLocalStorage` across `src/` and `dist/` in the same Node process; concurrent request isolation is verified in `dev-ssr.test.ts`. | [context.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-server/src/context.ts#L16-L23)   |
| **Informational** | HTML serialization   | `serializeHydrationData()` escapes `<`, `>`, `&`, `\u2028`, `\u2029` to prevent `</script>` breakout XSS.                                                                                 | `packages/cairn-react/src/shared/hydration-data.ts`                                                    |
| **Informational** | Reverse proxy        | `@cairn/node` does not trust `X-Forwarded-Host` / `X-Forwarded-Proto` (safe default against host spoofing).                                                                               | [request.ts](file:///Users/azmilmohammed/Desktop/cairn/packages/cairn-node/src/request.ts#L22-L52)     |

---

## 4. Confirmed Technical Debt & Unverified Areas

1. **No AST server-export stripping**: Route files cannot co-locate server-only `loader`/`action` code yet without triggering `CAIRN_BOUNDARY_VIOLATION` in the client bundle.
2. **Inline-only `ssr: true` in `vite.config.*`**: Not detected by `buildProject()` unless `cairn.config.*` or `BuildProjectOptions.ssr` is used.
3. **Unbenchmarked performance**: Startup latency, HMR latency, SSR throughput, and bundle size comparisons against Vite/Next/Astro have not been measured.
4. **Unverified third-party React ecosystem compatibility**: Only React 19 core + `@cairn/*` components are tested; external UI/query/form libraries are untested.
5. **Unverified OS matrix in CI**: CI runs on `ubuntu-latest` (Node 22 & 24); macOS is verified locally, Windows is unverified in CI.
