# FrankenKit Project Status

- **Updated Date**: 2027-01-01
- **Current Branch**: `main`
- **Completed Milestones**: M0 (Research & ADRs), M1 (Repository Foundation), M2 (Dev Engine & HMR), M3 (File-Based Routing & Typegen), M4 (Production Build), M5 (Opt-In SSR, React Streaming & Hydration, Vite Multi-Env Build & Dev SSR, `@frankenkit/node` & `frankenkit start`, SSR Docs & `examples/ssr`), M6 (Route Data Contracts, AST Stripping, Loaders, Actions, Forms, Security Hardening & E2E Coverage), M7 (M7.1–M7.4 API Routes, Middleware, Static `open()` Hardening, Shutdown & SSR Scaffolding), and M8 (M8.1–M8.6: Windows CI Portability, Route-Level Bundle Diagnostics, Performance Benchmarking Suite + Bundle Budgets, Third-Party React Compatibility Suite, Docker SSR Deployment, and npm Packaging, Standalone Consumer Verification & OIDC Release Workflow).
- **Active Remediation**: M9.1–M9.5 completed/in progress per [`docs/engineering/known-issues-and-remediation.md`](engineering/known-issues-and-remediation.md) prior to public `0.1.0` npm release.
- **Maturity**: Milestone-complete through M8 / pre-beta (packages are release-ready locally and in CI, not yet published to public npm).
- **Identity Migration**: Originally developed under the working name **Cairn** (`@cairn/*`, `create-cairn`, `cairn`) through M0–M8.6, and migrated to **FrankenKit** (`@frankenkit/*`, `create-frankenkit`, `frankenkit`). Historical `research/`, `docs/audits/`, and `docs/benchmarks/` artifacts retain the original M0–M8 Cairn naming.

---

## 1. Package Inventory (8 Packages)

| Package              | Responsibility                                                                                                                                                                                                                             | Runtime Deps                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `@frankenkit/core`   | Config schema/validation (`FrankenKitConfig`, `FrankenKitSecurityConfig`, `defineConfig`, `resolveConfig`, `resolveSecurityConfig`, `resolveRequestOrigin`), `assertJsonSerializable`, `isPlainJsonObject`, `FrankenKitError`, `invariant` | None                                                                                                  |
| `@frankenkit/router` | Scanner (`./scanner`), deterministic `matchRoutes` & `matchApiRoute`, `<FrankenKitRouter>`, `<Outlet>`, `<Link>`, `<Form>`, `href()`, hooks, `FrankenKitAppLocals` / `FrankenKitMiddleware`, `./typegen`                                   | `@frankenkit/core` (peer: `react`)                                                                    |
| `@frankenkit/server` | Web Fetch `createFrankenKitHandler()` (SSR, `__frankenkit/data`, API dispatch, middleware chain), `AsyncLocalStorage` `RequestContext`, `redirect()`, CSRF/body-limit enforcement, `ClientAssetManifest`                                   | `@frankenkit/core`, `@frankenkit/router`                                                              |
| `@frankenkit/react`  | `./server` (`renderFrankenKitToStream`, `createFrankenKitServerRenderer`, document shell) & `./client` (`hydrateFrankenKit`)                                                                                                               | `@frankenkit/core`, `@frankenkit/router`, `@frankenkit/server` (peer: `react`, `react-dom`)           |
| `@frankenkit/vite`   | `frankenkit()` Vite plugin, `virtual:frankenkit/routes`, `virtual:frankenkit/server-routes`, `virtual:frankenkit/server-entry`, boundary & `route-strip` plugins, `startDevServer()`, `buildProject()`, dev SSR                            | `@frankenkit/core`, `@frankenkit/router`, `@frankenkit/server`, `@vitejs/plugin-react` (peer: `vite`) |
| `@frankenkit/node`   | Node.js HTTP ↔ Web Fetch adapter, descriptor-hardened static asset server, `startNodeServer()` with graceful/forced shutdown and upgraded-socket cleanup                                                                                   | `@frankenkit/core`, `@frankenkit/router`, `@frankenkit/server`                                        |
| `create-frankenkit`  | Standalone SPA and `--ssr` project scaffolding CLI (`scaffoldProject`)                                                                                                                                                                     | None                                                                                                  |
| `@frankenkit/cli`    | `frankenkit create [--ssr]`, `dev`, `build`, `start`, `typegen` CLI                                                                                                                                                                        | `@frankenkit/core`, `@frankenkit/node`, `@frankenkit/router`, `@frankenkit/vite`, `create-frankenkit` |

---

## 2. Capability Matrix

### Implemented & Verified

