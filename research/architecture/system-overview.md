# Cairn System Overview

## 1. Vision & Architectural Principles

**Cairn** is an independent, modular, full-stack React framework built on web standards, React 19, and Vite 8.

### Core Principles
1. **Web Standards First**: The server runtime operates on standard Web Fetch `Request` and `Response` objects (`Headers`, `URL`, `ReadableStream`, `FormData`), decoupling Cairn from Node-specific HTTP APIs.
2. **Proven Infrastructure, Focused Ownership**: Reuse Vite 8 (`Environment API` + `Rolldown`) and React 19 (`react-dom/server`, `react-dom/static`, `react-dom/client`). Own the routing, data-loading, RPC, typegen, and boundary-enforcement layers.
3. **Explicit Module Boundaries**: Server-only code (`loader`, `action`, `defineServerFn`, `cairn/server-only`) must never leak into client bundles—enforced at build time.
4. **Stable APIs Only for MVP**: Built strictly on stable React 19.3.0 APIs (`renderToReadableStream`, `renderToPipeableStream`, `prerender`, `hydrateRoot`). Experimental/meta-framework RSC (`react-server-dom-*`) is deferred.
5. **Zero-Pollution DX**: Generated types live in `.cairn/types/` rather than `src/`.

## 2. High-Level System Architecture

```mermaid
flowchart TB
  subgraph Dev["Development (Vite 8 DevServer)"]
    VClient["Client DevEnvironment\n(EnvironmentModuleGraph + React Refresh)"]
    VSSR["SSR RunnableDevEnvironment\n(createServerModuleRunner + ModuleRunner)"]
    VPlugin["@cairn/vite Plugin\n(Virtual Manifests, AST Boundary Transform, Typegen Watcher)"]
  end

  subgraph Core["Cairn Core Runtime"]
    Router["@cairn/router\n(File Route Scanner, Tree Matcher, Nested Outlets)"]
    Server["@cairn/server\n(Fetch Handler, Loaders/Actions, defineServerFn RPC, AsyncLocalStorage)"]
    ReactShell["@cairn/react\n(Streaming SSR, prerender SSG, hydrateRoot)"]
  end

  subgraph Adapters["Deployment Adapters"]
    Node["@cairn/node\n(node:http <-> Web Fetch Bridge + Static Assets)"]
    Edge["Future Adapters\n(Cloudflare, Bun, Vercel, etc.)"]
  end

  VPlugin --> VClient
  VPlugin --> VSSR
  VSSR --> Server
  Server --> Router
  Server --> ReactShell
  Node --> Server
  Edge --> Server
```

## 3. Proposed Initial Repository Structure

```text
cairn/
├── package.json                  # Workspace root (pnpm workspaces)
├── pnpm-workspace.yaml
├── tsconfig.base.json            # Shared strict TS config (composite, isolatedDeclarations)
├── packages/
│   ├── cairn-core/               # @cairn/core: shared types, error classes, serializer, invariants
│   ├── cairn-router/             # @cairn/router: route scanner, matcher, client/server router, <Link>, <Outlet>
│   ├── cairn-react/              # @cairn/react: SSR/SSG entrypoints, <CairnApp>, <Scripts>, <Meta>, <Links>
│   ├── cairn-server/             # @cairn/server: Fetch request handler, loader/action runner, defineServerFn, ALS context
│   ├── cairn-vite/               # @cairn/vite: Vite 8 Environment API plugin, AST transforms, virtual modules, typegen
│   ├── cairn-node/               # @cairn/node: Node HTTP server adapter + static file serving
│   ├── cairn-cli/                # @cairn/cli: `cairn dev`, `cairn build`, `cairn start`, `cairn typegen`
│   └── create-cairn/             # Project scaffolding CLI & starter templates
├── examples/
│   └── basic/                    # Minimal full-stack example app for E2E & integration testing
├── research/                     # Milestone 0 architecture & research deliverables
└── references/                   # Read-only reference frameworks
```

## 4. MVP Feature Boundary

