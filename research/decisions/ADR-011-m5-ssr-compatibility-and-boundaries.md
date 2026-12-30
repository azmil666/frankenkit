# ADR-011: M5 Backwards Compatibility & MVP Module Boundaries

- **Status**: Accepted (Implemented in M5)
- **Date**: 2026-12-28

## Context

Existing M1–M4 Cairn applications are client-only SPAs (`src/App.tsx`, `<CairnRouter>`, `cairn dev`, `cairn build`, static `dist/`). Introducing SSR in M5 must not break existing applications, and M5 MVP must enforce server/client module boundaries without premature compiler complexity.

## Decision

1. **Make SSR opt-in via `ssr?: boolean` in `CairnConfig` (default `false`)**:
   - Applications without `ssr: true` retain exact M1–M4 `cairn dev` and `cairn build` behavior.
   - `ssr: true` enables dev SSR middleware, `dist/client/` + `dist/server/` multi-environment builds, and `cairn start`.
   - **Rejected alternative**: Switching all existing `cairn.config.ts` projects to SSR by default (would break existing `src/App.tsx` SPA entrypoints and static-host deployments).
2. **Enforce `cairn/server-only`, `cairn/client-only`, `*.server.*`, and `*.client.*` via Vite environment `resolveId` guards in M5 MVP**:
   - Detects both direct and transitive imports across shared utility modules in `client` or `ssr` environments.
   - Defers AST export stripping (`loader`, `action`, `headers`, `middleware`) and 3-way `defineServerFn` transforms until those data-layer primitives are introduced after the SSR foundation.
   - **Rejected alternative**: Implementing Babel/Rolldown AST transforms in M5 MVP before `loader`/`action`/`defineServerFn` exist.
3. **Preload matched lazy route/layout chunks in `hydrateCairn()` before `hydrateRoot()`**:
   - Ensures `@cairn/router`'s lazy `() => import(...)` modules are resolved before React hydrates, preventing hydration mismatches without rewriting M3's manifest format.
4. **Support `base` in `@cairn/router` for server/browser parity**:
   - Add `base?: string` (default `'/'`) to `CreateRouterOptions` and `CairnRouter` so server matching and client navigation handle non-root `base` identically.

## Consequences

- **Positive**: Zero breaking changes for M1–M4 apps, transitive boundary enforcement via Vite's module graph, no premature AST compiler complexity, and identical route matching on server and client.
- **Negative / Risks**: Users opting into `ssr: true` must guard any Node-only imports with `cairn/server-only` or `.server.*` filenames until automatic route-export stripping arrives with `loader`/`action`.
