# Runtime Architecture

This document covers Cairn's development server, HMR, loaders/actions, server functions, API routing, module boundaries, security, and deployment adapters.

## 1. Development Server, Module Graphs & HMR

### Existing Implementations
- **Vite 8 (`references/vite/packages/vite/src/node/server/environment.ts`, `moduleGraph.ts`, `hmr.ts`)**: Introduces `DevEnvironment` with isolated `EnvironmentModuleGraph` per environment (`client`, `ssr`), replacing the legacy mixed graph. `RunnableDevEnvironment` (`runnableEnvironment.ts`) exposes a lazy `ModuleRunner` via `createServerModuleRunner` (`serverModuleRunner.ts`) that executes SSR modules in-process with source-map support and `hmr` invalidation.
- **React Router (`references/react-router/packages/react-router-dev/vite/plugin.ts`)**: Hooks Vite's `configureServer` middleware to intercept non-asset requests and invoke the SSR handler through the `ssr` environment's `RunnableDevEnvironment` runner.

### Reusable vs. Independent Implementation
- **Reuse**: Vite 8 `createServer`, `DevEnvironment` (`client` + `ssr`), `EnvironmentModuleGraph`, `RunnableDevEnvironment`, `@vitejs/plugin-react` (React Fast Refresh).
- **Build (`@cairn/vite`)**:
  - `configureServer` middleware that passes incoming HTTP requests to the SSR runner (`ssrEnv.runner.import('virtual:cairn/server-entry')`).
  - `hotUpdate` hook: when a route file in `app/routes/` is created, deleted, or renamed, regenerate `.cairn/types/` and invalidate `virtual:cairn/route-manifest` in both `client` and `ssr` environments.

## 2. Loaders, Actions, Server Functions & API Routing

### Existing Implementations
- **React Router (`references/react-router/packages/react-router/lib/router/router.ts`)**: `createStaticHandler` runs matched route `loader`s in parallel on `GET` and `action`s on `POST`/`PUT`/`PATCH`/`DELETE`, followed by automatic loader revalidation.
- **TanStack Start (`references/tanstack-start/packages/start-plugin-core/src/start-compiler/handleCreateServerFn.ts`, `start-server-core/src/server-functions-handler.ts`)**: Compiles `createServerFn().handler(fn)` into three distinct outputs per environment:
  1. **Server provider** (`createServerRpc`): registers handler by deterministic ID.
  2. **Client caller** (`createClientRpc`): strips implementation, `fetch`es `/_cairn/rpc/<id>`.
  3. **SSR caller** (`createSsrRpc`): invokes the registered server function directly in-process without an HTTP roundtrip.
- **Remix v3 (`references/remix/packages/fetch-router`, `async-context-middleware`)**: Pure Web `Request` -> `Response` routing with `AsyncLocalStorage` request context.

### Recommended Cairn Data & RPC Architecture
1. **Route `loader` & `action`**:
   - Each route module may export `loader(args: LoaderArgs)` and `action(args: ActionArgs)`.
   - On initial SSR `GET`: `@cairn/server` matches the route chain, runs all matched `loader`s in parallel (`Promise.all`), and passes results to `<CairnServerApp>`.
   - On client-side navigation: `@cairn/router` fetches `/_cairn/data?url=...` (a lightweight JSON/devalue endpoint returning only loader data for the matched routes).
   - On `<Form>` / `submit()` mutation: `POST` runs the target route's `action`, then revalidates active `loader`s (unless redirected).
2. **Standalone `defineServerFn` (RPC)**:
   - Ideal for component-level mutations or queries outside route transitions.
   - Compiled by `@cairn/vite` into 3-way targets (`server-rpc`, `client-rpc`, `ssr-rpc`), mirroring TanStack Start's pattern without tying to TanStack Router.
   - Supports optional input validation (`validate: (raw: unknown) => T` compatible with Zod/Valibot/Standard Schema).
