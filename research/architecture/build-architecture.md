# Build Architecture

This document covers Cairn's Vite 8 build pipeline, code splitting, asset handling, compiler transforms, and plugin architecture.

## 1. Existing Implementations
- **Vite 8 (`references/vite/packages/vite/src/node/build.ts`)**: Replaces Rollup + esbuild with **Rolldown (`~1.6.0`)** and **LightningCSS**. Introduces `createBuilder()` and `builder.buildApp()` to coordinate multi-environment builds (`client`, `ssr`, etc.) where each `BuildEnvironment` produces its own `Manifest` (`build.ts:1899`).
- **React Router (`references/react-router/packages/react-router-dev/vite/build.ts`, `route-chunks.ts`)**: Uses `vite.createBuilder()` + `builder.buildApp()`, building `client` first and server environments second, and splits route modules into separate client chunks.
- **Astro (`references/astro/packages/astro/src/core/build/static-build.ts`)**: Runs `buildEnvironments` via Vite 8 + Rolldown, building SSR/prerender first and client second when client inputs depend on server discovery.

## 2. Recommended Cairn Build Pipeline

Cairn uses **Vite 8 `createBuilder()` + Rolldown** with two primary environments (`client` and `ssr`) and an optional post-build SSG prerender pass.

```mermaid
flowchart LR
  Scan["1. Scan app/routes/\n& Generate .cairn/types/"] --> Client["2. Build 'client' Env\n(Rolldown + Code Splitting + Assets)"]
  Client --> SSR["3. Build 'ssr' Env\n(Rolldown + Virtual Server Manifest)"]
  SSR --> SSG["4. SSG Prerender Pass\n(react-dom/static prerender() for prerender=true)"]
  SSG --> Adapter["5. Adapter Hook\n(Emit @cairn/node or platform entry)"]
```

### Environment Configuration (`@cairn/vite`)
1. **`client` Environment**:
   - `build.outDir`: `dist/client`
   - `build.manifest`: `true` (emits `.vite/manifest.json` mapping route chunks to hashed JS/CSS assets)
   - `rolldownOptions.input`: `virtual:cairn/client-entry` (plus each route's client-split module for optimal code splitting)
   - **Transforms**:
     - Strip `SERVER_ONLY_ROUTE_EXPORTS` (`loader`, `action`, `headers`, `middleware`) + dead-code-eliminate unused server imports.
     - Transform `defineServerFn(...)` into `createClientRpc(id)`.
     - Resolve `cairn/server-only` -> **build error**.
2. **`ssr` Environment**:
   - `build.outDir`: `dist/server`
   - `build.ssr`: `true`
   - `rolldownOptions.input`: `virtual:cairn/server-entry`
   - **Transforms**:
     - Transform `defineServerFn(...)` into `createServerRpc(id, fn)` / `createSsrRpc(id)`.
     - Resolve `cairn/client-only` -> **build error**.
     - Embeds `virtual:cairn/client-manifest` (read from `client` build's `environment.manifest`!) so SSR knows the exact hashed `<script>` and `<link rel="stylesheet">` URLs for every matched route.
3. **Why Build `client` Before `ssr`?**
   - Unlike Astro (which discovers `client:*` islands inside `.astro` templates), Cairn's route tree is known statically from `app/routes/`. Building `client` first lets `ssr` read `client`'s exact hashed asset manifest directly in memory without a two-pass hack.

## 3. Code Splitting & Asset Handling

- **Automatic Per-Route Code Splitting**:
  - `virtual:cairn/client-entry` registers lazy `() => import('...')` loaders for each route's client chunk.
  - Rolldown automatically splits shared vendor chunks (`react`, `react-dom`, `@cairn/router`) and per-route JS/CSS chunks.
  - On initial SSR, `@cairn/react` emits `<link rel="modulepreload">` for the matched route chunks + `client-entry` so hydration starts immediately without a request waterfall.
- **Asset & CSS Handling**:
  - Delegated 100% to Vite 8 + Rolldown + LightningCSS (CSS Modules, Tailwind, PostCSS, SVG/font/image asset hashing under `dist/client/assets/`).

## 4. Plugin Architecture (`CairnPlugin`)

For MVP, Cairn keeps its plugin surface minimal and composable:
- Users configure standard Vite plugins in `vite.config.ts` alongside `cairn()`.
- `CairnPlugin` hooks (inspired by Astro's `AstroIntegration` lifecycle, scoped to Cairn's needs):
  - `routesResolved(routes)`: inspect or inject virtual/programmatic routes.
  - `buildStart(config)` / `buildDone({ clientManifest, outDir })`: used by deployment adapters (`@cairn/node`, future Cloudflare/Vercel adapters).

## 5. Testing Strategy & Known Technical Risks

### Testing Strategy
- **Build Output Assertions**: Run `cairn build` on `examples/basic` and assert:
  - `dist/client/.vite/manifest.json` contains separate hashed chunks per route.
  - No server-only strings/secrets from `loader` or `defineServerFn` appear anywhere in `dist/client/**/*.js`.
  - `dist/server/` contains a self-contained runnable ESM server bundle.
- **Bundle Size Budget**: Track client runtime overhead (`@cairn/router` + `@cairn/react/client`) in CI.

### Known Technical Risks
1. **Vite 8 Beta / `@experimental` API Churn**: `createBuilder`, `builder.buildApp`, and `applyToEnvironment` are marked `@experimental` in Vite `8.5.0-beta.0` (`references/vite/packages/vite/src/node/build.ts:1998`, `plugin.ts:248`). Mitigation: Isolate all Vite Environment API calls inside `@cairn/vite` behind internal wrappers (similar to `references/react-router/packages/react-router-dev/vite/vite.ts`).
2. **Externalized vs Bundled SSR Dependencies**: In `ssr` builds, `react` and `react-dom` should be externalized for Node (`ssr.external`) or bundled for Edge adapters (`ssr.noExternal: true`). `@cairn/vite` must respect adapter `ssr` preferences.
