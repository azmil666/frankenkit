# ADR-019: M8 Bundle Diagnostics and Performance Benchmarking

- **Status**: Proposed for Milestone 8 (M8)
- **Date**: 2026-12-31
- **Baseline**: Commit `08831b2` (`main`), M0–M7 complete.
- **Related**: `m8-bundle-diagnostics-specification.md`, `m8-performance-benchmarking-specification.md`, `ADR-009`.

---

## Context

M8 requires route-level bundle diagnostics in `cairn build` and reproducible performance benchmarks across dev startup, HMR, build time, bundle payload, and SSR throughput.

## Decisions

1. **Single-Pass Bundle Diagnostics from In-Memory Rolldown Outputs**:
   - `@cairn/vite` computes `CairnBundleDiagnostics` directly from Vite 8's in-memory Rolldown `OutputChunk` (`isEntry`, `facadeModuleId`, `imports`, `dynamicImports`, `viteMetadata.importedCss`, `modules`) and `OutputAsset` arrays returned by `buildProject()`, using `node:zlib` (`gzipSync`, `brotliCompressSync`), without requiring `.vite/manifest.json` on disk (which defaults to `false` for SPA builds), without forcing manifest emission, and without extra bundler passes or analyzer dependencies.
   - Reports five distinct, non-double-counted metrics: (1) Initial entry payload, (2) Route-exclusive payload, (3) Shared payload, (4) Route-reachable eager payload, and (5) Lazy/dynamic payload, alongside deduplicated application totals.
   - Output is exposed via `cairn build --diagnostics` (console table) and `--diagnostics-json` (JSON), deferring elaborate HTML visualizers.

2. **Deterministic Byte Gates vs. Informational Timing Benchmarks**:
   - Deterministic client payload byte budgets may gate CI, whereas hardware-sensitive timings (dev startup, HMR latency, `cairn build` duration, SSR RPS/p95) are recorded as informational medians (p50) and p95 across controlled sequential runs and published under `docs/benchmarks/` with Node.js, `process.versions.zlib`, and `process.versions.brotli` metadata.

## Consequences

- **Positive**: Works identically for SPA (`ssr: false`) and SSR (`ssr: true`) builds without altering build outputs, zero new runtime dependencies, clear 5-way route attribution, and no flaky CI wall-clock gates on shared runners.
- **Negative / Risks**: Comparative framework benchmarks require maintaining parity fixtures on controlled hardware outside shared CI runners, and compressed byte sizes can vary slightly across Node/zlib/Brotli versions.
