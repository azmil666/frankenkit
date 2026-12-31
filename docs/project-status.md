# Cairn Project Status

- **Updated Date**: 2026-12-31
- **Current Commit**: `00da2bc` (`main`)
- **Completed Milestones**: M0 (Research & ADRs), M1 (Repository Foundation), M2 (Dev Engine & HMR), M3 (File-Based Routing & Typegen), M4 (Production Build), M5 (Opt-In SSR, React Streaming & Hydration, Vite Multi-Env Build & Dev SSR, `@cairn/node` & `cairn start`, SSR Docs & `examples/ssr`), M6 (Route Data Contracts, AST Stripping, Loaders, Actions, Forms, Security Hardening & E2E Coverage), M7 (M7.1–M7.4 API Routes, Middleware, Static `open()` Hardening, Shutdown & SSR Scaffolding), and M8 (M8.1–M8.6: Windows CI Portability, Route-Level Bundle Diagnostics, Performance Benchmarking Suite + Bundle Budgets, Third-Party React Compatibility Suite, Docker SSR Deployment, and npm Packaging, Standalone Consumer Verification & OIDC Release Workflow).
- **Maturity**: Milestone-complete through M8 / pre-beta (packages are release-ready locally and in CI, not yet published to public npm).

---

## 1. Package Inventory (8 Packages)

| Package         | Responsibility                                                                                                                                                                                                              | Runtime Deps                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `@cairn/core`   | Config schema/validation (`CairnConfig`, `CairnSecurityConfig`, `defineConfig`, `resolveConfig`, `resolveSecurityConfig`, `resolveRequestOrigin`), `assertJsonSerializable`, `isPlainJsonObject`, `CairnError`, `invariant` | None                                                                                   |
| `@cairn/router` | Scanner (`./scanner`), deterministic `matchRoutes` & `matchApiRoute`, `<CairnRouter>`, `<Outlet>`, `<Link>`, `<Form>`, `href()`, hooks, `CairnAppLocals` / `CairnMiddleware`, `./typegen`                                   | `@cairn/core` (peer: `react`)                                                          |
| `@cairn/server` | Web Fetch `createCairnHandler()` (SSR, `__cairn/data`, API dispatch, middleware chain), `AsyncLocalStorage` `RequestContext`, `redirect()`, CSRF/body-limit enforcement, `ClientAssetManifest`                              | `@cairn/core`, `@cairn/router`                                                         |
| `@cairn/react`  | `./server` (`renderCairnToStream`, `createCairnServerRenderer`, document shell) & `./client` (`hydrateCairn`)                                                                                                               | `@cairn/core`, `@cairn/router`, `@cairn/server` (peer: `react`, `react-dom`)           |
| `@cairn/vite`   | `cairn()` Vite plugin, `virtual:cairn/routes`, `virtual:cairn/server-routes`, `virtual:cairn/server-entry`, boundary & `route-strip` plugins, `startDevServer()`, `buildProject()`, dev SSR                                 | `@cairn/core`, `@cairn/router`, `@cairn/server`, `@vitejs/plugin-react` (peer: `vite`) |
| `@cairn/node`   | Node.js HTTP ↔ Web Fetch adapter, descriptor-hardened static asset server, `startNodeServer()` with graceful/forced shutdown and upgraded-socket cleanup                                                                    | `@cairn/core`, `@cairn/router`, `@cairn/server`                                        |
| `create-cairn`  | Standalone SPA and `--ssr` project scaffolding CLI (`scaffoldProject`)                                                                                                                                                      | None                                                                                   |
| `@cairn/cli`    | `cairn create [--ssr]`, `dev`, `build`, `start`, `typegen` CLI                                                                                                                                                              | `@cairn/core`, `@cairn/node`, `@cairn/router`, `@cairn/vite`, `create-cairn`           |

---

## 2. Capability Matrix

### Implemented & Verified

