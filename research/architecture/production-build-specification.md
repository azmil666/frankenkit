# Cairn M4 — Production Build Architecture & Technical Specification

- **Status**: Proposed for M4 Implementation
- **Milestone**: M4 — Production Build
- **Prerequisite Milestones**: M1 (Foundation), M2 (Dev Engine), M3 (File-Based Routing & Typegen)
- **Deferred Milestones**: M5 (SSR, Hydration, `loader`/`action`, `defineServerFn`, `cairn start`)

---

## 1. Executive Summary & Architectural Alignment

Cairn M1–M3 established a client-side React 19 + TypeScript framework built on Vite 8 (`8.4.6`), `@cairn/core`, `@cairn/router`, `@cairn/vite`, `@cairn/cli`, and `create-cairn`.

In M4, `cairn build` produces an optimized, static-hostable production bundle for Cairn's client-side routed React application using Vite 8 + Rolldown. Because server-side rendering (`@cairn/server`, `@cairn/react`), `loader`/`action` route exports, `defineServerFn`, and `cairn/server-only` belong to **M5**, M4 does **not** implement SSR or server-export AST stripping. Instead, M4 delivers the complete client production build pipeline and isolates it behind `@cairn/vite` abstractions so M5 can layer `ssr` environment builds onto the same configuration and CLI surface without breaking changes.

---

## 2. M4 Scope & Explicit Exclusions

### Included in M4

- `cairn build` CLI command (`--root`, `--out-dir`, `--base`, `--mode`, `--sourcemap`, `--no-minify`, `--help`).
- Programmatic `buildProject(options)` API in `@cairn/vite`.
- Automatic route scanning, validation, and `.cairn/types/` generation during `buildStart` (and via `cairn typegen`).
- Production `virtual:cairn/routes` bundling with Rolldown lazy per-route code splitting and shared vendor/common chunks.
- Static asset, CSS, font, image, and `public/` directory handling via Vite 8 + Rolldown + LightningCSS.
- Configurable `outDir`, `base` (public path), `sourcemap`, `minify`, `emptyOutDir`, and `manifest` in `cairn.config.ts`.
- Actionable build diagnostics and non-zero exit codes on invalid routes or bundler errors.
- Updated `create-cairn` templates and `examples/basic` scripts to use `cairn build`.

### Explicitly Deferred to M5+

- Multi-environment `ssr` + `client` builds (`createBuilder()` / `builder.buildApp()`).
- Server-only AST export stripping (`loader`, `action`, `headers`, `middleware`) and 3-way `defineServerFn` transforms (these primitives do not exist until M5).
- `cairn/server-only` and `cairn/client-only` virtual module guards.
- `react-dom/server` SSR, `hydrateRoot`, `react-dom/static` SSG prerendering, `@cairn/node`, and `cairn start`.
- `cairn preview` CLI command (projects continue using `vite preview` in `package.json`).

---

## 3. Build Lifecycle

```mermaid
flowchart TD
  CLI["cairn build [options]"] --> LoadCfg["1. loadCairnConfig(root, { command: 'build', mode })"]
  LoadCfg --> MergeOpts["2. Apply CLI overrides (--out-dir, --base, --sourcemap, --no-minify)"]
  MergeOpts --> ViteBuild["3. @cairn/vite buildProject() -> Vite 8 build()"]
  ViteBuild --> BuildStart["4. cairn:routes buildStart: scanRoutes() + validate + generateRouteTypes()"]
  BuildStart --> ResolveVirtual["5. resolveId / load virtual:cairn/routes"]
  ResolveVirtual --> Rolldown["6. Rolldown bundles index.html, entry, lazy route chunks, CSS & assets"]
  Rolldown --> Output["7. Emit <outDir>/ (dist/ by default)"]
```

### Key Lifecycle Guarantees

1. **Build-mode config loading**: `loadCairnConfig(root, { command: 'build', mode })` passes `command: 'build'` and `mode` (default `'production'`) to Vite's `loadConfigFromFile`.
2. **Pre-bundle route validation**: `cairn:routes` runs `generateRouteTypes()` in `buildStart` before Rolldown emits any output. Invalid routes fail immediately with `CairnError`.
3. **Deterministic virtual module**: `virtual:cairn/routes` resolves from the freshly scanned `RouteManifest` and emits lazy `() => import(...)` loaders for every route, layout, error boundary, and not-found boundary.
4. **No dev-only watchers**: `configureServer` is skipped during `build`; no file watchers or HMR timers are created.

---

## 4. Configuration Contract (`@cairn/core` & `@cairn/vite`)

Extend `CairnConfig` in `packages/cairn-core/src/index.ts`:

