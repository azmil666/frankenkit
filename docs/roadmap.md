# Cairn Implementation Roadmap

This roadmap translates the Milestone 0 architectural research and ADRs (`research/decisions/ADR-001` through `ADR-005`) into concrete implementation milestones.

## Guiding Principles

- **Web Standards First**: Universal Fetch `Request` / `Response` server contract.
- **Proven Infrastructure**: Build on Vite 8 (`Environment API` + `Rolldown`) and stable React 19 (`19.3.x`) APIs.
- **Strict Package Boundaries**: Acyclic ESM-only monorepo (`@cairn/core` at the base).
- **Incremental Delivery**: Each milestone has an explicit acceptance gate; do not build future-milestone abstractions prematurely.

---

> [!NOTE]
> **Current Position**: Post-M7 (pre-beta). Milestones M0–M7 are implemented and verified; M8 is the next planned phase and M9 remains deferred.

## M1 — Repository Foundation _(Completed)_

**Goal**: Establish the monorepo, tooling, documentation, initial package boundaries, CLI entrypoint, and minimal React + TypeScript project scaffolding.

**Deliverables**:

- Foundation docs (`docs/roadmap.md`, `docs/development-workflow.md`, `docs/architecture-principles.md`).
- `pnpm` workspace, strict `tsconfig.base.json` (`isolatedDeclarations`, `verbatimModuleSyntax`), ESLint, Prettier, Vitest, and GitHub Actions CI (Node 22 & 24 matrix).
- Initial packages: `@cairn/core`, `@cairn/router`, `@cairn/vite`, `@cairn/cli`, `create-cairn`.
- CLI foundation: `cairn --help`, `cairn --version`, `cairn create`, `cairn dev` (stub).
- Minimal React + TypeScript + Vite 8 example app (`examples/basic`) and verified standalone generation in a clean temporary directory.

**Scaffolding Limitation**: Generated projects reference `@cairn/core`, `@cairn/router`, and `@cairn/vite` at `^0.1.0`, which are not yet published to npm. See `docs/development-workflow.md` for the temporary local package installation workflow.

**Acceptance Gate**: Clean `pnpm install`, `pnpm typecheck`, `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm test`, and standalone project generation + install + build in a clean temp directory.

---

## M2 — Development Engine, Vite Integration, `cairn dev`, HMR & Configuration Loading _(Completed)_

**Goal**: Implement the Vite 8 development engine in `@cairn/vite`, configuration loading, `cairn dev`, and React Fast Refresh HMR.

**Deliverables**:

- Configuration loader for `cairn.config.ts` with validation and defaults.
- `@cairn/vite` development server orchestration (`client` and `ssr` environments isolated behind internal wrappers).
- Working `cairn dev` CLI command backed by Vite 8 DevServer and HMR.

---

## M3 — File-Based Routing & Typegen _(Completed)_

**Goal**: Implement client-side file-based routing in `@cairn/router`, Vite virtual-module integration in `@cairn/vite`, and out-of-band TypeScript type generation in `.cairn/types/`.

**Deliverables**:

- `@cairn/router/scanner` for `app/routes/` (`index.tsx`, `[param].tsx`, `[...slug].tsx`, `(group)`, `_layout.tsx`, `_error.tsx`, `_not-found.tsx`, ignoring non-special `_`-prefixed helpers).
- Deterministic specificity-ranked URL matcher (`matchRoutes`) with segment decoding, trailing-slash normalization, and scan-time conflict detection.
- Client router runtime (`<CairnRouter>`, `<Outlet>`, `<Link>`, `useParams`, `useLocation`, `useNavigate`, `href`) with layout persistence across sibling navigations.
- `@cairn/vite` `virtual:cairn/routes` manifest + HMR invalidation on route file changes without full server restarts.
- Out-of-band `.cairn/types/` generator (`routes.d.ts` module augmentation and per-route `+types/<basename>.d.ts`) with diff-only writes, stale-file pruning, and `cairn typegen [--root <dir>]` CLI command.
- _(Explicitly deferred: `route.ts` server endpoints, `loader`/`action`, and SSR/hydration belong to M5; production build AST stripping belongs to M4.)_