- Monorepo build (`tsc --build`), strict TypeScript (`isolatedDeclarations`, `verbatimModuleSyntax`, `exactOptionalPropertyTypes`), ESLint, Prettier, CI (Node 22 & 24).
- Vite 8 dev server (`cairn dev`) with port fallback, React Fast Refresh, CSS HMR, debounced `cairn.config.ts` reload, and event-based Chokidar watcher readiness.
- File-based routing (`app/routes/`), `(group)/`, `[param]`, `[...slug]`, `_layout.tsx`, `_error.tsx`, `_not-found.tsx`, `route.ts`/`route.js` API routes, `_middleware.ts`/`_middleware.js`, deterministic specificity matching, `base` parity, and `.cairn/types/` generation (`cairn typegen`) with `LoaderArgs`, `ActionArgs`, `ApiArgs`, `SearchValidator`, `LoaderData`, and `ActionData` inference.
- Production client build (`cairn build`) via Vite 8 `build()` and multi-environment SSR build (`dist/client/` + `dist/server/index.js`) via `createBuilder()` when `ssr: true` (failing with `CAIRN_SSR_REQUIRED` if `route.ts` or `_middleware.ts` are present with `ssr: false`).
- Compile-time boundary guards (`cairn/server-only`, `cairn/client-only`, `*.server.*`, `*.client.*` including multi-dot extensions, `route.*`/`_middleware.*` isolation in `virtual:cairn/server-routes`, client `process.env.*` rejection excluding `NODE_ENV`), and M6.2 AST route-module stripping (`cairn:route-strip`).
- M6.3 parallel server `loader` execution, `validateSearch`, `#__CAIRN_DATA__` serialization/hydration, browser-history preservation on hashed/queried hydration URLs, `useLoaderData()`/`useRouteLoaderData()`/`useSearch()`, `${base}__cairn/data` client-side data navigation, and consistent `assertJsonSerializable()` (`CAIRN_SERIALIZATION_ERROR`) validation.
- M6.4 leaf-route `action` execution (`POST`, `PUT`, `PATCH`, `DELETE`), native no-JS `<form method="post">` lifecycle with `400`/`422` HTML validation rendering, enhanced `<Form>` / `useSubmit()` / `useActionData()` / `useNavigation()`, parallel active-tree revalidation, newest-wins concurrency, and streaming dev SSR body forwarding.
- M6.5 security hardening: fail-closed CSRF validation (`Origin` / `Referer` / `Sec-Fetch-Site`), explicit `security.origin` and opt-in `security.trustProxy` origin resolution, streaming `security.maxBodyBytes` (`1 MiB` default, `400` on invalid `Content-Length`, `413` on oversized bodies), and `500–599` production error sanitization (including middleware-returned `5xx` responses and valid 5xx `CairnError.statusCode` values).
- M7 API routes & middleware: `GET`/`HEAD` fallback/`OPTIONS` (`204` + `Allow`, no implicit CORS)/`405` + `Allow` dispatch (including when `build.render` is omitted), statically validated `export const csrf = false` opt-out (`CAIRN_INVALID_ROUTE_CONFIG`), root-to-leaf `_middleware.ts` execution once per HTTP request (across SSR, API routes, and `__cairn/data`), `CairnAppLocals` module augmentation on `@cairn/router`, and deterministic `next()` Promise lifecycle + `CAIRN_MIDDLEWARE_ERROR` on duplicate `next()`.
- M7.4 hardening & scaffolding: `@cairn/node` descriptor-based `open()` + `handle.stat()` + `handle.createReadStream({ autoClose: false })` static serving, `shutdownTimeoutMs` validation, `server.close()`-awaited shutdown with `EventEmitter`-tracked upgraded-socket cleanup, `VITE_*` vs. server-only `process.env` separation, and `create-cairn --ssr` / `cairn create --ssr` scaffolding.

### Partially Implemented / Known Limitations

- **Static-serving OS race**: Portable `node:fs/promises` `realpath()` -> `open()` leaves a narrow kernel-level window if an attacker with write access mutates `dist/client/` between those two syscalls (`openat2`/`RESOLVE_BENEATH` is out of scope).
- **Standalone scaffolding outside the monorepo**: `@cairn/*` packages are not yet published to npm; standalone scaffolded projects require local tarball overrides (`docs/development-workflow.md`), and scaffold tests verify `typegen`, `tsc --noEmit`, and `cairn build` via workspace symlinks.
- **E2E coverage**: `route.ts` and `_middleware.ts` are covered by Vitest unit/dev-SSR/production-build tests, with no dedicated M7 Playwright E2E spec yet.
- **Form submission modes**: `<Form>` supports full navigation and revalidation, while non-navigating fetcher-style `<Form navigate={false}>` remains deferred.

### Missing / Deferred (Not Implemented)

- npm package metadata, tarball verification, and OIDC release publishing (M8.6).
- Server-function RPC (`defineServerFn`), Static Site Generation (SSG / `prerender`), selective/island hydration, non-Node deployment adapters, and React Server Components (M9).

---

## 3. Test & CI Evidence (HEAD `00da2bc`)

- `pnpm format:check`, `pnpm build`, `pnpm typecheck`, `pnpm lint`: **Passed** (exit code `0`).
- `CI=true pnpm test`: **26 Vitest files / 190 tests passed, 0 errors**.
- `pnpm test:e2e`: **12 Playwright browser tests passed** across 8 spec files (`actions-enhanced.spec.ts`, `actions-native.spec.ts`, `hydration.spec.ts`, `loaders.spec.ts`, `production.spec.ts`, `routing.spec.ts`, `security.spec.ts`, `ssr-example.spec.ts`).

---

## 4. Next Recommended Milestone

**M8 — Performance Benchmarking, Bundle Diagnostics & Ecosystem Compatibility** — Measure Cairn against reference frameworks with reproducible benchmarks, add route-level bundle diagnostics, run third-party React compatibility smoke tests, verify Windows CI, and prepare npm package publishing.
