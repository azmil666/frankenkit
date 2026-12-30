# ADR-002: Routing Design

- **Status**: Accepted (Refined by `ADR-006` and `ADR-008`; Implemented in M3)
- **Date**: 2026-12-28

## Context
Cairn needs a file-based routing system, nested layout support, API routing, and end-to-end TypeScript type safety without coupling its core API to React Router or TanStack Router.

## Decision
1. Build an independent, focused **`@cairn/router`** package (~1,500–2,500 LOC) with a folder-and-bracket file convention in `app/routes/` (`index.tsx`, `[id].tsx`, `[...slug].tsx`, `[[lang]]`, `(group)`, `_layout.tsx`, `_error.tsx`, and HTTP-method API routes).
2. Generate out-of-band TypeScript definitions in **`.cairn/types/`** (`routes.d.ts` and per-route `+types.d.ts`) rather than emitting generated files into `src/`.

> **Historical Note (M3–M7 Scoping)**: `ADR-006` excluded optional `[[lang]]` segments and deferred `route.ts` API endpoints (now targeted for M7), and `ADR-008` implemented per-route generated declarations at `.cairn/types/<dir>/+types/<basename>.d.ts`.

## Alternatives Considered
- **Wrap `react-router` (`8.5.5`) or `@tanstack/react-router`**: Rejected to avoid coupling Cairn's public API, data-loading lifecycle, and bundle size to an external framework's breaking changes.
- **In-source `routeTree.gen.ts` (TanStack Start)**: Rejected to keep user `src/`/`app/` directories free of generated diffs.

## Consequences
- **Positive**: Full ownership of route matching, nested `<Outlet />` rendering, loader/action revalidation, and clean IDE types via `.cairn/types/`.
- **Negative / Risks**: Must maintain our own URL matcher, specificity comparator, and typegen watcher; mitigated by keeping the route API surface small and well-tested.
