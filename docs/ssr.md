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

- **Supported in M5**: Opt-in `ssr: true`, streaming SSR (`renderToPipeableStream`), client hydration (`hydrateCairn`), `<Html>` / `<Head>` / `<Meta>` / `<Links>` / `<Scripts>`, `getRequestContext()`, `redirect()`, 404/500 boundaries, `base` path parity, `cairn/server-only` / `cairn/client-only` / `*.server.*` / `*.client.*` guards, dev CSS FOUC prevention, and `@cairn/node` + `cairn start`.
- **Deferred (not yet implemented)**: Route `loader`/`action` functions, AST server-export stripping, `defineServerFn` RPC, static site generation (SSG), React Server Components (RSC), middleware framework, and non-Node adapters.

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

Open `http://127.0.0.1:3000/` (production) or `http://127.0.0.1:5173/` (development).

---

## 3. Configuration Reference

### `cairn.config.ts` Options

| Option              | Type                              | Default        | Description                                                         |
| ------------------- | --------------------------------- | -------------- | ------------------------------------------------------------------- |
| `ssr`               | `boolean`                         | `false`        | Enables SSR dev middleware, multi-env SSR build, and `cairn start`. |
| `routesDir`         | `string`                          | `'app/routes'` | Directory containing file-based routes, relative to project root.   |
| `outDir`            | `string`                          | `'dist'`       | Output root (`dist/client` and `dist/server` when `ssr: true`).     |
| `base`              | `string`                          | `'/'`          | Public base path for router matching, SSR links, and static assets. |
| `server.host`       | `string`                          | `'127.0.0.1'`  | Dev server hostname (`cairn dev`).                                  |
| `server.port`       | `number`                          | `5173`         | Dev server preferred port (`cairn dev`).                            |
| `build.sourcemap`   | `boolean \| 'inline' \| 'hidden'` | `false`        | Production sourcemap emission.                                      |
| `build.minify`      | `boolean`                         | `true`         | Production minification.                                            |
| `build.emptyOutDir` | `boolean \| undefined`            | `undefined`    | Delegates to Vite's default `outDir` cleaning behavior.             |
| `build.manifest`    | `boolean`                         | `false`        | Always forced `true` for the `client` environment when `ssr: true`. |

> [!IMPORTANT]
> When a `vite.config.*` file is present, `ssr: true` must still be declared in `cairn.config.ts` and wired via `cairn({ config: cairnConfig })` (or passed via `buildProject({ ssr: true })`). Defining `ssr: true` solely inline inside `vite.config.*` without `cairn.config.*` is not supported.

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
- **Status codes & errors**:
  - Unmatched routes (and requests outside `base`) return `404`.
  - Errors thrown before shell readiness render the nearest `_error.tsx` boundary (or fallback 500) with status `500`.

---

## 5. Server / Client Module Boundaries

Cairn enforces module boundaries in `@cairn/vite` across both `client` and `ssr` environments (in `cairn dev` and `cairn build`):

- **Server-only markers**: `cairn/server-only` and `*.server.*` (including multi-dot suffixes like `*.server.module.css` or `*.server.d.ts`).
  - Allowed in the `ssr` environment.
  - Rejected in the `client` environment with `CAIRN_BOUNDARY_VIOLATION`.
- **Client-only markers**: `cairn/client-only` and `*.client.*` (including `*.client.module.css`).
  - Allowed in the `client` environment.
  - Rejected in the `ssr` environment with `CAIRN_BOUNDARY_VIOLATION`.

### Structuring Modules Safely

Because route components in `app/routes/` are bundled for **both** SSR and client hydration (and Cairn does not perform AST export stripping in M5):

- Keep route components isomorphic (safe to execute in both Node and browser).
- Place browser-only side effects or imports (`cairn/client-only`, `*.client.*`) in `src/main.tsx` or browser-only client entry modules rather than top-level imports in `app/routes/`.
- Place server-only imports (`cairn/server-only`, `*.server.*`) in server-only entry modules that are not imported by client routes.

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
- **Reverse proxies & HTTPS**: Terminate TLS at your reverse proxy (Nginx, Caddy, cloud load balancer) and forward requests to `cairn start`. Note that `@cairn/node` uses `req.headers.host` and `req.socket.encrypted` and does not trust `X-Forwarded-*` headers by default.

---

## 7. Troubleshooting

- **`CAIRN_SSR_REQUIRED` on `cairn start`**: Set `ssr: true` in `cairn.config.ts` and run `cairn build` again. For non-SSR SPAs, use `vite preview`.
- **`CAIRN_MISSING_SERVER_BUILD` / `CAIRN_MISSING_CLIENT_BUILD`**: Run `cairn build` (with `ssr: true`) before `cairn start`, or pass `--out-dir` matching your build output.
- **`CAIRN_NODE_START_ERROR` (`EADDRINUSE`)**: Another process is using port `3000` (or the requested `--port`). Pass `-p <port>` / `PORT=<port>`.
- **`CAIRN_BOUNDARY_VIOLATION`**: A `*.server.*` or `cairn/server-only` import was reached from the client bundle (or `*.client.*` / `cairn/client-only` from SSR). Move the import to an environment-specific entry.
- **Hydration warnings in browser console**: Ensure server and client render identical initial output (avoid `Date.now()`, `Math.random()`, or browser-only `window` checks during initial render; guard browser-only logic in `useEffect`).
- **Base path 404s**: Ensure `base` in `cairn.config.ts` matches the URL prefix you request (e.g. `base: '/app/'` requires requesting `/app/`), and pass `base` to `hydrateCairn({ manifest, modules, base })` if using a non-root base.
- **Missing static assets**: Verify `dist/client/assets/` exists and that `base` was not changed after `cairn build` without rebuilding.
- **500 on SSR route render**: Check server stderr for the React/route error stack trace; add an `app/routes/_error.tsx` boundary to render a custom fallback UI.
