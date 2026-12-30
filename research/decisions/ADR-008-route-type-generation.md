# ADR-008: Out-of-Band Route Type Generation

- **Status**: Accepted (Implemented in M3; Extended in M6.1)
- **Date**: 2026-12-28
- **Extends**: `ADR-002`, `ADR-005`

## Context

Cairn wants compile-time route safety (`<Link to="..." params={...} />`, `href()`, and per-route `Route.ComponentProps`) without writing generated code into `app/` or `src/`, and without building a custom TypeScript compiler or heavy AST pipeline.

## Decision

1. **Out-of-Band `.cairn/types/`**:
   - Generate `.cairn/types/routes.d.ts` (module augmentation on `@cairn/router`'s `CairnRouteRegistry`) and per-route `.cairn/types/<relativeRoutesDir>/<dir>/+types/<basename>.d.ts` (`Route.Params`, `Route.ComponentProps`).
   - Using `+types/<basename>.d.ts` prevents sibling route files in the same directory from colliding under `rootDirs`.
   - `.cairn/` remains gitignored.
2. **Filename-Driven Type Derivation**:
   - Derive `Route.Params` and `CairnRouteRegistry` entries purely from parsed route filenames (`[param]`, `[...slug]`) rather than inspecting route module exports with the TypeScript Compiler API.
3. **IDE, CLI & Build Integration**:
   - Configure `rootDirs: [".", "./.cairn/types"]` and include `.cairn/types/**/*` in application `tsconfig.json` so route files import `import type { Route } from './+types/<basename>'`.
   - Expose a reusable typegen function shared by `cairn typegen` (`@cairn/cli`), `@cairn/vite` dev watcher, and M4 `cairn build`, writing files only on content diff, pruning stale `.d.ts` files, and retaining the last valid `.cairn/types/` on dev scan errors.

## Alternatives Considered

- **In-source `src/routeTree.gen.ts` (TanStack Start)**: Pollutes `src/` and creates merge conflicts.
- **TypeScript Compiler API / AST introspection in M3**: Slows down file-watcher feedback and is unnecessary before M5 `loader`/`action` data inference.

## Advantages & Disadvantages

- **Advantages**: Zero circular type inference; sub-millisecond generation using string templates; clean `app/` directories; instant IDE feedback via `rootDirs`.
- **Disadvantages**: Applications must include `.cairn/types/**/*` in `tsconfig.json` and run `cairn dev` (or `cairn typegen` in M3/M4) before `tsc --noEmit` in a fresh checkout.

- **Long-Term Consequences**: In M5, `+types/<basename>.d.ts` can be extended with `LoaderArgs` and `ActionArgs` without changing the `.cairn/types/` directory structure or `import type { Route } from './+types/<basename>'` ergonomics.

## Rationale

Filename-driven `.d.ts` generation in `.cairn/types/` delivers high-value compile-time route safety with minimal complexity and zero circular-type hazards.
