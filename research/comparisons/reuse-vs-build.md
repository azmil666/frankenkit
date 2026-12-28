# Reuse vs. Build Analysis

Cairn's guiding constraint is: **prefer proven infrastructure over reinventing existing tools, do not copy another framework's source code, and do not introduce unnecessary dependencies.**

## 1. Summary Matrix

| Subsystem | Decision | What We Reuse | What Cairn Builds Independently |
| :--- | :--- | :--- | :--- |
| **Dev Server & HMR** | **Reuse + Thin Wrapper** | Vite 8 `createServer`, `DevEnvironment`, `EnvironmentModuleGraph`, `RunnableDevEnvironment`, `createServerModuleRunner`, `@vitejs/plugin-react` | Cairn Vite plugin (`@cairn/vite`): virtual entry/manifest modules, `hotUpdate` route-manifest invalidation, SSR request middleware. |
| **Production Bundler** | **Reuse** | Vite 8 `createBuilder`, `builder.buildApp`, Rolldown (`rolldownOptions`), `lightningcss`, Vite asset/CSS hashing & manifest | Multi-environment build orchestration (`client` -> `ssr` -> static prerender pass) and Cairn route chunking manifest. |
| **React Rendering** | **Reuse + Thin Wrapper** | `react` (`19.3.0`), `react-dom/server` (`renderToReadableStream`, `renderToPipeableStream`), `react-dom/static` (`prerender`), `react-dom/client` (`hydrateRoot`) | `<CairnServerApp>` / `<CairnClientApp>` root shell, `<Scripts />`, `<Links />`, `<Meta />`, `Suspense` streaming + hydration data script injection. |
| **File-Based Routing** | **Build (Small, Focused)** | Standard `URLPattern` (Web API) or lightweight radix/segment matcher | Route directory scanner (`app/routes/`), route tree builder, specificity sorter, nested layout & API route resolution (`@cairn/router`). |
| **Type Generation** | **Build** | TypeScript `tsconfig.json` `rootDirs` / module augmentation | `.cairn/types/` generator (`+routes.d.ts` + per-route `+types/<route>.d.ts` for `LoaderArgs`, `ActionArgs`, `RouteProps`, typed `href`). |
| **Loaders, Actions & Server Fns** | **Build** | `AsyncLocalStorage` (`node:async_hooks`), Web `Request`/`Response`/`FormData` | Route `loader`/`action` execution pipeline, `defineServerFn` RPC runtime & 3-way Vite compiler transform, CSRF/Origin guard. |
| **Module Boundary Enforcement** | **Build (AST + Alias)** | Vite `resolveId` / `transform` hooks, `magic-string` / Babel DCE | Strip `loader`/`action`/`middleware` from client bundles; `cairn/server-only` & `cairn/client-only` build-time import errors. |
| **HTTP & Deployment Adapters** | **Reuse + Thin Adapters** | Web Fetch `Request`/`Response`; `@remix-run/node-fetch-server` (or `node:http` Fetch bridge) for Node | `@cairn/node` standalone server + Express/Hono middleware helpers; adapter interface (`CairnAdapter`) for future Cloudflare/Vercel/Bun targets. |
| **CLI & Scaffolding** | **Build (Minimal)** | `node:util` `parseArgs` (built-in Node CLI parser) | `@cairn/cli` (`cairn dev`, `cairn build`, `cairn start`, `cairn typegen`) and `create-cairn` templates. |

## 2. Rationale for Key "Build" Decisions

1. **Why build `@cairn/router` instead of wrapping `react-router` or `@tanstack/react-router`?**
   - Wrapping `react-router` (`8.5.5`) or `@tanstack/react-router` (`1.x`) would couple Cairn's public API, type system, data-loading lifecycle, and bundle size to another framework's breaking changes and abstractions.
   - A focused React 19 router (route matching, nested `<Outlet />` layouts, `loader`/`action` revalidation, pending/error boundaries, `<Link>` prefetching) is ~1,500–2,500 lines of clean TypeScript and gives Cairn full ownership of its core differentiator.

2. **Why build `.cairn/types/` typegen instead of using `routeTree.gen.ts`?**
   - Writing generated files into `src/` (TanStack Start's `routeTree.gen.ts`) creates noisy git diffs and merge conflicts.
   - Generating `.cairn/types/` (like React Router's `.react-router/types/` and Astro's `.astro/types.d.ts`) keeps user source directories clean while still providing zero-config IDE autocompletion via `tsconfig.json`.

3. **Why NOT build a custom bundler, CSS pipeline, or RSC Flight protocol in MVP?**
   - Vite 8 + Rolldown already solves module resolution, CSS Modules, PostCSS, LightningCSS, asset hashing, code splitting, and HMR across isolated `client` and `ssr` environments.
   - Building a custom RSC Flight protocol (`react-server-dom-*`) is high-risk because those React packages are explicitly documented as internal/meta-framework-only in React `19.3.0` (`references/react/packages/react-server-dom-webpack/package.json`).