```ts
export interface CairnBuildConfig {
  /** Emit source maps (`true`, `false`, `'inline'`, or `'hidden'`). Defaults to `false`. */
  readonly sourcemap?: boolean | 'inline' | 'hidden';
  /** Minify JS/CSS output. Defaults to `true`. */
  readonly minify?: boolean;
  /**
   * Empty `outDir` before writing build output. Defaults to `undefined`, letting Vite's native
   * behavior apply (empties `outDir` when inside `projectRoot`, and protects directories outside
   * `projectRoot` unless explicitly set to `true`).
   */
  readonly emptyOutDir?: boolean;
  /** Emit `.vite/manifest.json` in `outDir`. Defaults to `false`. */
  readonly manifest?: boolean;
}

export interface CairnConfig {
  readonly routesDir?: string;
  readonly outDir?: string;
  /** Public base path when served in production. Defaults to `'/'`. */
  readonly base?: string;
  readonly server?: CairnServerConfig;
  readonly build?: CairnBuildConfig;
}
```

### Validation Rules (`validateConfig` & Root-Safety Checks)

- `base`: if provided, must be a non-empty string (passed directly to Vite `base`).
- `outDir`: must be a non-empty string; additionally, resolved `outDir === projectRoot` (`path.resolve(root, outDir) === path.resolve(root)`) must be rejected with `CairnError` (`CAIRN_INVALID_CONFIG`) so a build can never empty or overwrite the project root itself.
- `build`: if provided, must be a plain object with only `sourcemap`, `minify`, `emptyOutDir`, `manifest`.
  - `sourcemap`: `boolean | 'inline' | 'hidden'`
  - `minify`: `boolean`
  - `emptyOutDir`: `boolean` (defaults to `undefined` so Vite cleans `outDir` inside `projectRoot` and protects directories outside `projectRoot` unless explicitly overridden)
  - `manifest`: `boolean`
- Unknown keys throw `CairnError` with code `CAIRN_INVALID_CONFIG`.

### Vite Config Precedence & `cairn.config.ts` / `vite.config.ts` Wiring

- **With `vite.config.*`**: Consistent with `startDevServer()` in `packages/cairn-vite/src/dev-server.ts`, when a `vite.config.*` file exists, `buildProject()` delegates plugin registration to `vite.config.*` rather than silently merging two independent config files. Projects using `cairn.config.ts` alongside `vite.config.ts` must explicitly wire it via `cairn({ config: cairnConfig })`.
- **Without `vite.config.*`**: `buildProject()` loads `cairn.config.*` via `loadCairnConfig(root, { command: 'build', mode })` and passes `[cairn({ config: loaded.config })]` to `vite.build()`.
- **`foundationPlugin.config` defaults** (explicit `vite.config.*` properties take precedence over `cairn.config.ts`, which takes precedence over Cairn defaults):
  - `base`: `userConfig.base ?? resolved.base`
  - `build.outDir`: `userConfig.build?.outDir ?? resolved.outDir`
  - `build.sourcemap`: `userConfig.build?.sourcemap ?? resolved.build.sourcemap`
  - `build.minify`: `userConfig.build?.minify ?? resolved.build.minify`
  - `build.emptyOutDir`: `userConfig.build?.emptyOutDir ?? resolved.build.emptyOutDir`
  - `build.manifest`: `userConfig.build?.manifest ?? resolved.build.manifest`
- **`mode` precedence**: CLI `--mode` takes precedence; otherwise the applicable Vite configuration `mode` is used; otherwise `'production'`.
- **CLI overrides**: `--out-dir`, `--base`, `--mode`, `--sourcemap`, and `--no-minify` override both `cairn.config.ts` and `vite.config.ts` via `inlineConfig` passed to `vite.build()`.

---

## 5. CLI Contract (`@cairn/cli`)

### Command Signature

```text
cairn build [options]

Options:
  --root <dir>       Project root directory (defaults to cwd)
  --out-dir <dir>    Output directory relative to root (overrides config)
  --base <path>      Public base path (defaults to '/')
  --mode <mode>      Build mode (defaults to 'production')
  --sourcemap        Generate source maps
  --no-minify        Disable output minification
  -h, --help         Show this help message
```

### Behavior & Exit Codes

- Prints a concise build start/completion summary (output directory and elapsed time).
- Exits `0` on success.
- Exits `1` with actionable error output to `stderr` on invalid flags, invalid `cairn.config.ts`, invalid routes, or Vite/Rolldown build failures.

### TypeScript Validation Trade-Off (`tsc --noEmit`)