### Included in MVP (Milestone 1–3)
- **File-based routing** (`app/routes/`): static, dynamic (`[id]`), catch-all (`[...slug]`), optional (`[[lang]]`), route groups (`(auth)`), nested `_layout.tsx`, and API routes (`route.ts` / HTTP method exports).
- **Out-of-band Typegen** (`.cairn/types/`): typed `LoaderArgs`, `ActionArgs`, `RouteProps`, and typed `href()`/`<Link to=...>`.
- **Streaming SSR & Hydration**: `renderToReadableStream` / `renderToPipeableStream` + `hydrateRoot` with `Suspense` boundaries and structured hydration payload serialization.
- **Per-route SSG / Prerendering**: `export const prerender = true` using React 19 `prerender()` from `react-dom/static`.
- **Data & Mutations**: Route `loader` + `action` with automatic post-action revalidation, plus standalone `defineServerFn` RPC with schema validation and Origin/CSRF checks.
- **Module Boundary Enforcement**: Build-time AST stripping of server exports from client bundles + `cairn/server-only` & `cairn/client-only` virtual import guards.
- **Vite 8 Dev & Build**: Isolated `client` and `ssr` `DevEnvironment`s, React Fast Refresh HMR, and `builder.buildApp()` production builds via Rolldown.
- **Node.js Adapter & CLI**: `@cairn/node` production server + `cairn dev`, `cairn build`, `cairn start`, `cairn typegen`.

### Explicitly Deferred (Post-MVP)
- **React Server Components (RSC / Flight)**: Deferred until `react-server-dom-*` stabilizes beyond meta-framework-internal status.
- **Non-Node Adapters**: Cloudflare Workers, Bun, Deno, and Vercel adapters (architecture supports them from day one via Fetch `Request`/`Response`).
- **Image/Font Optimization Pipelines**: Asset hashing is handled by Vite; responsive image transformation is post-MVP.
- **Incremental Static Regeneration (ISR) / Partial Prerendering (PPR)**: Deferred to Phase 4+.

## 5. Phased Implementation Roadmap

1. **Phase 1 — Foundation & Monorepo Setup**: Workspace config, `tsconfig.base.json`, `@cairn/core` (types, serializer, invariants), `@cairn/router` (scanner, matcher, route tree).
2. **Phase 2 — Vite 8 Plugin & Typegen**: `@cairn/vite` (Environment API `client`/`ssr` config, virtual modules, AST boundary transform, `.cairn/types/` generator) + `@cairn/cli` (`dev`, `typegen`).
3. **Phase 3 — Server Runtime, SSR & Hydration**: `@cairn/server` (Fetch handler, `AsyncLocalStorage`, `loader`/`action` runner, `defineServerFn` RPC), `@cairn/react` (`renderToReadableStream`, `hydrateRoot`, `<Scripts>`, `<Outlet>`), `@cairn/node`.
4. **Phase 4 — Production Build, SSG & Hardening**: `builder.buildApp()` production pipeline, `prerender` SSG pass, `cairn build` / `cairn start`, CSRF/security hardening, E2E test suite in `examples/basic`.
5. **Phase 5 — Ecosystem & Adapters (Post-MVP)**: Cloudflare/Bun/Deno adapters, middleware plugins, optional RSC exploration.

## 6. Unresolved Technical Questions

1. **Vite 8 Environment API Stability**: `applyToEnvironment` and `createBuilder` are marked `@experimental` in Vite `8.5.0-beta.0` (`references/vite/packages/vite/src/node/plugin.ts:248`, `build.ts:1998`). What is the exact Vite 8.x GA target version to pin?
2. **Hydration Payload Serializer**: Should Cairn adopt `devalue` (small, battle-tested, synchronous) or a streaming serializer (like `turbo-stream` / `seroval`) to support deferred `Promise` streaming in `loader`s?
3. **AST Transform Engine**: Should `@cairn/vite` use Babel (`@babel/core` + `deadCodeElimination`, ~proven in `react-router-dev`) or `oxc-parser` + `magic-string` (faster, zero-Babel)?
4. **CSS FOUC Prevention in Dev**: In Vite dev mode, SSR responses need `<link>` tags for CSS imported by matched route modules (`EnvironmentModuleGraph`) before client JS loads—how should `@cairn/vite` collect dev CSS dependencies cleanly?
5. **Route Convention Syntax**: Confirm bracket syntax (`[id].tsx`, `[...slug].tsx`, `_layout.tsx`) vs dot/dollar syntax (`$id.tsx`, `posts.$id.tsx`).