---

## M4 — Production Build _(Completed)_

**Goal**: Implement the client production build pipeline, configuration options, and `cairn build` CLI command using Vite 8 + Rolldown.

**Deliverables**:

- `@cairn/core`: `base` and `build` (`sourcemap`, `minify`, `emptyOutDir`, `manifest`) configuration and validation.
- `@cairn/vite`: `buildProject()` wrapper over Vite 8 `build()`, `buildStart` route validation + `.cairn/types/` generation, lazy route code splitting via `virtual:cairn/routes`, CSS and static asset bundling.
- `@cairn/cli`: `cairn build` command (`--root`, `--out-dir`, `--base`, `--mode`, `--sourcemap`, `--no-minify`).
- Template alignment (`create-cairn`, `examples/basic`) and production build + `vite preview` E2E verification.
- _(Explicitly deferred to M5: multi-environment `createBuilder()` SSR builds, server-export AST stripping, `defineServerFn` transforms, and `cairn/server-only` guards.)_

---

## M5 — SSR & Hydration _(Completed)_

**Goal**: Implement opt-in Server-Side Rendering (`ssr: true`), client hydration, Web Fetch request runtime, and Node production serving using stable React 19 APIs (`renderToPipeableStream`, `hydrateRoot`).

**Deliverables**:

- **Phase 5.1**: `@cairn/core` `ssr` config flag (default `false`), `@cairn/router` `base` parity, and `@cairn/server` (`createCairnHandler`, `AsyncLocalStorage` `RequestContext`, `redirect`, 404/500 responses).
- **Phase 5.2**: `@cairn/react` (`@cairn/react/server` `renderCairnToStream` + document shell `<Links />`/`<Scripts />`, XSS-safe `#__CAIRN_DATA__`, and `@cairn/react/client` `hydrateCairn` preloading initial lazy chunks before `hydrateRoot`).
- **Phase 5.3**: `@cairn/vite` `cairn/server-only` & `cairn/client-only` virtual boundary guards and `createBuilder()` (`client` -> `ssr`) behind `buildProject()` when `ssr: true`.
- **Phase 5.4**: `@cairn/vite` dev SSR middleware (`RunnableDevEnvironment`), CSS FOUC prevention via `EnvironmentModuleGraph`, and dual-environment route invalidation.
- **Phase 5.5**: `@cairn/node` (`node:http` Fetch bridge, static asset serving, `SIGINT`/`SIGTERM` shutdown), `cairn start` CLI command.
- **Phase 5.6**: SSR documentation (`docs/ssr.md`, `README.md`), standalone SSR example (`examples/ssr`), and E2E hydration verification.
- _(Explicitly deferred after the M5 SSR foundation: `loader`/`action` + AST export stripping, `defineServerFn` 3-way RPC transform, per-route SSG `prerender`, middleware ecosystem, and non-Node deployment adapters.)_

---

## Future Milestones (Derived from the Post-Implementation Audit)

> [!NOTE]
> The roadmap below replaces speculative post-M5 phases with an evidence-based sequence grounded in `docs/audits/post-implementation-audit.md` and `docs/audits/checklist-evaluation.md`.

---

## M6 — Route Data Loading, Mutations, AST Stripping & Security Hardening _(Completed)_

