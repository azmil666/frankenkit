# Server-Side Rendering (SSR) in Cairn

Cairn supports opt-in Server-Side Rendering (SSR) and client hydration built on **React 19** (`renderToPipeableStream`, `hydrateRoot`), **Vite 8** (`Environment API`), **Web Fetch** (`Request` / `Response`), and **Node.js >=22.12.0**.

---

## 1. SSR Introduction

### What SSR means in Cairn

By default (`ssr: false`), Cairn builds a client-rendered Single Page Application (SPA). When `ssr: true` is enabled in `cairn.config.ts`:

1. **Incoming request**: In development (`cairn dev`), Vite's `RunnableDevEnvironment` executes your server entry on each request. In production (`cairn start`), `@cairn/node` converts Node's `IncomingMessage` into a Web Fetch `Request` and serves static assets from `dist/client/`.
2. **Route matching & rendering**: `@cairn/server`'s `createCairnHandler()` strips `base`, matches the URL with `@cairn/router`, isolates request state in `AsyncLocalStorage`, and calls `@cairn/react/server`'s `createCairnServerRenderer()`.
3. **HTML streaming**: React's `renderToPipeableStream()` streams `<!DOCTYPE html>...` starting at shell readiness, including `<Links />` stylesheets, `#__CAIRN_DATA__` hydration metadata, and `<Scripts />`.
4. **Client hydration**: In the browser, `@cairn/react/client`'s `hydrateCairn()` preloads the matched route and layout chunks, then calls React's `hydrateRoot()` so the server-rendered DOM becomes interactive without losing state or re-rendering from scratch.

### CSR vs. SSR in Cairn

| Aspect            | Client-Side Rendering (`ssr: false`) | Server-Side Rendering (`ssr: true`)                                |
| ----------------- | ------------------------------------ | ------------------------------------------------------------------ |
| Dev server        | Vite SPA fallback (`index.html`)     | Vite `RunnableDevEnvironment` SSR middleware                       |
| Production build  | Single `dist/` via `vite.build()`    | Dual `dist/client/` + `dist/server/index.js` via `createBuilder()` |
| Production server | Any static host or `vite preview`    | `cairn start` (`@cairn/node`)                                      |
| Initial HTML      | Empty `<div id="root"></div>`        | Full streamed HTML + `#__CAIRN_DATA__`                             |

### Currently Supported vs. Deferred

- **Supported**: Opt-in `ssr: true`, streaming SSR (`renderToPipeableStream`), client hydration (`hydrateCairn`), `<Html>` / `<Head>` / `<Meta>` / `<Links>` / `<Scripts>`, co-located route `loader` / `action` / `validateSearch` with client AST export stripping (`cairn:route-strip`), `${base}__cairn/data` client navigation & parallel active-tree revalidation, native & enhanced `<Form>` / `useSubmit()` / `useActionData()` / `useNavigation()`, standalone `route.ts` / `route.js` API endpoints, directory-scoped `_middleware.ts` / `_middleware.js` with `CairnAppLocals`, `getRequestContext()`, `redirect()`, 404/405/5xx boundaries, `base` path parity, `cairn/server-only` / `cairn/client-only` / `*.server.*` / `*.client.*` / `process.env.*` client guards, dev CSS FOUC prevention, CSRF (with `export const csrf = false` API opt-out) / origin / body-limit / production 5xx sanitization (`security`), `create-cairn --ssr` / `cairn create --ssr` scaffolding, and `@cairn/node` + `cairn start`.
- **Deferred (not yet implemented)**: Fetcher-style `<Form navigate={false}>`, `defineServerFn` RPC, static site generation (SSG / `prerender`), selective/island hydration, React Server Components (RSC), CORS header configuration, and non-Node adapters.

---

## 2. Getting Started

### Prerequisites

- **Node.js `>=22.12.0`**
- **pnpm**

### Package Dependencies

An SSR Cairn application uses:

