# FrankenKit

An independent, ESM-only React 19 + Vite 8 framework with deterministic file-based routing, out-of-band route type generation, opt-in streaming SSR, co-located route loaders and actions, standalone API routes, composable middleware, and a hardened Web Fetch runtime.

## Features

- **Vite 8 + Rolldown**: Fast development HMR (`frankenkit dev`) and production bundling (`frankenkit build`).
- **Project Scaffolding (`create-frankenkit` / `frankenkit create`)**: Scaffold client-rendered SPA apps (`create-frankenkit my-app`) or streaming SSR apps (`create-frankenkit my-app --ssr`). _(Packages are not yet published to npm; see [Development Workflow](docs/development-workflow.md) for local tarball installation outside this monorepo.)_
- **File-Based Routing & Typegen**: Deterministic specificity-ranked routing (`@frankenkit/router`) with layouts, dynamic (`[id]`) and catch-all (`[...slug]`) segments, `_error` / `_not-found` boundaries, typed `validateSearch` / `useSearch()`, and `.frankenkit/types/` generation (`frankenkit typegen`).
- **Opt-In Streaming SSR (`ssr: true`)**:
  - React 19 `renderToPipeableStream()` + `hydrateRoot()` (`@frankenkit/react`) preserving browser history and URL hash fragments.
  - Web Fetch `Request` / `Response` handler & `AsyncLocalStorage` `RequestContext` (`@frankenkit/server`).
  - Vite 8 `RunnableDevEnvironment` dev SSR with CSS FOUC prevention (`@frankenkit/vite`).
  - Hardened Node.js HTTP server (`@frankenkit/node`) & `frankenkit start` with descriptor-based static asset serving and graceful/forced shutdown.
- **Route Data, Mutations & API/Middleware Pipeline**:
  - Parallel ancestor + leaf `loader` execution during SSR and client navigations (`${base}__frankenkit/data`) with `useLoaderData()` / `useRouteLoaderData()` and JSON serializability validation.
  - Native and enhanced `action` mutations with `<Form>`, `useSubmit()`, `useActionData()`, `useNavigation()`, and automatic active-tree loader revalidation.
  - Co-located `route.ts` / `route.js` HTTP endpoints (`GET`, `HEAD` fallback, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `405` + `Allow`) and directory-scoped `_middleware.ts` / `_middleware.js` with globally extensible `FrankenKitAppLocals`.
  - AST-based client route stripping (`frankenkit:route-strip` removing `loader` and `action` exports) and compile-time boundary guards (`frankenkit/server-only`, `frankenkit/client-only`, `*.server.*`, `*.client.*`, `route.*`/`_middleware.*` isolation, and client `process.env.*` rejection in favor of `import.meta.env.VITE_*`).
- **Security Hardening**:
  - Strict fail-closed CSRF protection (with statically validated `export const csrf = false` opt-out for non-cookie API endpoints), explicit `security.origin` and opt-in `trustProxy` origin resolution, `maxBodyBytes` request size limits (`413`), and production `500–599` error sanitization.

## Maturity & Limitations

FrankenKit has completed milestones M0–M8 (including Windows CI portability, performance benchmarks, third-party React compatibility verification, Docker SSR verification, and npm packaging with an OIDC release workflow) and is **pre-beta** (not yet 1.0 or publicly published to npm). Fetcher-style `<Form navigate={false}>` and M9 features (RPC, SSG, RSC, and non-Node adapters) are not yet implemented.

## Quick Start (Within Monorepo)

```bash
pnpm install
pnpm build
pnpm --filter frankenkit-example-ssr dev
```

## Documentation

- [Vision & Engineering Principles](docs/vision.md) — Product direction, framework inspirations, and explicit non-goals.
- [Project Status](docs/project-status.md) — Current capabilities, test/CI status, and known limitations.
- [SSR Guide](docs/ssr.md) — Complete walkthrough, configuration reference, rendering/document APIs, API routes & middleware, boundaries, deployment, and troubleshooting.
- [Implementation Roadmap](docs/roadmap.md) — Completed M1–M8 milestones and M9 roadmap.
- [Architecture Principles](docs/architecture-principles.md) & [Development Workflow](docs/development-workflow.md)
- [Framework Comparison](docs/architecture/framework-comparison.md), [Post-Implementation Audit](docs/audits/post-implementation-audit.md), & [Checklist Evaluation](docs/audits/checklist-evaluation.md)

## Examples

- [`examples/basic`](examples/basic) — Client-rendered FrankenKit application (`ssr: false`).
- [`examples/ssr`](examples/ssr) — Opt-in streaming SSR + hydration FrankenKit application (`ssr: true`).

## Workspace Verification

```bash
pnpm build
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm test:e2e
```

## Contributing & License

- [Contributing Guide](CONTRIBUTING.md) — Prerequisites, setup, verification commands, and PR expectations.
- [Security Policy](SECURITY.md) — Private vulnerability reporting and pre-1.0 support policy.
- [Code of Conduct](CODE_OF_CONDUCT.md) — Contributor Covenant v2.1.
- [Changelog](CHANGELOG.md) — Pre-1.0 (`0.1.0`) release history and known limitations.
- [MIT License](LICENSE)
