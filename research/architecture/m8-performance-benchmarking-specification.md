# Cairn M8 — Performance Benchmarking Specification

- **Status**: Proposed for Milestone 8 (M8)
- **Date**: 2026-12-31
- **Baseline**: Commit `08831b2` (`main`), M0–M7 complete.
- **Related ADRs**: `ADR-019-m8-bundle-diagnostics-and-benchmarking.md`.

---

## 1. Goals and Non-Goals

### Goals
1. Establish reproducible, honest performance measurements for Cairn across dev startup, HMR, production build, client JS/CSS payload, SSR latency/throughput, and memory usage.
2. Separate deterministic CI-gateable metrics (payload bytes) from hardware-sensitive timing metrics (dev startup, HMR, SSR RPS).
3. Define fair, apples-to-apples comparison fixtures against Vite-based React reference frameworks (React Router v7 framework mode, TanStack Start, and a minimal Vite 8 + React 19 baseline).
4. Publish reproducible results and hardware metadata under `docs/benchmarks/`.

### Non-Goals
- Building a continuous distributed benchmarking cluster or blocking PRs on noisy wall-clock timing thresholds in shared GitHub Actions runners.
- Making unverified marketing claims or comparing mismatched React versions / feature sets.

---

## 2. Metrics & Statistical Methodology

| Metric | Category | Cold vs. Warm | Repetitions | Statistic | CI Role |
|---|---|---|---|---|---|
| Initial client JS/CSS payload (raw, gzip, Brotli) | Deterministic | N/A | 1 (deterministic) | Exact bytes | **Regression gate** (budget) |
| Route-specific JS/CSS payload | Deterministic | N/A | 1 (deterministic) | Exact bytes | **Regression gate** (budget) |
| Production build duration (`cairn build`) | Timing | Cold (clean `dist/`) & Warm | 5 runs | Median (p50) + p95 | Informational |
| Dev server startup (`startDevServer()` + first `GET /`) | Timing | Cold (no `.vite/`) & Warm | 5 runs | Median (p50) + p95 | Informational |
| HMR update latency (file write -> HMR/reload event) | Timing | Warm | 20 edits | Median (p50) + p95 | Informational |
| SSR throughput (req/s) & latency | Runtime | Warm (5s warmup + 15s load) | 3 trials | Median RPS, p50, p95 | Controlled hardware / Informational |
| Memory usage (`rss`, `heapUsed`) | Runtime | Idle + post-load | 3 trials | Peak & steady-state | Informational |

### Noise, Compression Toolchain & Environment Control
- **Median (p50) and p95**: Always report median and p95 (never mean alone) to resist OS scheduler outliers.
- **Cold vs. Warm separation**: Cold runs clear `node_modules/.vite` and `dist/`; warm runs pre-execute one warmup cycle before measuring.
- **Compression toolchain metadata**: Compressed payload sizes (`gzipSync`, `brotliCompressSync`) can vary slightly across Node.js, zlib, and Brotli library versions. Benchmark reports MUST record `process.versions.node`, `process.versions.zlib`, and `process.versions.brotli`, keep CI byte budgets deterministic on the pinned CI runtime, and avoid comparing compressed measurements produced by materially different compression toolchains without noting that difference.
- **Controlled hardware**: Dev startup, HMR, and SSR throughput comparisons against external frameworks MUST run sequentially on the same idle machine (never in parallel) and record CPU model, RAM, OS, Node.js version, zlib/Brotli versions, and Vite version in `docs/benchmarks/`.

---

## 3. Initial Benchmark Suite & Fair Reference Fixtures

Keep the initial suite small (`benchmarks/` workspace-excluded or private script directory) with **one canonical 3-route fixture** replicated identically across:
1. **Cairn** (`ssr: true`)
2. **React Router v7** (Vite framework mode)
3. **TanStack Start** (Vite)
4. **Minimal Vite 8 + React 19 SSR** baseline

### Canonical 3-Route Fixture
- `/` — Static page with shared `_layout` and CSS stylesheet.
- `/users/[id]` — Dynamic route with server `loader` returning JSON `{ id, name }`.
- `/contact` — Route with `action` handling a form `POST`.
- All fixtures pin the same React (`19.3.x`) and Node.js (`>=22.12.0`) versions and disable unrelated analytics/middleware.

---

## 4. Storage & Publication

Store results in:
- `docs/benchmarks/m8-baseline.json` — Machine-readable metadata + raw/summary stats.
- `docs/benchmarks/m8-baseline.md` — Human-readable tables, hardware specs, and methodology notes.