- **Objective**: Enable routes to load server data, handle form/POST mutations with progressive enhancement, safely co-locate `loader`/`action` exports inside route files without leaking server code into client bundles, and enforce baseline HTTP security defaults.
- **Scope**:
  - **M6.1** _(Done)_: Core `LoaderArgs`/`ActionArgs`, `SearchValidator`, `CairnHydrationData` extension, and `.cairn/types/` `loaderData`/`search`/`actionData` inference (`@cairn/core`, `@cairn/router`, `@cairn/react`).
  - **M6.2** _(Done)_: AST route-module stripping (`loader`/`action` + iterative unused-binding/import pruning via Vite `this.parse`, custom lexical-scope AST walker, and `applyRemovalsWithMap()`) & boundary integration (`@cairn/vite`).
  - **M6.3** _(Done)_: Parallel `loader` execution in `createCairnHandler()`, SSR hydration with browser-history preservation, `useLoaderData()`/`useSearch()`, `${base}__cairn/data` client navigation, and shared `assertJsonSerializable()` validation (`@cairn/core`, `@cairn/server`, `@cairn/react`, `@cairn/router`, `@cairn/vite`).
  - **M6.4** _(Done)_: `action` execution (`POST`/`PUT`/`PATCH`/`DELETE`), `<Form>` progressive enhancement, `useSubmit()`, `useActionData()`, `useNavigation()`, parallel active-tree revalidation, and `dev-ssr.ts` streaming body forwarding (`@cairn/server`, `@cairn/router`, `@cairn/react`, `@cairn/vite`).
  - **M6.5** _(Done)_:
    - **M6.5.1** _(Done)_: Security architecture, `CairnConfig.security` contract, `ADR-016`, and spec alignment.
    - **M6.5.2** _(Done)_: Strict CSRF (`Origin`/`Referer`/`Sec-Fetch-Site`) & reverse-proxy `origin`/`trustProxy` enforcement (`@cairn/core`, `@cairn/server`, `@cairn/node`, `@cairn/vite`).
    - **M6.5.3** _(Done)_: Streaming `maxBodyBytes` (`1 MiB` default, `400` on invalid `Content-Length`, `413` on oversized bodies) enforcement (`@cairn/node`, `@cairn/vite`, `@cairn/server`).
    - **M6.5.4** _(Done)_: Production `500–599` error sanitization (preserving valid 5xx `CairnError.statusCode` across native and `__cairn/data` responses) and security Playwright E2E suite (`e2e/security.spec.ts`).
- **Architecture & ADRs**: `research/architecture/m6-route-data-and-mutations-specification.md`, `research/architecture/m6-server-client-module-transformation.md`, `ADR-012`, `ADR-013`, `ADR-014`, `ADR-015`, `ADR-016`.
- **Explicitly Deferred**: Fetcher-style non-navigating `<Form navigate={false}>`, `defineServerFn` RPC, API `route.ts` endpoints, SSG, and RSC.

---

## M7 — API Routes, Request Middleware & Production Hardening _(Completed)_

- **Objective**: Support standalone HTTP endpoints and composable request middleware while hardening static serving, scaffolding, and environment-variable separation.
- **User Problem**: Applications need JSON/webhook endpoints, auth/session middleware, SSR project scaffolding, and stricter filesystem/env boundaries.
- **Scope**:
  - **M7.1** _(Done)_: `route.ts`/`route.js` and `_middleware.ts`/`_middleware.js` discovery, `CAIRN_ROUTE_CONFLICT`/`CAIRN_INVALID_ROUTE` diagnostics, `.cairn/types/` API route typegen (`Route.ApiArgs`/`Route.ApiHandler`), and global `CairnAppLocals` augmentation on `@cairn/router`.
  - **M7.2** _(Done)_: `virtual:cairn/server-routes` lazy server module isolation, `CAIRN_SSR_REQUIRED` on `ssr: false` with server routes, `CAIRN_BOUNDARY_VIOLATION` on client imports of `route.*`/`_middleware.*` and `process.env.*` (excluding `NODE_ENV`), and static `CAIRN_INVALID_ROUTE_CONFIG` validation for `export const csrf = false`.
  - **M7.3** _(Done)_: `createCairnHandler()` API dispatch (`GET`, `HEAD` fallback, automatic `OPTIONS` `204` + `Allow`, explicit `OPTIONS`, `405` + `Allow`, `build.render`-optional, no-renderer `404` fallback), root-to-leaf `_middleware.ts` execution once per HTTP request (across SSR, API routes, and `__cairn/data`), `next()` Promise lifecycle + `CAIRN_MIDDLEWARE_ERROR` on duplicate calls, and production 5xx sanitization for middleware-returned responses.
  - **M7.4** _(Done)_: `@cairn/node` descriptor-based `open()` + `handle.stat()` + `createReadStream({ autoClose: false })` static serving, `shutdownTimeoutMs` validation, `server.close()`-awaited shutdown with `EventEmitter`-tracked upgraded-socket cleanup, `VITE_*` vs. server-only `process.env` separation, and `create-cairn --ssr` / `cairn create --ssr` SSR scaffolding.