- Runtime dependencies: `@cairn/core`, `@cairn/router`, `@cairn/react`, `@cairn/server`, `react`, `react-dom`
- Development/runtime CLI & adapter dependencies: `@cairn/cli`, `@cairn/vite`, `@cairn/node`, `typescript`, `vite`, `@types/react`, `@types/react-dom`

### Step-by-Step Setup

1. **Enable SSR in `cairn.config.ts`**:

```ts
import { defineConfig } from '@cairn/core';

export default defineConfig({
  routesDir: 'app/routes',
  outDir: 'dist',
  ssr: true,
});
```

2. **Wire Cairn in `vite.config.ts`**:

```ts
import { cairn } from '@cairn/vite';
import { defineConfig } from 'vite';
import cairnConfig from './cairn.config.js';

export default defineConfig({
  plugins: [cairn({ config: cairnConfig })],
});
```

3. **Create a root layout and route** (`app/routes/_layout.tsx` and `app/routes/index.tsx`):

```tsx
// app/routes/_layout.tsx
import type { ReactElement } from 'react';
import { Link, Outlet } from '@cairn/router';

export default function RootLayout(): ReactElement {
  return (
    <div>
      <header>
        <Link to="/">Home</Link>
      </header>
      <main>
        <Outlet />
      </main>
    </div>
  );
}
```

```tsx
// app/routes/index.tsx
import type { ReactElement } from 'react';

export default function HomePage(): ReactElement {
  return <h1>Hello from Cairn SSR</h1>;
}
```

4. **Configure client hydration in `src/main.tsx`**:

```tsx
import { hydrateCairn } from '@cairn/react/client';
import routes from 'virtual:cairn/routes';
import './index.css';

hydrateCairn({
  manifest: routes.manifest,
  modules: routes.modules,
});
```

5. **Run development, build, and production start**:

```bash
pnpm dev        # runs: cairn dev
pnpm build      # runs: cairn typegen && tsc --noEmit && cairn build
pnpm start      # runs: cairn start
```

Open `http://localhost:3000/` (or `http://127.0.0.1:3000/` when `--host 127.0.0.1` is passed).

---

## 3. Configuration Reference

### `cairn.config.ts` Options

| Option                         | Type                              | Default        | Description                                                                      |
| ------------------------------ | --------------------------------- | -------------- | -------------------------------------------------------------------------------- |
| `ssr`                          | `boolean`                         | `false`        | Enables SSR dev middleware, multi-env SSR build, and `cairn start`.              |
| `routesDir`                    | `string`                          | `'app/routes'` | Directory containing file-based routes, relative to project root.                |
| `outDir`                       | `string`                          | `'dist'`       | Output root (`dist/client` and `dist/server` when `ssr: true`).                  |
| `base`                         | `string`                          | `'/'`          | Public base path for router matching, SSR links, and static assets.              |
| `server.host`                  | `string`                          | `'localhost'`  | Dev server hostname (`cairn dev`).                                               |
| `server.port`                  | `number`                          | `3000`         | Dev server preferred port (`cairn dev`).                                         |
| `build.sourcemap`              | `boolean \| 'inline' \| 'hidden'` | `false`        | Production sourcemap emission.                                                   |
| `build.minify`                 | `boolean`                         | `true`         | Production minification.                                                         |
| `build.emptyOutDir`            | `boolean \| undefined`            | `undefined`    | Delegates to Vite's default `outDir` cleaning behavior.                          |
| `build.manifest`               | `boolean`                         | `false`        | Always forced `true` for the `client` environment when `ssr: true`.              |
| `security.maxBodyBytes`        | `number`                          | `1_048_576`    | Maximum mutation request body size in bytes (`1 MiB` default).                   |
| `security.csrf.enabled`        | `boolean`                         | `true`         | Enables strict CSRF validation on `POST`, `PUT`, `PATCH`, `DELETE` requests.     |
| `security.csrf.allowedOrigins` | `readonly string[]`               | `[]`           | Explicit cross-origin HTTP(S) origins permitted to submit mutations.             |
| `security.origin`              | `string \| undefined`             | `undefined`    | Explicit public HTTP(S) origin (`scheme://host[:port]`), overriding proxy/Host.  |
| `security.trustProxy`          | `boolean`                         | `false`        | Opt-in to trust `X-Forwarded-Proto` and `X-Forwarded-Host` from a reverse proxy. |

