# Cairn M8 — Route-Level Bundle Diagnostics Specification

- **Status**: Proposed for Milestone 8 (M8)
- **Date**: 2026-12-31
- **Baseline**: Commit `08831b2` (`main`), M0–M7 complete.
- **Related ADRs**: `ADR-019-m8-bundle-diagnostics-and-benchmarking.md`, `ADR-009-m4-production-build.md`.

---

## 1. Existing Build Pipeline & Manifest Independence

Inspection of `packages/cairn-core/src/index.ts` (`L26`), `packages/cairn-vite/src/build.ts` (`L160-L283`), and `packages/cairn-vite/src/manifest.ts` (`L1-L134`) shows:
- `build.manifest` defaults to `false` for `ssr: false` SPA builds (only `ssr: true` forces `manifest: true` on `environments.client`).
- `buildProject()` already returns `output: CairnBuildOutput` (Rolldown `RollupOutput | RollupOutput[]` containing in-memory `OutputChunk` and `OutputAsset` objects) for **both** SPA and SSR builds.
- **Design**: Derive bundle diagnostics directly from the in-memory Rolldown `OutputChunk` and `OutputAsset` arrays returned by `buildProject()`, without requiring `.vite/manifest.json` on disk, without forcing `manifest: true` on SPA builds, and without extra bundler passes or third-party dependencies (computing gzip/Brotli sizes via `node:zlib` `gzipSync` / `brotliCompressSync`).

### Extracting the Asset Graph from Rolldown Output
1. **Initial entry chunk**: Identify via `OutputChunk.isEntry === true` (and its transitive `OutputChunk.imports` and `OutputChunk.viteMetadata.importedCss`).
2. **Route & layout chunks**: Match `OutputChunk.facadeModuleId` (and `OutputChunk.moduleIds`) against the discovered `RouteManifest` entries (`routes`, `layouts`, `errors`, `notFounds`), traversing `OutputChunk.imports` for eager dependencies and `OutputChunk.dynamicImports` for lazy splits.
3. **CSS & asset lookup**: Resolve CSS filenames from `OutputChunk.viteMetadata.importedCss` against emitted `OutputAsset` entries (`fileName` -> `source` buffer).

---

## 2. Five Distinct Bundle Payload Metrics

To prevent ambiguity and double-counting, every diagnostic report defines five distinct metrics (with raw, gzip, and Brotli byte sizes, counting each unique emitted asset at most once within any metric):

1. **Initial entry payload**: Assets (`OutputChunk` JS and `OutputAsset` CSS) required by the initial application entry (`isEntry` chunk plus its transitive `imports` and `importedCss`).
2. **Route-exclusive payload**: Eagerly reachable assets (`imports` + `importedCss`) attributable exclusively to a single route (not reachable from the initial entry or any other route's eager graph).
3. **Shared payload**: Eagerly reachable assets used by two or more routes (excluding the initial entry payload), listed once in a `sharedChunks` table with `referencedBy: string[]`.
4. **Route-reachable eager payload**: Total eager payload needed when visiting a given route — the deduplicated union of the initial entry payload, the route's shared assets, and the route's exclusive assets — **excluding** lazy `dynamicImports`.
5. **Lazy/dynamic payload**: Assets reachable only through `OutputChunk.dynamicImports` and not part of the route's initial eager payload.

### Application Totals
- `totals.uniqueClientAssets`: Sum of every unique emitted client JS/CSS `OutputChunk` / `OutputAsset` counted **once** (never summing shared chunks per route into the application total).

---

## 3. Dependency & Duplicate Detection

- Aggregate `OutputChunk.modules` (`renderedLength`) by package name (`node_modules/<pkg>` or `@scope/pkg`, vs. `(app)` for project source).
- Surface top contributing dependencies per chunk/route, noting that `renderedLength` reflects pre-minification/module-level contribution rather than post-gzip per-module attribution.
- Flag **duplicate package names** when the same package name appears under two distinct `node_modules/<pkg>` directory paths in `OutputChunk.modules`.

---

## 4. CLI & Output Design

Avoid an elaborate HTML UI in M8. Provide:
1. **Console summary (`cairn build --diagnostics`)**: Compact table showing Entry, Shared, and per-route Exclusive / Route-Reachable / Dynamic JS+CSS (`raw`, `gzip`, `brotli`) plus top dependencies and duplicate warnings.
2. **Machine-readable JSON (`cairn build --diagnostics-json [path]`, default `.cairn/bundle-diagnostics.json`)**: Stable schema consumed by M8 benchmark scripts and CI budget checks.
3. **Programmatic API**: `BuildProjectOptions.diagnostics?: boolean` and `BuildProjectResult.diagnostics?: CairnBundleDiagnostics` in `@cairn/vite`.
