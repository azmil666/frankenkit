# Cairn Implementation Roadmap

This roadmap translates the Milestone 0 architectural research and ADRs (`research/decisions/ADR-001` through `ADR-005`) into concrete implementation milestones.

## Guiding Principles

- **Web Standards First**: Universal Fetch `Request` / `Response` server contract.
- **Proven Infrastructure**: Build on Vite 8 (`Environment API` + `Rolldown`) and stable React 19 (`19.3.x`) APIs.
- **Strict Package Boundaries**: Acyclic ESM-only monorepo (`@cairn/core` at the base).
- **Incremental Delivery**: Each milestone has an explicit acceptance gate; do not build future-milestone abstractions prematurely.

---

## M1.0 — Repository Foundation (Current)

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

## M2 — Development Engine, Vite Integration, `cairn dev`, HMR & Configuration Loading

**Goal**: Implement the Vite 8 development engine in `@cairn/vite`, configuration loading, `cairn dev`, and React Fast Refresh HMR.

**Deliverables**:

- Configuration loader for `cairn.config.ts` with validation and defaults.
- `@cairn/vite` development server orchestration (`client` and `ssr` environments isolated behind internal wrappers).
- Working `cairn dev` CLI command backed by Vite 8 DevServer and HMR.

---

## M3 — File-Based Routing & Typegen

**Goal**: Implement client-side file-based routing in `@cairn/router`, Vite virtual-module integration in `@cairn/vite`, and out-of-band TypeScript type generation in `.cairn/types/`.

**Deliverables**:

- `@cairn/router/scanner` for `app/routes/` (`index.tsx`, `[param].tsx`, `[...slug].tsx`, `(group)`, `_layout.tsx`, `_error.tsx`, `_not-found.tsx`, ignoring non-special `_`-prefixed helpers).
- Deterministic specificity-ranked URL matcher (`matchRoutes`) with segment decoding, trailing-slash normalization, and scan-time conflict detection.
- Client router runtime (`<CairnRouter>`, `<Outlet>`, `<Link>`, `useParams`, `useLocation`, `useNavigate`, `href`) with layout persistence across sibling navigations.
- `@cairn/vite` `virtual:cairn/routes` manifest + HMR invalidation on route file changes without full server restarts.
- Out-of-band `.cairn/types/` generator (`routes.d.ts` module augmentation and per-route `+types/<basename>.d.ts`) with diff-only writes, stale-file pruning, and `cairn typegen [--root <dir>]` CLI command.
- _(Explicitly deferred: `route.ts` server endpoints, `loader`/`action`, and SSR/hydration belong to M5; production build AST stripping belongs to M4.)_

---

## M4 — Production Build

**Goal**: Implement the client production build pipeline, configuration options, and `cairn build` CLI command using Vite 8 + Rolldown.

**Deliverables**:

- `@cairn/core`: `base` and `build` (`sourcemap`, `minify`, `emptyOutDir`, `manifest`) configuration and validation.
- `@cairn/vite`: `buildProject()` wrapper over Vite 8 `build()`, `buildStart` route validation + `.cairn/types/` generation, lazy route code splitting via `virtual:cairn/routes`, CSS and static asset bundling.
- `@cairn/cli`: `cairn build` command (`--root`, `--out-dir`, `--base`, `--mode`, `--sourcemap`, `--no-minify`).
- Template alignment (`create-cairn`, `examples/basic`) and production build + `vite preview` E2E verification.
- _(Explicitly deferred to M5: multi-environment `createBuilder()` SSR builds, server-export AST stripping, `defineServerFn` transforms, and `cairn/server-only` guards.)_

---

## M5 — SSR & Hydration

**Goal**: Implement `@cairn/server`, `@cairn/react`, `@cairn/node`, multi-environment SSR builds, per-route SSG, and `cairn start` using stable React 19 APIs.

**Deliverables**:

- Multi-environment `createBuilder()` / `builder.buildApp()` (`client` -> `ssr`) and AST boundary transforms (`loader`/`action` stripping, 3-way `defineServerFn`, `cairn/server-only` & `cairn/client-only` guards).
- `@cairn/server`: Fetch `Request`/`Response` handler, `loader`/`action` execution, `defineServerFn` RPC dispatcher, `AsyncLocalStorage` context, CSRF/Origin validation.
- `@cairn/react`: `renderToReadableStream` / `renderToPipeableStream` SSR, `hydrateRoot` client hydration, `<Scripts />`, `<Meta />`, `<Links />`, structured hydration payload serializer.
- Per-route SSG via `export const prerender = true` using `react-dom/static` `prerender()`.
- `@cairn/node` (`node:http` to Web Fetch bridge + static asset serving), `cairn start`, and E2E verification on `examples/basic`.

---

## Post-MVP (Phase 5+)

- Non-Node deployment adapters (Cloudflare Workers, Bun, Deno, Vercel).
- Middleware ecosystem and optional React Server Components (RSC) exploration once `react-server-dom-*` stabilizes.
