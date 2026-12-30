# Cairn

An independent, ESM-only React 19 + Vite 8 framework with deterministic file-based routing, out-of-band route type generation, opt-in streaming SSR, co-located route loaders and actions, and a hardened Web Fetch runtime.

## Features

- **Vite 8 + Rolldown**: Fast development HMR (`cairn dev`) and production bundling (`cairn build`).
- **File-Based Routing & Typegen**: Deterministic specificity-ranked routing (`@cairn/router`) with layouts, dynamic (`[id]`) and catch-all (`[...slug]`) segments, `_error` / `_not-found` boundaries, typed `validateSearch` / `useSearch()`, and `.cairn/types/` generation (`cairn typegen`).
- **Opt-In Streaming SSR (`ssr: true`)**:
  - React 19 `renderToPipeableStream()` + `hydrateRoot()` (`@cairn/react`) preserving browser history and URL hash fragments.
  - Web Fetch `Request` / `Response` handler & `AsyncLocalStorage` `RequestContext` (`@cairn/server`).
  - Vite 8 `RunnableDevEnvironment` dev SSR with CSS FOUC prevention (`@cairn/vite`).
  - Production Node.js HTTP server (`@cairn/node`) & `cairn start`.
- **Route Data, Mutations & Module Boundaries**:
  - Parallel ancestor + leaf `loader` execution during SSR and client navigations (`${base}__cairn/data`) with `useLoaderData()` / `useRouteLoaderData()` and JSON serializability validation.
  - Native and enhanced `action` mutations with `<Form>`, `useSubmit()`, `useActionData()`, `useNavigation()`, and automatic active-tree loader revalidation.
  - AST-based client route stripping (`cairn:route-strip` removing `loader` and `action` exports) and compile-time boundary guards (`cairn/server-only`, `cairn/client-only`, `*.server.*`, `*.client.*`).
- **Security Hardening**:
  - Strict fail-closed CSRF protection, explicit `security.origin` and opt-in `trustProxy` origin resolution, `maxBodyBytes` request size limits (`413`), and production `500–599` error sanitization.

## Documentation

- [Vision & Engineering Principles](docs/vision.md) — Product direction, framework inspirations, and explicit non-goals.
- [Project Status](docs/project-status.md) — Current capabilities, test/CI status, and known limitations.
- [SSR Guide](docs/ssr.md) — Complete walkthrough, configuration reference, rendering/document APIs, boundaries, deployment, and troubleshooting.
- [Implementation Roadmap](docs/roadmap.md) — Completed M1–M6 milestones and M7–M9 roadmap (M7 API routes & middleware next).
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
