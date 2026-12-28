# Rendering Architecture

This document evaluates SSR, hydration, streaming, SSG, and RSC across the reference frameworks and defines Cairn's rendering architecture.

## 1. Existing Implementations & Verified React 19.3.0 APIs

### React `19.3.0` (`references/react/packages/react-dom`)
Direct inspection of `react-dom/package.json` and the `.stable.js` / `npm/*.js` entrypoints confirms the following stability boundaries:
- **Client Hydration (`react-dom/client`)**: `hydrateRoot(container, reactNode, options?)` and `createRoot` are **stable**.
- **Streaming SSR (`react-dom/server`)**:
  - Web Streams (`server.edge`, `server.browser`, `server.node`, `server.bun`): `renderToReadableStream(reactNode, options?)` and `resume(reactNode, postponedState, options?)` are **stable**.
  - Node Streams (`server.node`, `server.bun`): `renderToPipeableStream(reactNode, options?)` and `resumeToPipeableStream(...)` are **stable**.
  - Synchronous fallback: `renderToString`, `renderToStaticMarkup` are **stable**.
- **Static / SSG (`react-dom/static`)**:
  - `prerender(reactNode, options?)` (`static.edge`, `static.node`, `static.browser`) and `prerenderToNodeStream` (`static.node`) are **stable** in React 19.3.0. `prerender()` waits for all `Suspense` boundaries and data to settle before returning `{ prelude: ReadableStream, postponed }`—ideal for build-time SSG.
- **Experimental / Meta-Framework Only (`react-server`, `react-server-dom-*`)**:
  - `references/react/packages/react-server/package.json` is `"private": true` (`0.1.0`).
  - `references/react/packages/react-server-dom-webpack/package.json` (`19.3.0`) explicitly warns: *"This is intended to be integrated into meta-frameworks. It is not intended to be imported directly."*

### Framework Comparison
- **React Router (`8.5.5`)**: Uses `ServerRouter` (`packages/react-router/lib/dom/ssr/server.tsx`) + `HydratedRouter` (`hydrated-router.tsx`) with streaming SSR and `StreamTransfer` for deferred loader promises.
- **Astro (`7.5.3`)**: Uses per-route `export const prerender = true | false` (`packages/astro/src/core/routing/prerender.ts`) and `generatePages` (`core/build/generate.ts`) to mix SSG and on-demand SSR in one build.
- **Next.js (`16.6.0-canary.38`)**: RSC-first (`app-render.tsx`) with Flight protocol manifests (`flight-manifest-plugin.ts`) and PPR (`postponed-state.ts`).

## 2. Recommended Cairn Rendering Architecture

Cairn adopts **Hybrid Streaming SSR + Per-Route SSG** using **only stable React 19 APIs**.

### A. Streaming SSR (Default for Dynamic Routes)
1. **Request**: `@cairn/server` matches the route chain and executes `loader`s in parallel.
2. **Render**: `@cairn/react/server` calls `renderToReadableStream(<CairnServerApp ... />, { bootstrapModules, nonce, onError })`.
   - `bootstrapModules` points to the client entry chunk from Vite's build manifest (or `/@vite/client` + `/virtual:cairn/client-entry` in dev).
   - `onShellReady` / `await stream.allReady`: For normal browsers, Cairn streams immediately once the outer shell is ready so `Suspense` boundaries flush progressively. For known crawlers/bots (user-agent check), Cairn `await stream.allReady` before sending so full HTML is returned with proper status codes.
3. **Hydration Payload**:
   - Initial route match IDs, `loaderData`, and `actionData` are serialized into an inline `<script id="__CAIRN_DATA__" type="application/json">` (or `window.__CAIRN_DATA__` with XSS-safe escaping via `devalue`).
   - Client entry (`@cairn/react/client`) reads `__CAIRN_DATA__` and calls `hydrateRoot(document, <CairnClientApp ... />)`.

### B. Per-Route SSG / Prerendering (`export const prerender = true`)
- Inspired by Astro (`references/astro/packages/astro/src/core/routing/prerender.ts`):
  - Any route exporting `export const prerender = true` (and optional `getStaticPaths()` for dynamic `[id]` routes) is prerendered during `cairn build`.
  - `@cairn/vite` invokes React 19's `prerender()` from `react-dom/static`, writing static `.html` files to `dist/client/` alongside static JSON loader payloads (`dist/client/_cairn/data/<path>.json`) so client-side `<Link>` navigations to static routes don't hit an SSR server.

### C. Why Defer RSC to Post-MVP?
- **Alternative**: Build an RSC Flight pipeline using `react-server-dom-webpack` or `react-server-dom-esm` now.
- **Disadvantage**: Requires maintaining a third Vite environment with `--conditions react-server`, custom Flight client/server reference manifests, and `'use client'`/`'use server'` bundler proxies—all on top of React packages explicitly marked as meta-framework-internal.
- **Evolution Path**: Because Cairn's route modules already separate `loader` (server) from `default` (component) and use Vite 8's multi-environment `createBuilder`, an optional `rsc` environment can be added in Phase 5 without breaking existing `loader` + `Component` routes.

## 3. Testing Strategy & Known Technical Risks

### Testing Strategy
- **Hydration Mismatch Tests**: Playwright tests running `cairn dev` and `cairn start` asserting zero React hydration warnings (`console.error` listener) across nested layouts, `Suspense` boundaries, and `devalue`-serialized dates/maps.
- **Streaming Tests**: Integration test with a slow `Suspense` boundary verifying that shell HTML arrives before the deferred boundary resolves.
- **SSG Tests**: Verify `cairn build` emits static `.html` + `.json` data files for `prerender = true` routes and serves them without invoking the SSR handler.

### Known Technical Risks
1. **HTTP Status Codes After Streaming Starts**: Once `renderToReadableStream` flushes the shell (`200 OK`), an error inside a nested `Suspense` boundary cannot change the HTTP status code. Mitigation: Route `loader`s run *before* `renderToReadableStream` so `404`/`401`/`500`/redirects are always reflected in HTTP status headers; nested `Suspense` errors render nearest `ErrorBoundary`.
2. **Dev CSS FOUC**: Without collecting CSS imports from `EnvironmentModuleGraph` during dev SSR, initial HTML renders unstyled until Vite's client JS injects `<style>`. Mitigation: Walk `ssrEnv.moduleGraph` (or `clientEnv.moduleGraph`) for `.css` imports of matched route files and emit `<link rel="stylesheet">` tags in `<Links />`.
