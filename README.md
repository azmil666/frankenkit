# Cairn

An independent, ESM-only React 19 + Vite 8 framework with deterministic file-based routing, out-of-band route type generation, opt-in streaming SSR, co-located route loaders and actions, standalone API routes, composable middleware, and a hardened Web Fetch runtime.

## Features

- **Vite 8 + Rolldown**: Fast development HMR (`cairn dev`) and production bundling (`cairn build`).
- **Project Scaffolding (`create-cairn` / `cairn create`)**: Scaffold client-rendered SPA apps (`create-cairn my-app`) or streaming SSR apps (`create-cairn my-app --ssr`). _(Packages are not yet published to npm; see [Development Workflow](docs/development-workflow.md) for local tarball installation outside this monorepo.)_
- **File-Based Routing & Typegen**: Deterministic specificity-ranked routing (`@cairn/router`) with layouts, dynamic (`[id]`) and catch-all (`[...slug]`) segments, `_error` / `_not-found` boundaries, typed `validateSearch` / `useSearch()`, and `.cairn/types/` generation (`cairn typegen`).
- **Opt-In Streaming SSR (`ssr: true`)**:
  - React 19 `renderToPipeableStream()` + `hydrateRoot()` (`@cairn/react`) preserving browser history and URL hash fragments.
  - Web Fetch `Request` / `Response` handler & `AsyncLocalStorage` `RequestContext` (`@cairn/server`).
  - Vite 8 `RunnableDevEnvironment` dev SSR with CSS FOUC prevention (`@cairn/vite`).
  - Hardened Node.js HTTP server (`@cairn/node`) & `cairn start` with descriptor-based static asset serving and graceful/forced shutdown.
- **Route Data, Mutations & API/Middleware Pipeline**:
  - Parallel ancestor + leaf `loader` execution during SSR and client navigations (`${base}__cairn/data`) with `useLoaderData()` / `useRouteLoaderData()` and JSON serializability validation.
  - Native and enhanced `action` mutations with `<Form>`, `useSubmit()`, `useActionData()`, `useNavigation()`, and automatic active-tree loader revalidation.
  - Co-located `route.ts` / `route.js` HTTP endpoints (`GET`, `HEAD` fallback, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `405` + `Allow`) and directory-scoped `_middleware.ts` / `_middleware.js` with globally extensible `CairnAppLocals`.
  - AST-based client route stripping (`cairn:route-strip` removing `loader` and `action` exports) and compile-time boundary guards (`cairn/server-only`, `cairn/client-only`, `*.server.*`, `*.client.*`, `route.*`/`_middleware.*` isolation, and client `process.env.*` rejection in favor of `import.meta.env.VITE_*`).
- **Security Hardening**:
  - Strict fail-closed CSRF protection (with statically validated `export const csrf = false` opt-out for non-cookie API endpoints), explicit `security.origin` and opt-in `trustProxy` origin resolution, `maxBodyBytes` request size limits (`413`), and production `500–599` error sanitization.

## Maturity & Limitations

Cairn has completed milestones M0–M7 and is **pre-beta** (not yet 1.0 or published to npm). Fetcher-style `<Form navigate={false}>`, performance benchmarks, Windows CI, npm publishing (M8), and RPC/SSG/RSC/non-Node adapters (M9) are not yet implemented.

## Quick Start (Within Monorepo)

```bash
pnpm install
pnpm build
pnpm --filter cairn-example-ssr dev
```

## Documentation

- [Vision & Engineering Principles](docs/vision.md) — Product direction, framework inspirations, and explicit non-goals.
- [Project Status](docs/project-status.md) — Current capabilities, test/CI status, and known limitations.
- [SSR Guide](docs/ssr.md) — Complete walkthrough, configuration reference, rendering/document APIs, API routes & middleware, boundaries, deployment, and troubleshooting.
- [Implementation Roadmap](docs/roadmap.md) — Completed M1–M7 milestones and M8–M9 roadmap (M8 benchmarking & ecosystem compatibility next).
- [Architecture Principles](docs/architecture-principles.md) & [Development Workflow](docs/development-workflow.md)
- [Framework Comparison](docs/architecture/framework-comparison.md), [Post-Implementation Audit](docs/audits/post-implementation-audit.md), & [Checklist Evaluation](docs/audits/checklist-evaluation.md)

## Examples

- [`examples/basic`](examples/basic) — Client-rendered Cairn application (`ssr: false`).
- [`examples/ssr`](examples/ssr) — Opt-in streaming SSR + hydration Cairn application (`ssr: true`).

## Workspace Verification

```bash
pnpm build
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm test:e2e
```
