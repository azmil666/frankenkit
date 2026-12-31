# FrankenKit Performance Benchmark Suite

Isolated 3-route parity fixtures (`/`, `/users/[id]`, `/contact`) comparing:

- **FrankenKit (`ssr: true`)**
- **React Router v7 (Vite SSR)**
- **TanStack Start (Vite)**
- **Minimal Vite 8 + React 19 SSR**

## Commands

```bash
# 1. Build FrankenKit workspace packages first (from repo root)
pnpm build

# 2. Install isolated benchmark dependencies (not part of pnpm workspace)
pnpm --dir benchmarks install --ignore-workspace

# 3. Validate deterministic FrankenKit bundle payload budgets (also runs in CI)
pnpm bench:budgets

# 4. Run a fast smoke check across all 4 frameworks and all categories
node benchmarks/runner.mjs --smoke

# 5. Run a single benchmark category or framework
node benchmarks/runner.mjs --category startup
node benchmarks/runner.mjs --category hmr
node benchmarks/runner.mjs --category build
node benchmarks/runner.mjs --category ssr
node benchmarks/runner.mjs --category payload
node benchmarks/runner.mjs --only frankenkit

# 6. Regenerate the full M8 baseline artifacts (docs/benchmarks/m8-baseline.{json,md})
node benchmarks/runner.mjs --write-baseline
```
