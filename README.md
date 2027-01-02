# FrankenKit

An independent, ESM-only React 19 + Vite 8 framework with deterministic file-based routing, out-of-band route type generation, opt-in streaming SSR, co-located route loaders and actions, standalone API routes, composable middleware, and a hardened Web Fetch runtime.

[![CI](https://github.com/azmil666/frankenkit/actions/workflows/ci.yml/badge.svg)](https://github.com/azmil666/frankenkit/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@frankenkit/core.svg)](https://www.npmjs.com/package/@frankenkit/core)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.12.0-brightgreen.svg)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![FrankenKit official website homepage showing the Frutiger Aero hero, npm create frankenkit@latest quick-start command, and package architecture summary](docs/assets/frankenkit-website-home.jpg)

## What is FrankenKit?

FrankenKit is a small, inspectable React framework built on Vite 8 and Rolldown. It avoids implicit compiler magic and separates routing, Web Fetch request handling, React rendering, Node.js serving, and Vite integration into eight lockstep-versioned ESM packages (`0.1.0`).

FrankenKit is currently **pre-1.0 (`0.1.0`)**. All eight packages are published on npm. APIs may evolve before `1.0.0`.

## Features

- **Vite 8 + Rolldown:** Fast dev HMR (`frankenkit dev`) and production bundling (`frankenkit build`).
- **Project Scaffolding:** `npm create frankenkit@latest` (or `frankenkit create`) scaffolds client-rendered SPA or opt-in streaming SSR projects.
- **File-Based Routing & Typegen:** Deterministic specificity-ranked routing (`@frankenkit/router`) with nested layouts, dynamic (`[id]`) and catch-all (`[...slug]`) segments, `_error` and `_not-found` boundaries, typed `validateSearch` / `useSearch()`, and `.frankenkit/types/` declarations (`frankenkit typegen`).
- **Opt-In Streaming SSR (`ssr: true`):**
  - React 19 `renderToPipeableStream()` + `hydrateRoot()` (`@frankenkit/react`) preserving browser history and URL hash fragments.
  - Web Fetch `Request` / `Response` handler with `AsyncLocalStorage`-backed `RequestContext` (`@frankenkit/server`).
  - Vite 8 `RunnableDevEnvironment` dev SSR with CSS FOUC prevention, chunk-safe `</head>` injection, and `Set-Cookie` / stream backpressure parity (`@frankenkit/vite`).
  - Production `<Links />` asset resolution across matched layouts, leaf routes, and `_not-found` routes with deduplicated CSS and module preloads.
  - Hardened Node.js HTTP server (`@frankenkit/node`, `frankenkit start`) with descriptor-based static asset serving, weak `ETag` / `304`, configurable `keepAliveTimeoutMs`, and bounded graceful shutdown.
- **Loaders, Actions, API Routes & Middleware:**
  - Parallel ancestor + leaf `loader` execution for SSR and client navigations (`${base}__frankenkit/data`) with `useLoaderData()`, `useRouteLoaderData()`, header/cookie forwarding, and JSON serializability validation.
  - Native and enhanced `action` mutations with `<Form>`, `useSubmit()`, `useActionData()`, `useNavigation()`, and automatic active-tree loader revalidation.
  - Co-located `route.ts` / `route.js` HTTP endpoints (`GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `405` + `Allow`) and directory-scoped `_middleware.ts` / `_middleware.js` with extensible `FrankenKitAppLocals`.
- **Compile-Time Boundaries & Security Defaults:**
  - AST-based client route stripping (`frankenkit:route-strip`) and boundary guards (`frankenkit/server-only`, `frankenkit/client-only`, `*.server.*`, `*.client.*`, `route.*` / `_middleware.*` isolation, computed/global `process.env` and `export *` checks).
  - Source-map redaction for stripped server code and `.map` blocking in production static serving.
  - Fail-closed CSRF validation (with statically validated `export const csrf = false` opt-out), `security.origin` and opt-in `trustProxy`, `maxBodyBytes` (`413`), and production `500–599` error sanitization.

## Quick Start

Requires **Node.js `>=22.12.0`**, **React `^19.3.0`** (and `react-dom` `^19.3.0`), and **Vite `^8.0.0`**.

Create a client-rendered SPA app:

```bash
npm create frankenkit@latest my-app
cd my-app
npm install
npm run dev
```

Create a streaming SSR app:

```bash
npm create frankenkit@latest my-ssr-app -- --ssr
cd my-ssr-app
npm install
npm run dev
```

For production builds:

```bash
npm run build
# SSR apps only:
npm run start
```

## SPA and SSR Modes

| Mode              | Config       | Description                                                                                                                            |
| ----------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| **SPA** (default) | `ssr: false` | Client-rendered Vite 8 app with file-based routing, typed route generation, and static `dist/` output.                                 |
| **Streaming SSR** | `ssr: true`  | React 19 streaming SSR with hydration, route loaders/actions, API routes, directory-scoped middleware, and `@frankenkit/node` serving. |

## Example

From [`examples/ssr/frankenkit.config.ts`](examples/ssr/frankenkit.config.ts):

```ts
import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  routesDir: 'app/routes',
  outDir: 'dist',
  ssr: true,
});
```

From [`examples/ssr/app/routes/users/[id].tsx`](examples/ssr/app/routes/users/[id].tsx):

```tsx
import type { ReactElement } from 'react';
import type { Route } from './+types/[id]';

export default function UserPage({ params }: Route.ComponentProps): ReactElement {
  return (
    <section>
      <span className="frankenkit-pill">Dynamic Route · /users/[id]</span>
      <h1>User Profile</h1>
      <p>
        Loaded dynamic parameter: <strong>{params.id}</strong>
      </p>
    </section>
  );
}
```

![Running FrankenKit SSR example application rendered with React 19 streaming SSR and interactive client-side counter hydration](docs/assets/frankenkit-ssr-example.jpg)

## Architecture & Packages

All eight packages are published in lockstep at `0.1.0`, ESM-only (`"type": "module"`), and MIT-licensed with a strictly acyclic dependency graph:

| Package                                            | Responsibility                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [`@frankenkit/core`](packages/frankenkit-core)     | Config validation, error classes, origin resolution, and JSON serializability helpers (zero Node imports).   |
| [`@frankenkit/router`](packages/frankenkit-router) | Route scanner (`./scanner`), specificity matcher, typegen (`./typegen`), and React router runtime.           |
| [`@frankenkit/server`](packages/frankenkit-server) | Web Fetch `Request`/`Response` handler, loaders/actions, API routes, middleware, CSRF, and `RequestContext`. |
| [`@frankenkit/react`](packages/frankenkit-react)   | Streaming SSR renderer (`./server`), document components, and client hydration (`./client`).                 |
| [`@frankenkit/node`](packages/frankenkit-node)     | Hardened Node.js HTTP server adapter and descriptor-based static asset serving.                              |
| [`@frankenkit/vite`](packages/frankenkit-vite)     | Vite 8 + Rolldown plugin, dev SSR middleware, route stripping, manifest generation, and boundary guards.     |
| [`@frankenkit/cli`](packages/frankenkit-cli)       | `frankenkit` CLI (`create`, `dev`, `build`, `start`, `typegen`).                                             |
| [`create-frankenkit`](packages/create-frankenkit)  | Standalone project scaffolder invoked by `npm create frankenkit@latest`.                                     |

## Deployment

SSR applications target Node.js (`>=22.12.0`) via `frankenkit start` or `startNodeServer()` from `@frankenkit/node`. A verified reference Dockerfile and container check live in [`docker/ssr.Dockerfile`](docker/ssr.Dockerfile) and [`docker/verify.mjs`](docker/verify.mjs); see [Docker Deployment](docs/docker.md) and [SSR Guide](docs/ssr.md).

SPA applications (`ssr: false`) output static assets to `dist/` for any static file host.

## Documentation & Examples

- [SSR Guide](docs/ssr.md) — Walkthrough, config reference, API routes, middleware, boundaries, deployment, and troubleshooting.
- [Docker Deployment](docs/docker.md) — Building and running the SSR container.
- [Publishing & Packaging](docs/publishing.md) — Lockstep releases, verification scripts, and OIDC trusted publishing.
- [Development Workflow](docs/development-workflow.md) & [Architecture Principles](docs/architecture-principles.md)
- [Project Status](docs/project-status.md), [Roadmap](docs/roadmap.md), & [Vision](docs/vision.md)
- [React Compatibility](docs/react-compatibility.md) & [Issue Register](docs/engineering/known-issues-and-remediation.md)
- [`examples/basic`](examples/basic) — Client-rendered SPA example (`ssr: false`).
- [`examples/ssr`](examples/ssr) — Opt-in streaming SSR + hydration example (`ssr: true`).

## Development & Testing (Monorepo)

Requires Node.js `>=22.12.0` and pnpm `>=10.0.0`.

```bash
pnpm install
pnpm build
pnpm --filter frankenkit-example-ssr dev
```

Verification commands:

```bash
pnpm build
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm test:compat
pnpm test:e2e
pnpm bench:budgets
pnpm verify:packages
pnpm verify:npm-consumer
```

## Roadmap & Current Limitations

FrankenKit `0.1.0` has completed core framework milestones M0–M8, the M9 remediation suite (`FK-001`–`FK-030` across SSR assets/hydration, source maps, dev SSR parity, middleware/serialization, docs, router/CLI/Node, and Docker SSR), cross-platform Windows CI verification, and initial npm publication.

Not yet implemented:

- Fetcher-style non-navigating forms (`<Form navigate={false}>` / `useFetcher`).
- Non-Node deployment adapters (e.g., Cloudflare Workers, Deno, Bun).
- React Server Components (RSC), `"use server"` Server Actions, typed RPC, SSG/ISR, and optional route segments (`[[param]]`).

## Contributing & License

- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Changelog](CHANGELOG.md)
- [MIT License](LICENSE)
