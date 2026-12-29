# Cairn

An independent, ESM-only React 19 + Vite 8 framework with deterministic file-based routing, out-of-band route type generation, opt-in streaming SSR, and a Web Fetch runtime.

## Features

- **Vite 8 + Rolldown**: Fast development HMR (`cairn dev`) and production bundling (`cairn build`).
- **File-Based Routing & Typegen**: Deterministic specificity-ranked routing (`@cairn/router`) with `.cairn/types/` generation (`cairn typegen`).
- **Opt-In Streaming SSR (`ssr: true`)**:
  - React 19 `renderToPipeableStream()` + `hydrateRoot()` (`@cairn/react`).
  - Web Fetch `Request` / `Response` handler & `AsyncLocalStorage` `RequestContext` (`@cairn/server`).
  - Vite 8 `RunnableDevEnvironment` dev SSR with CSS FOUC prevention (`@cairn/vite`).
  - Production Node.js HTTP server & `cairn start` (`@cairn/node`).
  - Compile-time module boundary guards (`cairn/server-only`, `cairn/client-only`, `*.server.*`, `*.client.*`).

## Documentation

- [Vision & Engineering Principles](docs/vision.md) — Product direction, framework inspirations, and explicit non-goals.
- [Project Status](docs/project-status.md) — Current capabilities, test/CI status, and known limitations.
- [SSR Guide](docs/ssr.md) — Complete walkthrough, configuration reference, rendering/document APIs, boundaries, deployment, and troubleshooting.
- [Implementation Roadmap](docs/roadmap.md) — Completed M0–M5 milestones and evidence-based M6–M9 roadmap.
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