- **Architecture & ADRs**: `research/architecture/m7-api-routes-and-middleware-specification.md`, `research/architecture/m7-production-hardening-and-environment-specification.md`, `ADR-017`, `ADR-018`.
- **Dependencies**: M6 (`@cairn/server`, `@cairn/router`, `@cairn/vite`, `@cairn/node`).
- **Acceptance Criteria**: API routes and middleware execute in dev SSR and `@cairn/node`; security tests cover untrusted input, env separation, and shutdown under load.
- **Explicit Non-Goals**: Hosting-provider-specific plugins, CORS headers, or built-in ORM/database adapters.

---

## M8 — Performance Benchmarking, Bundle Diagnostics & Ecosystem Compatibility _(Complete)_

- **Objective**: Measure Cairn against reference frameworks with reproducible benchmarks and verify React ecosystem, cross-platform CI compatibility, and npm package publishing.
- **User Problem**: Performance claims, bundle efficiency, Windows compatibility, and published package distribution are currently unmeasured or unverified.
- **Scope**:
  - **M8.1 (Complete)**: Windows portability fixes and `windows-latest` CI verification.
  - **M8.2 (Complete)**: Route-level bundle size reporting and dependency diagnostics in `cairn build` (`--diagnostics`, `--diagnostics-json`, `buildProject({ diagnostics: true })`).
  - **M8.3 (Complete)**: Automated 4-framework parity benchmark suite (`benchmarks/`), CI bundle-budget gate (`pnpm bench:budgets`), and published baseline (`docs/benchmarks/m8-baseline.{json,md}`).
  - **M8.4 (Complete)**: Third-party React library compatibility smoke tests (`compat/`, `e2e/compat.spec.ts`, `docs/react-compatibility.md`) covering `zustand`, `@radix-ui/react-dialog`, `@tanstack/react-query`, `react-hook-form`, `lucide-react`, CSS Modules, and `clsx`.
  - **M8.5 (Complete)**: Multi-stage `node:22-slim` Docker SSR deployment (`docker/ssr.Dockerfile`, `.dockerignore`, `docker/verify.mjs`, `docs/docker.md`, and Ubuntu CI `docker` job).
  - **M8.6 (Complete — Release-Ready, Unpublished)**: Coordinated npm metadata across all 8 packages, reproducible tarball & standalone SPA/SSR consumer verification (`pnpm verify:packages`), OIDC trusted-publishing workflow (`.github/workflows/release.yml`), and `docs/publishing.md` (actual public npm publication awaits maintainer tag/trigger).
- **Dependencies**: M6–M7.
- **Acceptance Criteria**: Reproducible benchmark results published in `docs/`; CI runs bundle-budget checks, third-party library smoke tests, and Windows verification; packages publish cleanly.
- **Explicit Non-Goals**: Speculative AI optimization rewrites or silent rendering-mode mutations.

---

## M9 — Optional / Deferred Exploration (RPC, SSG, Selective Hydration, Non-Node Adapters)

- **Objective**: Evaluate `defineServerFn` server-function RPC, per-route static prerendering (`prerender`), selective/island hydration, non-Node Fetch adapters (Cloudflare Workers, Bun, Deno), and React Server Components only after M6–M8 stabilize.
