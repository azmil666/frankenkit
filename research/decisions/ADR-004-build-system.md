# ADR-004: Build System & Module Boundaries

- **Status**: Accepted (Refined by `ADR-009`, `ADR-011`, `ADR-013`; Implemented in M4–M6, `headers`/`middleware` Deferred to M7, `defineServerFn` Deferred to M9)
- **Date**: 2026-12-28

## Context
Full-stack React frameworks must guarantee that server-only code (`loader`, `action`, `defineServerFn`, database clients, secrets) never leaks into client browser bundles, while preserving seamless DX in a single route file.

## Decision
1. Use **Vite 8 `createBuilder()` + `builder.buildApp()`** with two environments: `client` (built first, emitting `.vite/manifest.json`) and `ssr` (built second, consuming `client` manifest).
2. Enforce **compile-time server/client boundaries** in `@cairn/vite`:
   - Strip `loader`, `action`, `headers`, and `middleware` exports + unreferenced imports from `client` bundles via AST dead-code elimination.
   - Transform `defineServerFn()` into 3-way targets (`server-rpc`, `client-rpc`, `ssr-rpc`).
   - Fail builds on illegal imports of `cairn/server-only` (in `client`) or `cairn/client-only` (in `ssr`).

## Evidence from References
- `references/react-router/packages/react-router-dev/vite/remove-exports.ts` demonstrates reliable AST export stripping + DCE.
- `references/tanstack-start/packages/start-plugin-core/src/start-compiler/handleCreateServerFn.ts` demonstrates 3-way `createServerFn` compilation across `client`, `ssr`, and provider environments.
- `references/nextjs/packages/next/src/build/create-compiler-aliases.ts` demonstrates build-time `server-only$`/`client-only$` enforcement.

## Consequences
- **Positive**: Strong defense-in-depth against secret/server-code leaks; automatic per-route code splitting via Rolldown.
- **Negative / Risks**: Top-level side effects in route files outside `loader` can still be retained if not placed in `*.server.ts` or inside `loader`; documented clearly for users.