> [!IMPORTANT]
> When a `vite.config.*` file is present, `ssr: true` and `security` settings must be declared in `cairn.config.ts` and wired via `cairn({ config: cairnConfig })` (or passed via `buildProject({ ssr: true })`). Explicit `buildProject({ ssr })` options override `vite.config.*` and `cairn.config.*` (`buildProject() options > vite.config.* > cairn.config.* > defaults`). Defining `ssr: true` solely inline inside `vite.config.*` without `cairn.config.*` is not supported.

### Security Configuration & Runtime Behavior

Security defaults are resolved with precedence: **runtime override (`createCairnHandler(..., { security })` / `startNodeServer(..., { security })`) > `CairnServerBuild.security` (from `cairn.config.ts`) > defaults**.

- **Origin resolution**: Explicit `security.origin` (HTTP(S) only, no path/query/fragment/credentials) takes highest precedence. Otherwise, when `security.trustProxy` is `true`, `@cairn/node` and dev SSR validate `X-Forwarded-Proto` and `X-Forwarded-Host` (rejecting malformed or conflicting multi-value headers with `400`). When `trustProxy` is `false` (default), forwarded headers are ignored and origin comes from direct socket encryption (`https` / `http`) and `Host`.
- **CSRF protection**: `GET` and `HEAD` requests are exempt. Mutation requests (`POST`, `PUT`, `PATCH`, `DELETE`) fail closed with `403` when `Origin`, `Referer`, and `Sec-Fetch-Site` are all missing, when `Sec-Fetch-Site` is `none` or unknown, when `Origin` is malformed or `null`, or when the request is cross-origin and not listed in `security.csrf.allowedOrigins`.
- **Body size limits**: Mutations with invalid or conflicting `Content-Length` headers are rejected with `400`. Mutations exceeding `security.maxBodyBytes` (either via `Content-Length` preflight or streaming byte count) are rejected with `413 Payload Too Large` (`Connection: close`) before executing route actions.
- **Error sanitization**: In production mode (the default when `mode` is omitted), any `500–599` response from loaders, actions, SSR rendering, or `__cairn/data` sanitizes the message to `'Internal Server Error'` and strips internal headers/stack traces while preserving valid 5xx `CairnError.statusCode` values (such as `502` or `503`). In development mode, full diagnostic messages are preserved.

### `cairn start` CLI Flags & Precedence

```bash
cairn start [--host <host>] [-p, --port <port>] [--root <dir>] [--out-dir <dir>] [-h, --help]
```

| Setting  | Precedence                              | Default         |
| -------- | --------------------------------------- | --------------- |
| `host`   | `--host` > `HOST` env var               | `'127.0.0.1'`   |
| `port`   | `--port` / `-p` > `PORT` env var        | `3000`          |
| `outDir` | `--out-dir` > `cairn.config.*` `outDir` | `'dist'`        |
| `root`   | `--root`                                | `process.cwd()` |

`cairn start` rejects non-SSR projects (`ssr: false`) with `CAIRN_SSR_REQUIRED`. Use `vite preview` for non-SSR builds.

---

## 4. Rendering and Document APIs

### Server Rendering (`@cairn/react/server`)

- `renderCairnToStream(options: RenderCairnOptions): Promise<Response>` — Streams React 19 HTML via `renderToPipeableStream()` bridged to a Web `Response` (`PassThrough` + `Readable.toWeb()`). Supports `onShellError`, `onError`, `completeOnAllReady`, and `request.signal` abort handling.
- `createCairnServerRenderer(options?): ServerRenderer` — Returns a `ServerRenderer` compatible with `CairnServerBuild.render`.
- `CairnServerApp` — Renders the matched layout/route/error/not-found tree inside `CairnDocumentProvider` and `CairnRouter`.
- Document components:
  - `<Html>` — Root `<html>` element.
  - `<Head>` — Document `<head>` container.
  - `<Meta />` — Renders `CairnMetaDescriptor` tags.
  - `<Links />` — Renders deduplicated stylesheets (`entryStyles` + matched `routes[routeId].css`) and modulepreload hints from `ClientAssetManifest`.
  - `<Scripts />` — Emits the XSS-safe `<script id="__CAIRN_DATA__" type="application/json">` payload and client entry `<script type="module">`.

