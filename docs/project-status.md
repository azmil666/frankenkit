# Cairn Project Status

- **Updated Date**: 2026-12-30
- **Current Commit**: `b0fcb75` (`main`)
- **Completed Milestones**: M0 (Research & ADRs), M1 (Repository Foundation), M2 (Dev Engine & HMR), M3 (File-Based Routing & Typegen), M4 (Production Build), M5 (Opt-In SSR, React Streaming & Hydration, Vite Multi-Env Build & Dev SSR, `@cairn/node` & `cairn start`, SSR Docs & `examples/ssr`), M6 (M6.1 Route Data Contracts & Typegen, M6.2 AST Route Server-Code Stripping, M6.3 Server Loaders, Hydration & `__cairn/data` Navigation, M6.4 Native & Enhanced Actions/Forms & Revalidation, M6.5 Security Hardening & E2E Coverage, plus M6 follow-up fixes).
- **Maturity**: Milestone-complete / pre-beta (not production-ready or 1.0).

---

## 1. Package Inventory (8 Packages)

| Package         | Responsibility                                                                                                                                                                                                              | Runtime Deps                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `@cairn/core`   | Config schema/validation (`CairnConfig`, `CairnSecurityConfig`, `defineConfig`, `resolveConfig`, `resolveSecurityConfig`, `resolveRequestOrigin`), `assertJsonSerializable`, `isPlainJsonObject`, `CairnError`, `invariant` | None                                                                                   |
| `@cairn/router` | Scanner (`./scanner`), deterministic matcher, `<CairnRouter>`, `<Outlet>`, `<Link>`, `<Form>`, `href()`, hooks, `./typegen`                                                                                                 | `@cairn/core` (peer: `react`)                                                          |
| `@cairn/server` | Web Fetch `createCairnHandler()`, `AsyncLocalStorage` `RequestContext`, `redirect()`, CSRF/body-limit enforcement, `ClientAssetManifest`                                                                                    | `@cairn/core`, `@cairn/router`                                                         |
| `@cairn/react`  | `./server` (`renderCairnToStream`, `createCairnServerRenderer`, document shell) & `./client` (`hydrateCairn`)                                                                                                               | `@cairn/core`, `@cairn/router`, `@cairn/server` (peer: `react`, `react-dom`)           |
| `@cairn/vite`   | `cairn()` Vite plugin, `virtual:cairn/routes`, `virtual:cairn/server-entry`, boundary & `route-strip` plugins, `startDevServer()`, `buildProject()`, dev SSR                                                                | `@cairn/core`, `@cairn/router`, `@cairn/server`, `@vitejs/plugin-react` (peer: `vite`) |
| `@cairn/node`   | Node.js HTTP ↔ Web Fetch adapter, static asset server, `startNodeServer()` with graceful shutdown                                                                                                                           | `@cairn/core`, `@cairn/router`, `@cairn/server`                                        |
| `create-cairn`  | Standalone SPA project scaffolding CLI (`scaffoldProject`)                                                                                                                                                                  | None                                                                                   |
| `@cairn/cli`    | `cairn create`, `dev`, `build`, `start`, `typegen` CLI                                                                                                                                                                      | `@cairn/core`, `@cairn/node`, `@cairn/router`, `@cairn/vite`, `create-cairn`           |

---

## 2. Capability Matrix

### Implemented & Verified