`cairn build` runs `generateRouteTypes()` (producing fresh `.cairn/types/`) and executes the Vite/Rolldown bundle, but does **not** automatically spawn `tsc --noEmit`.
- **Important**: Running `cairn build` directly does **not** guarantee TypeScript type safety; route type generation (`cairn typegen`), type checking (`tsc --noEmit`), and bundling (`cairn build`) are separate responsibilities.
- **Rationale**: Matches Vite's own separation of concerns, keeps `cairn build` fast, and avoids fragile assumptions about project `tsconfig.json` structure or `typescript` binary resolution.
- **Recommended project scripts**: Generated projects (`create-cairn`) and `examples/basic` use `"typecheck": "cairn typegen && tsc --noEmit"` and `"build": "cairn typegen && tsc --noEmit && cairn build"`.

---

## 6. Production Output Contract

For a default build (`outDir: 'dist'`, `base: '/'`), `cairn build` produces:

```text
dist/
├── index.html                    # Entry HTML with hashed <script> and <link> tags
├── assets/
│   ├── index-<hash>.js           # Client entry + shared runtime (@cairn/router, react, react-dom)
│   ├── _layout-<hash>.js         # Lazy layout chunk(s)
│   ├── <route>-<hash>.js         # Per-route lazy JS chunks (code-split by Rolldown)
│   ├── index-<hash>.css          # Extracted CSS chunks
│   └── <asset>-<hash>.<ext>      # Hashed static assets (images, fonts, etc.)
└── .vite/manifest.json           # Optional (when build.manifest: true)
```

### How `virtual:cairn/routes` & `base` Work in Production

1. In development, `generateVirtualRoutesModule()` emits `() => import("/abs/path/to/app/routes/about.tsx")`.
2. During `vite build`, Rolldown resolves each `() => import(...)` at **build time**, bundles each route/layout/error/not-found file into a separate hashed chunk under `dist/assets/`, and rewrites the dynamic imports to relative chunk imports (e.g. `() => import("./about-<hash>.js")`).
3. No absolute filesystem paths or Node-only imports (`node:*`, `@cairn/router/scanner`, `@cairn/router/typegen`) appear in the emitted client bundle.
4. The embedded `manifest` JSON preserves all `RouteManifest` metadata (`id`, `path`, `segments`, `paramNames`, `parentId`, `layoutIds`, `errorId`, `notFoundId`, `isIndex`), keeping `<CairnRouter manifest={routes.manifest} modules={routes.modules} />` identical between `cairn dev` and `cairn build`.
5. When `app/routes/` is empty or missing, `EMPTY_ROUTE_MANIFEST` is emitted and `cairn build` still succeeds if `index.html` and `src/App.tsx` are valid.
6. **`base` scope in M4**: `base` controls Vite-generated HTML `<script>`/`<link>` tags, JS chunk URLs, CSS URLs, and static asset URLs. M4's `CairnRouter` remains root-mounted and matches `window.location.pathname` directly against route paths; router `basename` support for subpath-mounted routing is explicitly deferred to a later milestone.

---

## 7. Vite 8 Integration (`@cairn/vite`)

### Why `vite.build()` Behind `buildProject()` (and Not `createBuilder()` Yet)

In Vite `8.4.6` (`node_modules/vite/dist/node/index.d.ts`):
- `build(inlineConfig?: InlineConfig): Promise<RolldownOutput | RolldownOutput[] | RolldownWatcher>` is **stable** and executes the full single-environment (`client`) production build.
- `createBuilder()` and `BuildEnvironment.manifest` are marked `@experimental` and exist specifically to coordinate multi-environment builds (`client` + `ssr`).

In M4, `@cairn/vite` exports `buildProject(options?: BuildProjectOptions): Promise<BuildProjectResult>` wrapping `vite.build()`. In M5, when `ssr` is introduced, `buildProject()` can transition internally to `createBuilder()` without changing `@cairn/cli` or user-facing APIs.

### Plugin Hook Updates (`packages/cairn-vite/src/plugin.ts`)

- `foundationPlugin.config(userConfig)`: applies `base` and `build` defaults (`outDir`, `sourcemap`, `minify`, `emptyOutDir`, `manifest`) alongside existing `server` defaults.
- `routesPlugin.buildStart()`: **unconditionally** calls `await enqueueSync(false)` on every build (even if `currentVirtualCode` is already populated) so repeated programmatic builds never reuse stale `currentVirtualCode` or stale route manifests, and invalid routes always fail before bundling.
- `routesPlugin.load(id)`: returns `currentVirtualCode` (calling `await enqueueSync(false)` if not yet initialized).

---

## 8. Error Handling & Edge Cases