### Client Hydration (`@cairn/react/client`)

- `hydrateCairn(options: HydrateCairnOptions): Promise<Root>` — Reads `#__CAIRN_DATA__`, preloads the initial route and ancestor layout lazy modules from `modules` before calling `hydrateRoot()` so hydration does not flash a Suspense fallback.

### Server Request Runtime (`@cairn/server`)

- `createCairnHandler(build: CairnServerBuild)` — Returns `(request: Request, platformContext?: unknown) => Promise<Response>`.
- `getRequestContext(): RequestContext` — Reads the active request's `AsyncLocalStorage` context (`request`, `url`, `headers`, `params`, `locals`, `platformContext`).
- `redirect(url: string, status?: RedirectStatusCode): Response` — Creates a redirect `Response` (`301`, `302`, `303`, `307`, `308`, defaulting to `302`). Throwing `redirect(...)` before streaming begins returns that redirect `Response` directly.

### Route Data, Mutations & Client Navigation

Routes in `app/routes/` can export:

- `validateSearch(raw)`: Validates URL search params; typed via `Route.Search` and read via `useSearch()`.
- `loader(args: Route.LoaderArgs)`: Runs on the server during SSR and client navigations (`${base}__cairn/data`). Ancestor layout loaders and leaf route loaders run in parallel, with outermost-to-innermost precedence for redirects and errors. Loader data is read via `useLoaderData()` / `useRouteLoaderData(routeId)` and must be JSON-serializable (`CAIRN_SERIALIZATION_ERROR`).
- `action(args: Route.ActionArgs)`: Handles leaf-route `POST`, `PUT`, `PATCH`, and `DELETE` requests (returning `405` with `Allow` when a matched route has no `action`). Supports native no-JS `<form method="post">` submissions (including `400`/`422` validation HTML rendering and `303` redirects) as well as enhanced `<Form>` / `useSubmit()` / `useActionData()` / `useNavigation()` with parallel active-tree loader revalidation and newest-wins concurrency.

### API Routes (`route.ts`) & Middleware (`_middleware.ts`)

- **API endpoints**: Place `route.ts` or `route.js` in `app/routes/` (for example, `app/routes/api/health/route.ts`) and export named HTTP handlers (`GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`). `HEAD` falls back to `GET` with an empty body; unexported `OPTIONS` returns `204` with `Allow` (without implicit CORS headers); unsupported methods return `405` with `Allow`. Non-cookie endpoints (bearer tokens, signed webhooks) may opt out of CSRF checks via `export const csrf = false;`.
- **Middleware**: Place `_middleware.ts` or `_middleware.js` in any directory under `app/routes/` to run `(context, next) => Response | Promise<Response>` root-to-leaf once per HTTP request across SSR pages, API routes, and `__cairn/data`. Share typed state via `context.locals` (extensible globally via `declare module '@cairn/router' { interface CairnAppLocals { ... } }`).
- **Scaffolding**: Run `create-cairn my-app --ssr` (or `cairn create my-app --ssr`) to scaffold an SSR starter matching this layout. _(Until packages are published to npm, standalone installs outside the monorepo require local tarball overrides per `docs/development-workflow.md`.)_

---

## 5. Server / Client Module Boundaries

Cairn enforces module boundaries in `@cairn/vite` across both `client` and `ssr` environments (in `cairn dev` and `cairn build`):

- **AST route-module stripping (`cairn:route-strip`)**: In the `client` environment, `@cairn/vite` strips `loader` and `action` exports and iteratively prunes declarations and imports (including `*.server.*` and `cairn/server-only` modules) that are reachable only from `loader`/`action`.
- **Server-only markers**: `cairn/server-only` and `*.server.*` (including multi-dot suffixes like `*.server.module.css` or `*.server.d.ts`).
  - Allowed in the `ssr` environment.
  - Rejected in the `client` environment with `CAIRN_BOUNDARY_VIOLATION` if still reachable from client code.