- Monorepo build (`tsc --build`), strict TypeScript (`isolatedDeclarations`, `verbatimModuleSyntax`, `exactOptionalPropertyTypes`), ESLint, Prettier, CI (Node 22 & 24).
- Vite 8 dev server (`cairn dev`) with port fallback, React Fast Refresh, CSS HMR, debounced `cairn.config.ts` reload, and event-based Chokidar watcher readiness.
- File-based routing (`app/routes/`), `(group)/`, `[param]`, `[...slug]`, `_layout.tsx`, `_error.tsx`, `_not-found.tsx`, deterministic specificity matching, `base` parity, and `.cairn/types/` generation (`cairn typegen`) with `LoaderArgs`, `ActionArgs`, `SearchValidator`, `LoaderData`, and `ActionData` inference.
- Production client build (`cairn build`) via Vite 8 `build()` and multi-environment SSR build (`dist/client/` + `dist/server/index.js`) via `createBuilder()` when `ssr: true`.
- Compile-time boundary guards (`cairn/server-only`, `cairn/client-only`, `*.server.*`, `*.client.*` including multi-dot extensions) and M6.2 AST route-module stripping (`cairn:route-strip`) removing `loader`/`action` and server-only dependencies from client bundles.
- M6.3 parallel server `loader` execution, `validateSearch`, `#__CAIRN_DATA__` serialization/hydration, browser-history preservation on hashed/queried hydration URLs, `useLoaderData()`/`useRouteLoaderData()`/`useSearch()`, `${base}__cairn/data` client-side data navigation, and consistent `assertJsonSerializable()` (`CAIRN_SERIALIZATION_ERROR`) validation across both SSR hydration and `__cairn/data`.
- M6.4 leaf-route `action` execution (`POST`, `PUT`, `PATCH`, `DELETE`), native no-JS `<form method="post">` lifecycle with `400`/`422` HTML validation rendering, enhanced `<Form>` / `useSubmit()` / `useActionData()` / `useNavigation()`, parallel active-tree revalidation, newest-wins concurrency, and streaming dev SSR body forwarding.
- M6.5 security hardening: fail-closed CSRF validation (`Origin` / `Referer` / `Sec-Fetch-Site`), explicit `security.origin` and opt-in `security.trustProxy` origin resolution, streaming `security.maxBodyBytes` (`1 MiB` default, `400` on invalid `Content-Length`, `413` on oversized bodies), and `500–599` production error sanitization (preserving valid 5xx `CairnError.statusCode` values on both native and `__cairn/data` paths).
- React 19 streaming SSR (`renderToPipeableStream`), XSS-safe `#__CAIRN_DATA__` serialization, preloaded `hydrateRoot()` hydration (`hydrateCairn()`), dev SSR runtime (`RunnableDevEnvironment`), and `@cairn/node` + `cairn start` with static asset serving and `SIGINT`/`SIGTERM` shutdown.

### Partially Implemented

- **Scaffolding (`create-cairn`)**: Only scaffolds `ssr: false` SPA apps; no `--ssr` template flag yet.
- **Form submission modes**: `<Form>` supports full navigation and revalidation, while non-navigating fetcher-style `<Form navigate={false}>` remains deferred.

### Missing / Deferred (Not Implemented)

- API routes (`route.ts`) and composable request middleware (M7).
- `@cairn/node` static file `open()`/`realCandidate` hardening and `VITE_*` vs. server environment variable separation docs (M7).
- Automated performance benchmarks, route-level bundle diagnostics, third-party React compatibility smoke suite, and Windows CI (M8).
- Server-function RPC (`defineServerFn`), Static Site Generation (SSG / `prerender`), selective/island hydration, non-Node deployment adapters, and React Server Components (M9).
- Published npm packages (scaffolded projects still require local tarball overrides outside the monorepo).

---

## 3. Test & CI Evidence (HEAD `b0fcb75`)

- `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`: **Passed** (exit code `0`).
- `CI=true pnpm test`: **25 Vitest files / 168 tests passed, 0 errors** (including isolated dev-server `.vite` test caches and `dev-ssr.test.ts` fixture `optimizeDeps.noDiscovery` cleanup fix).
- `pnpm test:e2e`: **12 Playwright browser tests passed** across 8 spec files (`actions-enhanced.spec.ts`, `actions-native.spec.ts`, `hydration.spec.ts`, `loaders.spec.ts`, `production.spec.ts`, `routing.spec.ts`, `security.spec.ts`, `ssr-example.spec.ts`).

---

## 4. Next Recommended Milestone

**M7 — API Routes, Request Middleware & Production Hardening** — With M6 (route data, mutations, AST stripping, security hardening, and E2E verification) complete, the next milestone adds standalone `route.ts` HTTP endpoints, request middleware, `create-cairn --ssr` scaffolding, and remaining `@cairn/node` static-file hardening.
