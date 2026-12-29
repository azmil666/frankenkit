# Cairn Project Status

- **Updated Date**: 2026-12-29
- **Current Commit**: `dab3bca` (`main`)
- **Completed Milestones**: M0 (Research & ADRs), M1.0 (Repository Foundation), M2 (Dev Engine & HMR), M3 (File-Based Routing & Typegen), M4 (Production Build), M5 (Opt-In SSR, React Streaming & Hydration, Vite Multi-Env Build & Dev SSR, `@cairn/node` & `cairn start`, SSR Docs & `examples/ssr`), M6.1 (Route Data Contracts & Typegen), M6.2 (AST Route Server-Code Stripping), M6.3 (Server Loaders, SSR Hydration & `__cairn/data` Client Navigation), M6.4 (Server Actions, Native & Enhanced `<Form>`, `useSubmit()`, `useActionData()`, `useNavigation()`, Parallel Revalidation & Dev SSR Body Streaming), M6.5.1 (Security Architecture & Contracts — Documentation Only).

---

## 1. Package Inventory (8 Packages)

| Package         | Responsibility                                                                                                                              | Runtime Deps                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `@cairn/core`   | Config schema/validation (`CairnConfig`, `defineConfig`, `resolveConfig`), `CairnError`, `invariant`                                        | None                                                                                   |
| `@cairn/router` | Scanner (`./scanner`), deterministic matcher, `<CairnRouter>`, `<Outlet>`, `<Link>`, `href()`, hooks, `./typegen`                           | `@cairn/core` (peer: `react`)                                                          |
| `@cairn/server` | Web Fetch `createCairnHandler()`, `AsyncLocalStorage` `RequestContext`, `redirect()`, `ClientAssetManifest`                                 | `@cairn/core`, `@cairn/router`                                                         |
| `@cairn/react`  | `./server` (`renderCairnToStream`, `createCairnServerRenderer`, document shell) & `./client` (`hydrateCairn`)                               | `@cairn/core`, `@cairn/router`, `@cairn/server` (peer: `react`, `react-dom`)           |
| `@cairn/vite`   | `cairn()` Vite plugin, `virtual:cairn/routes`, `virtual:cairn/server-entry`, boundary plugin, `startDevServer()`, `buildProject()`, dev SSR | `@cairn/core`, `@cairn/router`, `@cairn/server`, `@vitejs/plugin-react` (peer: `vite`) |
| `@cairn/node`   | Node.js HTTP ↔ Web Fetch adapter, static asset server, `startNodeServer()` with graceful shutdown                                           | `@cairn/core`, `@cairn/router`, `@cairn/server`                                        |
| `create-cairn`  | Standalone SPA project scaffolding CLI (`scaffoldProject`)                                                                                  | None                                                                                   |
| `@cairn/cli`    | `cairn create`, `dev`, `build`, `start`, `typegen` CLI                                                                                      | `@cairn/core`, `@cairn/node`, `@cairn/router`, `@cairn/vite`, `create-cairn`           |

---

## 2. Capability Matrix

### Implemented & Verified

- Monorepo build (`tsc --build`), strict TypeScript (`isolatedDeclarations`, `verbatimModuleSyntax`, `exactOptionalPropertyTypes`), ESLint, Prettier, CI (Node 22 & 24).
- Vite 8 dev server (`cairn dev`) with port fallback, React Fast Refresh, CSS HMR, and debounced `cairn.config.ts` reload.
- File-based routing (`app/routes/`), `(group)/`, `[param]`, `[...slug]`, `_layout.tsx`, `_error.tsx`, `_not-found.tsx`, deterministic specificity matching, `base` parity, and `.cairn/types/` generation (`cairn typegen`).
- Production client build (`cairn build`) via Vite 8 `build()` and multi-environment SSR build (`dist/client/` + `dist/server/index.js`) via `createBuilder()` when `ssr: true`.
- Compile-time boundary guards (`cairn/server-only`, `cairn/client-only`, `*.server.*`, `*.client.*` including multi-dot extensions) and M6.2 AST route-module stripping (`cairn:route-strip`) removing `loader`/`action` and server-only dependencies from client bundles.
- M6.3 parallel server `loader` execution, `validateSearch`, `#__CAIRN_DATA__` serialization/hydration, `useLoaderData()`/`useRouteLoaderData()`/`useSearch()`, and `${base}__cairn/data` client-side data navigation.
- React 19 streaming SSR (`renderToPipeableStream`), XSS-safe `#__CAIRN_DATA__` serialization, and preloaded `hydrateRoot()` hydration (`hydrateCairn()`).
- Dev SSR runtime (`RunnableDevEnvironment`), CSS FOUC prevention (`EnvironmentModuleGraph`), and dual-env invalidation.
- Node.js production adapter (`@cairn/node`) and `cairn start` with static asset serving, path/symlink traversal checks, and `SIGINT`/`SIGTERM` shutdown.

### Partially Implemented

- **Module boundaries without AST export stripping**: `*.server.*` and `cairn/server-only` block client imports cleanly, but because route files in `app/routes/` are bundled for both client and server, server-only code cannot yet live inside shared route files.
- **Scaffolding (`create-cairn`)**: Only scaffolds `ssr: false` SPA apps; no `--ssr` template flag yet.
- **Request body & proxy handling**: `@cairn/node` and `dev-ssr.ts` stream `POST`/`PUT`/`PATCH`/`DELETE` request bodies, but neither yet enforces `maxBodyBytes` (`413`) or resolves `trustProxy` / `security.origin` (contracts specified in `ADR-016`, pending M6.5.2–M6.5.3).

### Missing (Not Implemented)

- CSRF/Origin enforcement (`403`), `maxBodyBytes` body-size limits (`413`), and production `5xx` error sanitization (M6.5.1 contracts documented in `ADR-016`; runtime implementation pending in M6.5.2–M6.5.4).
- API routes (`route.ts`) and server-function RPC (`defineServerFn`).
- Static Site Generation (SSG / `prerender`), caching/revalidation, and selective/island hydration.
- Built-in performance analyzer / bundle budget diagnostics and non-Node deployment adapters.
- Published npm packages (scaffolded projects still require local tarball overrides outside the monorepo).

---

## 3. Test & CI Evidence (Current Working Tree)

- `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`: **Passed**.
- `pnpm test`: **21 Vitest files / 132 tests passed** (run unsandboxed for localhost port binding).
- `pnpm test:e2e`: **7 Playwright browser tests passed** (`hydration.spec.ts`, `loaders.spec.ts`, `production.spec.ts`, `routing.spec.ts`, `ssr-example.spec.ts`).
- `pnpm --filter cairn-example-basic build` & `pnpm --filter cairn-example-ssr build`: **Passed**.

---

## 4. Next Recommended Milestone

**M6.5.2–M6.5.4: Security Hardening Implementation** — Architecture & contracts approved in `ADR-016` and `research/architecture/m6-route-data-and-mutations-specification.md`; next implementation step is M6.5.2 (CSRF enforcement & reverse-proxy origin resolution).