- **Client-only markers**: `cairn/client-only` and `*.client.*` (including `*.client.module.css`).
  - Allowed in the `client` environment.
  - Rejected in the `ssr` environment with `CAIRN_BOUNDARY_VIOLATION`.

### Structuring Modules Safely & Current Limitations

- Keep route components and `validateSearch` isomorphic (safe to execute in both Node and browser).
- Place server-only imports (`cairn/server-only`, `*.server.*`) in modules imported exclusively by `loader`/`action` (or server-only entry modules), not in component render paths.
- Place browser-only imports (`cairn/client-only`, `*.client.*`) in `src/main.tsx` or client-only modules rather than top-level imports in `app/routes/`.
- **Environment variables**: Browser-exposed variables use the `VITE_` prefix via `import.meta.env.VITE_*` (inlined at build time). Server-only secrets are read at runtime via `process.env` inside `loader`, `action`, `route.ts`, `_middleware.ts`, or `*.server.*`; direct `process.env.*` reads in client modules (except `process.env.NODE_ENV`) fail the build with `CAIRN_BOUNDARY_VIOLATION`.
- Route files do not support `export * from '...'` or destructured `loader`/`action` exports (`export const { loader } = ...`), which fail compilation with `CAIRN_UNSUPPORTED_ROUTE_EXPORT`.
- Non-navigating `<Form navigate={false}>` and `export const csrf` dynamic/non-boolean values (`CAIRN_INVALID_ROUTE_CONFIG`) are not supported; `route.ts` and `_middleware.ts` require `ssr: true` (`CAIRN_SSR_REQUIRED`).

---

## 6. Production Deployment

### Build Output Structure

Running `cairn build` with `ssr: true` produces:

```text
dist/
├── client/
│   ├── assets/                 # Fingerprinted JS, CSS, and media
│   ├── .vite/manifest.json     # Client asset manifest (not served publicly)
│   └── index.html              # Client build template (not served for SSR HTML routes)
└── server/
    ├── assets/                 # Lazy server route chunks
    └── index.js                # ESM CairnServerBuild entry
```

### Running with `cairn start` (`@cairn/node`)

- `cairn start` loads `dist/server/index.js` and serves `dist/client/` via `@cairn/node`'s `startNodeServer()`.
- **Static assets**:
  - `assets/*` files are served with `Cache-Control: public, max-age=31536000, immutable`.
  - Non-fingerprinted files from `public/` are served with `Cache-Control: public, max-age=3600`.
  - `.vite/*` and `index.html` are never served directly; path traversal (`..`, symlinks, null bytes, backslashes) is rejected with `400`/`403`.
  - Unmatched paths (including extension-like routes such as `/docs/v1.0`) fall through to the SSR handler.
- **Graceful shutdown**: On `SIGINT` or `SIGTERM`, `startNodeServer` marks the server as shutting down (`503` for new requests), closes idle sockets, waits up to `5000ms` (`shutdownTimeoutMs`) for active streams, and then closes remaining connections cleanly.
- **Reverse proxies & HTTPS**: Terminate TLS at your reverse proxy (Nginx, Caddy, cloud load balancer) and forward requests to `cairn start`. By default (`security.trustProxy: false`), `@cairn/node` ignores `X-Forwarded-Proto` and `X-Forwarded-Host`; set `security.trustProxy: true` (or an explicit `security.origin`) when running behind a trusted reverse proxy.

---

## 7. Troubleshooting

