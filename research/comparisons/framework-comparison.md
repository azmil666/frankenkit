# Framework Comparison

> **Reference Versions Inspected**
> - **Vite** `8.5.0-beta.0` (`references/vite`, commit `744c1c3`)
> - **React / React DOM** `19.3.0` (`references/react`, commit `599f5cd`)
> - **Next.js** `16.6.0-canary.38` (`references/nextjs`, commit `0bd4bf27`)
> - **React Router** `8.5.5` (`references/react-router`, commit `be57755`)
> - **TanStack Start** `1.170.3` / `@tanstack/start-plugin-core` `1.173.3` (`references/tanstack-start`, commit `7e9e87c`)
> - **Astro** `7.5.3` (`references/astro`, commit `828cedf`)
> - **Remix** `3.5.0` (`references/remix`, commit `28ad6c9`)

## 1. Architectural Matrix

| Dimension | Next.js (`16.6.0-canary.38`) | React Router (`8.5.5`) | TanStack Start (`1.170.3`) | Astro (`7.5.3`) | Remix v3 (`3.5.0`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Build / Bundler Core** | Custom (Turbopack native Rust + Webpack fallback) (`packages/next/src/build/turbopack-build/impl.ts`, `webpack-config.ts`) | Vite (`vite.createBuilder` + `builder.buildApp`, supports Vite 8 Rolldown/Oxc) (`packages/react-router-dev/vite/build.ts`, `vite.ts`) | Vite 8 Environment API (`createViteConfigPlan` with `client` + `ssr` + optional provider env) (`packages/start-plugin-core/src/vite/planning.ts`) | Vite 8 (`^8.4.2`) + Rolldown (`~1.5.0`) multi-environment build (`packages/astro/src/core/build/static-build.ts`) | Runtime-first; minimal `node-hmr` / `bun-hmr` (`packages/node-hmr`) |
| **Dev Server & HMR** | Custom Next Dev Server + Turbopack HMR | Vite `DevEnvironment` + React Refresh + `virtual:react-router/hmr-runtime` | Vite `DevEnvironment` + `RunnableDevEnvironment` | Vite `createVite()` (`appType: 'custom'`) + custom middleware (`packages/astro/src/core/create-vite.ts`) | `node-fetch-server` + `node-hmr` (`packages/node-fetch-server`, `packages/node-hmr`) |
| **Routing Model** | File-based App Router (`app/`) & Pages Router (`pages/`) (`packages/next/src/build/route-discovery.ts`) | Config (`routes.ts`) + optional `flatRoutes` (`packages/react-router-fs-routes/flatRoutes.ts`) | File-based or virtual routes via `router-generator` (`packages/router-generator/src/generator.ts`) | File-based `src/pages/` (`packages/astro/src/core/routing/create-manifest.ts`) | Programmatic `fetch-router` + `route-pattern` (`packages/fetch-router`, `packages/route-pattern`) |
| **Type Generation** | `.next/types/` via `NextTypesPlugin` & `typegen.ts` (`packages/next/src/server/lib/router-utils/typegen.ts`) | `.react-router/types/` (`+routes.ts`, `+types/<route>.ts`) (`packages/react-router-dev/typegen/generate.ts`) | `routeTree.gen.ts` (`FileRoutesByPath` augmentation) (`packages/router-generator/src/template.ts`) | `.astro/types.d.ts` + `content.d.ts` via `astro sync` (`packages/astro/src/core/sync/index.ts`) | TypeScript-native `MiddlewareContext` & `RouteMap` (no codegen) |
| **Rendering Paradigm** | RSC-first (Flight + SSR + PPR + ISR + SSG) (`packages/next/src/server/app-render/app-render.tsx`) | Streaming SSR (`ServerRouter`) + client hydration (`HydratedRouter`) + optional RSC (`packages/react-router/lib/dom/ssr/server.tsx`) | Streaming SSR + client hydration + static server fn cache (`packages/start-server-core/src/createStartHandler.ts`) | Multi-framework Islands + SSG/SSR hybrid (`export const prerender`) (`packages/astro/src/core/routing/prerender.ts`) | Server-first HTML / `component` + `html-template` |
| **Data & Mutations** | Async Server Components + `'use server'` Server Actions + Route Handlers | Route `loader` / `action` + `clientLoader` / `clientAction` + Turbo Stream single-fetch | Route `loader` + `createServerFn` RPC (3-way compiler transform) (`handleCreateServerFn.ts`) | `astro:actions` + API endpoints (`APIRoute`) | `fetch-router` controllers/actions + `form-data-parser` |
| **Server/Client Boundary** | `'use client'` / `'use server'` + `server-only$`/`client-only$` aliases (`create-compiler-aliases.ts`) | `removeExports` Babel DCE of `SERVER_ONLY_ROUTE_EXPORTS` (`vite/remove-exports.ts`) | `createServerFn` 3-way split (`server-rpc`, `client-rpc`, `ssr-rpc`) + `start-fn-stubs` | `.astro` server frontmatter vs `client:*` island directives | Explicit server-only packages (`node-fetch-server`, `async-context-middleware`) |
| **Deployment Adapters** | `output: 'standalone'` + `@vercel/nft` tracing (`packages/next/src/build/nft.ts`) | Thin Web Fetch adapters (`react-router-node`, `-express`, `-cloudflare`, `-architect`) | Nitro / Vite Environment API + standard Web `Request`/`Response` | `AstroAdapter` (`setAdapter` in `astro:config:done`) (`packages/astro/src/types/public/integrations.ts`) | `node-fetch-server` (Node/Bun/Fetch native) |

## 2. Key Architectural Lessons for Cairn

### Lesson 1: Vite 8 Environment API Is the Proven Standard for Full-Stack Dev & Build
Every modern non-Next.js framework inspected (`react-router` 8.5.5, `tanstack-start` 1.170+, `astro` 7.5.3) converges on **Vite 8 + Rolldown** and the **Environment API** (`DevEnvironment`, `RunnableDevEnvironment`, `createBuilder`, `builder.buildApp`). Next.js maintains a massive custom Rust/Turbopack + Webpack stack (`references/nextjs/crates/`), which is infeasible and unnecessary for Cairn.

### Lesson 2: Separate Stable React 19 SSR/Static APIs from Experimental RSC
In React `19.3.0` (`references/react`):
- **Stable** (`react-dom/server`, `react-dom/static`, `react-dom/client`): `renderToReadableStream`, `renderToPipeableStream`, `prerender`, `prerenderToNodeStream`, `resume`, `hydrateRoot`.
- **Meta-framework / Internal** (`react-server-dom-*`, `react-server`): `react-server-dom-webpack/package.json` explicitly warns it is intended for meta-frameworks, not direct consumption, and requires `--conditions react-server` runtime isolation.
- **Implication**: Cairn should build its MVP on stable React 19 streaming SSR + `prerender` SSG + `hydrateRoot`, while keeping its route/manifest abstractions clean enough to add an optional RSC layer later without breaking user code.

### Lesson 3: Web Fetch `Request`/`Response` Is the Universal Adapter Contract
`remix` (`node-fetch-server`), `react-router` (`react-router-node`, `-express`, `-cloudflare`), `tanstack-start` (`createStartHandler`), and `astro` (`BaseApp`) all converge on standard Web Fetch `Request` -> `Response` as the core server handler signature. Node `IncomingMessage`/`ServerResponse` conversion belongs strictly in a thin runtime adapter (`@cairn/node`).

### Lesson 4: Compile-Time Boundary Enforcement Beats Runtime Mistakes
Both `react-router-dev` (`removeExports` in `vite/remove-exports.ts`) and `tanstack-start` (`handleCreateServerFn.ts` + `start-fn-stubs`) use AST transforms during Vite's `transform` hook to strip server-only code from client bundles, while Next.js additionally uses `server-only$`/`client-only$` resolver aliases (`create-compiler-aliases.ts`) to fail the build immediately on illegal cross-boundary imports. Combining **AST export stripping/RPC stubbing** with **hard build-time import guards** provides defense-in-depth.

### Lesson 5: Out-of-Band Typegen (`.cairn/types/`) Preserves Zero-Runtime-Overhead DX
React Router's `.react-router/types/` (`+types/<route>.ts`) and Astro's `.astro/types.d.ts` avoid polluting source directories while giving full type safety for `loader`, `action`, `params`, and `Link`/`href` helpers. TanStack Start's `routeTree.gen.ts` offers strong inference but checks a generated file into `src/`. Out-of-band `.cairn/types/` (via `tsconfig.json` `rootDirs` or ambient module augmentation) keeps `src/` clean.