| Failure Mode | Phase | Behavior |
| :--- | :--- | :--- |
| Invalid `cairn.config.ts`, `outDir === projectRoot`, or unknown CLI flag | Pre-build | Throws `CairnError` (`CAIRN_INVALID_CONFIG`) / CLI error; exits `1` before touching `outDir`. |
| Invalid route filename or conflicting routes | `buildStart` | `generateRouteTypes()` throws `CairnError` (`CAIRN_INVALID_ROUTE`); build aborts before Rolldown writes output; exits `1`. |
| Missing import / syntax error / missing asset | Rolldown transform/bundle | Vite/Rolldown rejects `build()`; formatted error printed to `stderr`; exits `1`. If this occurs after `emptyOutDir` cleared `outDir`, partial output may remain on disk, so the non-zero exit code ensures CI/deploy scripts never treat partial output as a successful build. |
| Missing `routesDir` | `buildStart` | Uses `EMPTY_ROUTE_MANIFEST`; build succeeds if `index.html` entry is valid. |
| Stale files in `outDir` | Before emit | Controlled by `build.emptyOutDir` (defaults to `undefined` for Vite's native inside-`root` cleanup and outside-`root` protection). |

---

## 9. Package Boundaries & Deployment Compatibility

- **`@cairn/core`**: Adds `CairnBuildConfig`, `base`, and `build` validation. Zero runtime dependencies.
- **`@cairn/router`**: Requires **no** production-specific API changes; existing `CairnRouter`, `matchRoutes`, `RouteManifest`, and `RouteModuleRegistry` already consume lazy `() => import(...)` loaders.
- **`@cairn/vite`**: Node/build-only. Exports `buildProject` and updated `loadCairnConfig`. Never imported by browser runtime code.
- **`@cairn/cli`**: Adds `cairn build` delegating to `@cairn/vite`'s `buildProject`.
- **`create-cairn`**: Updates generated `package.json` `"build"` script from `vite build` to `cairn build` (while keeping `cairn typegen && tsc --noEmit && cairn build` and `preview: "vite preview"`).
- **Static Hosting & `vite preview`**: Output in `dist/` is 100% static (HTML + hashed JS/CSS/assets) and compatible with any static host or CDN. Because M4 produces a client-side SPA (with root-mounted `CairnRouter` matching `window.location.pathname` directly), static hosts must configure an SPA fallback to `index.html` for direct navigation to nested routes (e.g. `/about`, `/docs/intro`), and production output should be verified locally using `vite preview`.

---

## 10. M4 Implementation Phases

1. **Phase 4.1 — Core Config, Build API & Core Build Tests**:
   - Add `base` and `build` (`CairnBuildConfig` with `emptyOutDir` defaulting to `undefined`) to `@cairn/core`, reject `outDir === projectRoot`, and add config validation unit tests.
   - Update `loadCairnConfig` in `@cairn/vite` to accept `{ command, mode }`.
   - Implement `buildProject()` in `@cairn/vite` + `foundationPlugin` / unconditional `routesPlugin.buildStart` updates.
   - Add core real-build integration tests using `buildProject()` on a minimal Cairn app, verifying generated `index.html` and emitted route chunks.
2. **Phase 4.2 — CLI, Template Integration & CLI Build Tests**:
   - Add `cairn build` to `@cairn/cli` (`--root`, `--out-dir`, `--base`, `--mode`, `--sourcemap`, `--no-minify`).
   - Update `create-cairn` and `examples/basic` `"build"` scripts to `cairn typegen && tsc --noEmit && cairn build` + update `create-cairn` tests.
   - Add CLI integration tests exercising the real `cairn build` command, CLI arguments, and exit behavior.
3. **Phase 4.3 — Build Matrix, Asset & `vite preview` E2E Verification**:
   - Add integration tests for `base` and `outDir` behavior, static asset handling and sourcemaps, special route boundaries (`_layout`, `_error`, `_not-found`, route groups, dynamic/catch-all), invalid route build failures, and `examples/basic` production build verification.
   - Add Playwright E2E verification against the actual `vite preview` workflow serving built `dist/` output, including client-side navigation, lazy chunk loading, CSS, back/forward, and direct navigation to a nested route (with SPA fallback).

---

## 11. Risks & Mitigations

1. **Static host SPA routing**: Direct visits to `/about` on a static host require rewrite-to-`index.html` rules on the host (standard for SPAs until M5 SSR). Documented clearly.
2. **Large `examples/basic` or template drift**: Keep `create-cairn` and `examples/basic` scripts and `tsconfig.json` aligned and covered by tests.
3. **Future M5 `createBuilder()` transition**: Isolated inside `@cairn/vite` `buildProject()` so CLI and user configs remain stable.