- **`CAIRN_SSR_REQUIRED` on `cairn start`**: Set `ssr: true` in `cairn.config.ts` and run `cairn build` again. For non-SSR SPAs, use `vite preview`.
- **`CAIRN_MISSING_SERVER_BUILD` / `CAIRN_MISSING_CLIENT_BUILD`**: Run `cairn build` (with `ssr: true`) before `cairn start`, or pass `--out-dir` matching your build output.
- **`CAIRN_NODE_START_ERROR` (`EADDRINUSE`)**: Another process is using port `3000` (or the requested `--port`). Pass `-p <port>` / `PORT=<port>`.
- **`CAIRN_BOUNDARY_VIOLATION`**: A `*.server.*` or `cairn/server-only` import was reached from the client bundle (or `*.client.*` / `cairn/client-only` from SSR). Move the import to an environment-specific entry.
- **Hydration warnings in browser console**: Ensure server and client render identical initial output (avoid `Date.now()`, `Math.random()`, or browser-only `window` checks during initial render; guard browser-only logic in `useEffect`).
- **Base path 404s**: Ensure `base` in `cairn.config.ts` (wired via `cairn({ config: cairnConfig })` in `vite.config.ts`, or `base` in `createCairnHandler()`) matches the URL prefix you request (e.g. `base: '/app/'` requires requesting `/app/`), and rebuild after changing `base`. `hydrateCairn({ manifest, modules })` reads `data.base` automatically from the SSR `#__CAIRN_DATA__` payload.
- **Missing static assets**: Verify `dist/client/assets/` exists and that `base` was not changed after `cairn build` without rebuilding.
- **500 on SSR route render**: Check server stderr for the React/route error stack trace; add an `app/routes/_error.tsx` boundary to render a custom fallback UI.

---

## 8. Bundle Diagnostics

Cairn supports opt-in route-level client bundle diagnostics directly from Vite/Rolldown's in-memory build output (for both SPA `ssr: false` and SSR `ssr: true` client builds, without requiring `.vite/manifest.json` on disk and excluding SSR server chunks):

- **CLI summary**: `cairn build --diagnostics` prints a human-readable report.
- **CLI JSON output**: `cairn build --diagnostics-json` writes machine-readable `CairnBundleDiagnostics` JSON to `stdout` (progress logs are sent to `stderr` so `stdout` remains valid JSON, e.g. `cairn build --diagnostics-json > bundle-diagnostics.json`).
- **Programmatic API**: Pass `diagnostics: true` to `buildProject({ diagnostics: true })` from `@cairn/vite` to receive `result.diagnostics`.

### Reported Metrics & Attribution Notes

1. **Initial entry payload (`initialEntry` / `entries[]`)**: `entries[]` reports each `isEntry` chunk's eager and lazy assets independently, while `initialEntry` is the deduplicated union of eager JS/CSS assets across all `isEntry` chunks.
2. **Route-exclusive payload**: Eager assets (including matched `layoutIds` chunks and CSS) reached by only one route and not already in its serving entry's eager graph.
3. **Shared payload**: Eager assets reached by two or more routes (excluding their serving entry's eager assets), listed once with `referencedBy`.
4. **Route-reachable eager payload**: Deduplicated union of the route's serving entry eager graph (`servingEntries`), route shared assets, and route-exclusive assets (excluding `dynamicImports`-only assets). In multi-entry builds, entry ownership is determined strictly by reachability of the mapped route chunk (layout chunks contribute to route payloads and shared classification, but do not independently establish entry ownership); routes whose mapped chunk is reachable from multiple entries report a conservative union with a warning, and missing or unreachable route mappings report `entryAssociation: 'none'` with a warning rather than guessing from shared layouts.
5. **Lazy / dynamic payload**: Assets reachable only via `dynamicImports` from the route or its serving entry (assets reachable both eagerly and dynamically are classified as eager).

- **`totals.uniqueClientAssets`** sums every unique emitted client JS/CSS asset once (non-JS/CSS files such as `.html` and `.map` are reported separately in `otherAssets`).
- **Compression vs. module attribution**: `rawBytes`, `gzipBytes`, and `brotliBytes` are measured on actual emitted assets via `node:zlib`, whereas `attribution.packages[].renderedLength` reflects pre-compression JS length from `OutputChunk.modules`. Virtual modules (`\0...`) and unrecognized IDs are reported in `attribution.unknownModules`, and missing or ambiguous route-to-chunk mappings are flagged in `warnings` rather than guessed.
