# ADR-009: M4 Production Build Architecture & Scope

- **Status**: Accepted (Implemented in M4)
- **Date**: 2026-12-28
- **Supersedes / Refines**: Refines M4 staging of `ADR-004-build-system.md`

## Context

`ADR-004` established Vite 8 + Rolldown as Cairn's build system and defined server/client AST boundary transforms (`loader`, `action`, `defineServerFn`, `cairn/server-only`) alongside multi-environment `createBuilder()` (`client` + `ssr`).

In Cairn's milestone sequence, M1–M3 delivered the client-side React 19 + file-based routing foundation, while SSR, `loader`/`action`, `defineServerFn`, and `@cairn/server`/`@cairn/react` are scoped to **M5**. Therefore, M4 must deliver a complete, production-ready client build without prematurely implementing M5 server primitives.

## Decision

1. **Use stable `vite.build()` behind `@cairn/vite`'s `buildProject()` wrapper for M4**:
   - M4 builds a single `client` environment producing `<outDir>/index.html`, lazy route chunks, shared vendor chunks, CSS, and hashed static assets.
   - `@experimental` `createBuilder()` / `builder.buildApp()` is deferred to M5 when the `ssr` environment is introduced, preserving `buildProject()` as the stable internal/public boundary.
2. **Defer AST server-export stripping and `cairn/server-only` to M5**:
   - Because `loader`, `action`, `defineServerFn`, and `ssr` do not exist in M4, AST boundary transforms are deferred to M5 alongside those APIs.
3. **Expose `cairn build` in `@cairn/cli` without implicit `tsc`**:
   - `cairn build` runs `loadCairnConfig(..., { command: 'build', mode })`, `buildStart` route scanning/validation + `.cairn/types/` generation, and Vite/Rolldown bundling.
   - TypeScript type-checking (`tsc --noEmit`) remains explicit in project `"typecheck"` and `"build"` scripts (`cairn typegen && tsc --noEmit && cairn build`), matching Vite's separation of concerns.
4. **Extend `CairnConfig` in `@cairn/core` with `base` and `build`**:
   - Add `base?: string` and `build?: { sourcemap?, minify?, emptyOutDir?, manifest? }` with strict `validateConfig()` checks.

## Consequences

- **Positive**: M4 stays small, deterministic, and built on Vite 8's stable `build()` API; `CairnRouter` and `virtual:cairn/routes` work identically in dev and production with zero duplicate routing systems.
- **Negative / Risks**: Static-hosted SPAs require host fallback to `index.html` for deep links until M5 SSR is implemented.