- Monorepo build (`tsc --build`), strict TypeScript (`isolatedDeclarations`, `verbatimModuleSyntax`, `exactOptionalPropertyTypes`), ESLint, Prettier, CI (Node 22 & 24).
- Vite 8 dev server (`frankenkit dev`) with port fallback, React Fast Refresh, CSS HMR, debounced `frankenkit.config.ts` reload, and event-based Chokidar watcher readiness.
- File-based routing (`app/routes/`), `(group)/`, `[param]`, `[...slug]`, `_layout.tsx`, `_error.tsx`, `_not-found.tsx`, `route.ts`/`route.js` API routes, `_middleware.ts`/`_middleware.js`, deterministic specificity matching, `base` parity, and `.frankenkit/types/` generation (`frankenkit typegen`) with `LoaderArgs`, `ActionArgs`, `ApiArgs`, `SearchValidator`, `LoaderData`, and `ActionData` inference.
- Production client build (`frankenkit build`) via Vite 8 `build()` and multi-environment SSR build (`dist/client/` + `dist/server/index.js`) via `createBuilder()` when `ssr: true` (failing with `FRANKENKIT_SSR_REQUIRED` if `route.ts` or `_middleware.ts` are present with `ssr: false`).
- Compile-time boundary guards (`frankenkit/server-only`, `frankenkit/client-only`, `*.server.*`, `*.client.*` including multi-dot extensions, `route.*`/`_middleware.*` isolation in `virtual:frankenkit/server-routes`, client `process.env.*` rejection excluding `NODE_ENV`), and M6.2 AST route-module stripping (`frankenkit:route-strip`).
- M6.3 parallel server `loader` execution, `validateSearch`, `#__FRANKENKIT_DATA__` serialization/hydration, browser-history preservation on hashed/queried hydration URLs, `useLoaderData()`/`useRouteLoaderData()`/`useSearch()`, `${base}__frankenkit/data` client-side data navigation, and consistent `assertJsonSerializable()` (`FRANKENKIT_SERIALIZATION_ERROR`) validation.
- M6.4 leaf-route `action` execution (`POST`, `PUT`, `PATCH`, `DELETE`), native no-JS `<form method="post">` lifecycle with `400`/`422` HTML validation rendering, enhanced `<Form>` / `useSubmit()` / `useActionData()` / `useNavigation()`, parallel active-tree revalidation, newest-wins concurrency, and streaming dev SSR body forwarding.
- M6.5 security hardening: fail-closed CSRF validation (`Origin` / `Referer` / `Sec-Fetch-Site`), explicit `security.origin` and opt-in `security.trustProxy` origin resolution, streaming `security.maxBodyBytes` (`1 MiB` default, `400` on invalid `Content-Length`, `413` on oversized bodies), and `500–599` production error sanitization (including middleware-returned `5xx` responses and valid 5xx `FrankenKitError.statusCode` values).
- M7 API routes & middleware: `GET`/`HEAD` fallback/`OPTIONS` (`204` + `Allow`, no implicit CORS)/`405` + `Allow` dispatch (including when `build.render` is omitted), statically validated `export const csrf = false` opt-out (`FRANKENKIT_INVALID_ROUTE_CONFIG`), root-to-leaf `_middleware.ts` execution once per HTTP request (across SSR, API routes, and `__frankenkit/data`), `FrankenKitAppLocals` module augmentation on `@frankenkit/router`, and deterministic `next()` Promise lifecycle + `FRANKENKIT_MIDDLEWARE_ERROR` on duplicate `next()`.
- M7.4 hardening & scaffolding: `@frankenkit/node` descriptor-based `open()` + `handle.stat()` + `handle.createReadStream({ autoClose: false })` static serving, `shutdownTimeoutMs` validation, `server.close()`-awaited shutdown with `EventEmitter`-tracked upgraded-socket cleanup, `VITE_*` vs. server-only `process.env` separation, and `create-frankenkit --ssr` / `frankenkit create --ssr` scaffolding.

### Partially Implemented / Known Limitations

- **Static-serving OS race**: Portable `node:fs/promises` `realpath()` -> `open()` leaves a narrow kernel-level window if an attacker with write access mutates `dist/client/` between those two syscalls (`openat2`/`RESOLVE_BENEATH` is out of scope).
- **Standalone scaffolding outside the monorepo**: `@frankenkit/*` packages are not yet published to public npm; standalone SPA/SSR consumer flows are verified via `pnpm verify:packages` (tarballs) and `pnpm verify:npm-consumer` (isolated local npm registry).
- **E2E coverage**: 14 Playwright browser tests cover routing, hydration (including loader 404 and 500 `_error.tsx`), native/enhanced actions, loaders, production preview, security, third-party React compatibility, and `examples/ssr`; `route.ts` and `_middleware.ts` are covered by Vitest unit/dev-SSR/production-build tests.
- **Form submission modes**: `<Form>` supports full navigation and revalidation, while non-navigating fetcher-style `<Form navigate={false}>` remains deferred.

### Missing / Deferred (Not Implemented)

- npm package metadata, tarball verification, and OIDC release publishing (M8.6).
- Server-function RPC (`defineServerFn`), Static Site Generation (SSG / `prerender`), selective/island hydration, non-Node deployment adapters, and React Server Components (M9).

---

## 3. Test & CI Evidence

- `pnpm format:check`, `pnpm build`, `pnpm typecheck`, `pnpm lint`: **Passed** (exit code `0`).
- `CI=true pnpm test`: **28 Vitest files / 220 tests passed, 0 errors**.
- `pnpm test:compat`: **1 Vitest file / 2 compatibility tests passed**.
- `pnpm test:e2e`: **14 Playwright browser tests passed** across 9 spec files (`actions-enhanced.spec.ts`, `actions-native.spec.ts`, `compat.spec.ts`, `hydration.spec.ts`, `loaders.spec.ts`, `production.spec.ts`, `routing.spec.ts`, `security.spec.ts`, `ssr-example.spec.ts`).
- `pnpm verify:packages` & `pnpm verify:npm-consumer`: **Passed** (8 lockstep `0.1.0` manifests, 8 tarballs, standalone SPA + SSR consumers).

---

## 4. Next Recommended Milestone

**M9.6–M9.7 — Remaining Remediation, Docker SSR Verification & Public `0.1.0` Release Gate** — Complete remaining P1/P2 remediation items in [`docs/engineering/known-issues-and-remediation.md`](engineering/known-issues-and-remediation.md), run `node docker/verify.mjs` with Docker available, and execute the full release-readiness gate prior to publishing `0.1.0` to public npm.