3. **API Routes**:
   - Route files exporting HTTP method handlers (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`) without a default React component act as pure Web Fetch API endpoints returning `Response`.
4. **Request Context (`AsyncLocalStorage`)**:
   - `@cairn/server` wraps every request in `AsyncLocalStorage<RequestContext>` (`request`, `headers`, `cookies`, `locals`), accessible via `getRequestContext()` in loaders, actions, and server functions.

## 3. Server/Client Module Boundaries & Security

### Existing Implementations
- **React Router (`references/react-router/packages/react-router-dev/vite/remove-exports.ts`)**: Uses `babel-dead-code-elimination` to strip `SERVER_ONLY_ROUTE_EXPORTS` (`loader`, `action`, `middleware`, `headers`) and all their unreferenced imports from client builds.
- **Next.js (`references/nextjs/packages/next/src/build/create-compiler-aliases.ts`)**: Aliases `server-only$` and `client-only$` per bundling layer to fail the build if a server module is imported into client code.
- **TanStack Start (`references/tanstack-start/packages/start-server-core/src/createStartHandler.ts`)**: Runs `createCsrfMiddleware` on server function / mutation requests.

### Recommended Cairn Boundary & Security Model
1. **Automatic Route Export Stripping**: In the `client` Vite environment, `@cairn/vite` strips `loader`, `action`, `headers`, and `middleware` exports (plus any imports/helpers only referenced by them) from route modules.
2. **Explicit Marker Modules**: `import 'cairn/server-only'` throws a **build-time error** in the `client` environment; `import 'cairn/client-only'` throws a **build-time error** in the `ssr` environment.
3. **Server Function RPC Security**:
   - Every `defineServerFn` endpoint is assigned an opaque, deterministic ID (hashed from file path + export/call-site index).
   - **CSRF / Origin Check**: Non-`GET` actions and RPC calls verify `Origin` / `Sec-Fetch-Site` headers against the request `Host` (configurable for cross-origin APIs).
   - **Untrusted Input**: RPC payloads are treated as `unknown`; runtime schema validation is strongly encouraged via `validate`.
4. **CSP Nonce Support**: `@cairn/server` accepts a per-request `nonce` option and forwards it to `<Scripts nonce={...} />` and inline hydration `<script>` tags.

## 4. Deployment Adapters & Plugin Architecture

- **Core Contract**: `@cairn/server` exports `createCairnHandler(build): (request: Request, platformContext?: unknown) => Promise<Response>`.
- **Node Adapter (`@cairn/node`)**: Uses `@remix-run/node-fetch-server` (or a thin `node:http` Fetch bridge) + static asset middleware for `dist/client/` with `Cache-Control: public, max-age=31536000, immutable` for hashed assets.
- **Adapter Interface (`CairnAdapter`)**: Inspired by Astro's `AstroAdapter` (`references/astro/packages/astro/src/types/public/integrations.ts`), adapters hook into `buildDone(manifest, outDir)` to emit platform-specific entrypoints (e.g., `dist/server/index.js` for Node, `worker.js` for Cloudflare).

## 5. Testing Strategy & Known Technical Risks

### Testing Strategy
- **Unit**: Test `defineServerFn` RPC dispatch, Origin/CSRF rejection, `AsyncLocalStorage` isolation across concurrent requests, and Web Fetch `Request`/`Response` roundtrips.
- **Compiler/Boundary Tests**: Snapshot/assertion tests verifying that `loader`, `action`, and `server-only` imports are completely absent from `client` build output and that importing `cairn/server-only` in a client component fails the Vite build.
- **HMR Tests**: Automated Playwright + Vite dev server test verifying React state preservation during component edit and route manifest reload on file add/delete.

### Known Technical Risks
1. **DCE Edge Cases**: Side-effectful top-level statements in a route file (e.g., `const db = connectDb()` at module top-level used only in `loader`) must be eliminated by DCE; if an import has side effects (`import './init'`), bundlers may retain it unless properly scoped inside `loader` or `*.server.ts`.
2. **Dev/Prod Parity**: In dev, `RunnableDevEnvironment` runs ESM in Node; in prod, edge adapters may not have `node:fs` or `node:async_hooks` unless `nodejs_compat` is enabled.
