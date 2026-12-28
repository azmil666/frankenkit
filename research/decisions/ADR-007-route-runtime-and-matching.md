# ADR-007: Route Runtime API, Matching Strategy & Vite Integration

- **Status**: Proposed for Milestone 3 (M3)
- **Date**: 2026-12-28
- **Extends**: `ADR-002`, `ADR-005`

## Context

Cairn requires a deterministic, OS-independent route matcher, a minimal React 19 client router runtime in `@cairn/router`, and live route updates in `@cairn/vite` that do not restart the entire Vite dev server on every route file edit.

## Decision

1. **Deterministic Segment Matcher (`@cairn/router`)**:
   - Pre-sort routes at scan time via `compareRoutes(a, b)` using strict segment precedence: Static (`4`) > Dynamic (`3`) > Catch-all (`2`) > Not-found (`1`), with lexicographic and `route.id` tie-breaking.
   - Normalize trailing slashes, match on `pathname` only, decode segments individually with `decodeURIComponent`, and fail deterministically (independent of filesystem order) on duplicate patterns, conflicting dynamic parameter names at the same pattern or tree node, or invalid filenames.
2. **Minimal React 19 Router Runtime (`@cairn/router`)**:
   - Expose `<CairnRouter>`, `<Outlet>`, `<Link>`, `useParams`, `useLocation`, `useNavigate`, and `href`.
   - Preserve mounted `_layout.tsx` instances across sibling navigations; integrate with Browser History (`pushState`, `replaceState`, `popstate`).
3. **Virtual Manifest + HMR Invalidation (`@cairn/vite`)**:
   - Expose `virtual:cairn/routes` generated from `@cairn/router/scanner` with lazy `() => import(...)` route chunks.
   - Watch `routesDir` for `add`, `unlink`, `unlinkDir` events and invalidate `virtual:cairn/routes` in Vite's `EnvironmentModuleGraph` (`server.moduleGraph.invalidateModule` + `hot.send({ type: 'full-reload' })` or HMR update) **without calling `viteServer.restart()`**.

## Alternatives Considered

- **Runtime-only unsorted matching or `URLPattern` polyfills**: `URLPattern` lacks built-in deterministic precedence sorting and requires polyfilling in some environments.
- **Writing generated `routeTree.gen.ts` into `src/`**: Causes git diffs and bypasses virtual module encapsulation.
- **Calling `viteServer.restart()` on route add/remove**: Destroys Vite's dependency optimization cache and slows down dev feedback.

## Advantages & Disadvantages

- **Advantages**: Zero dependency on external routers; deterministic matching regardless of filesystem order; fast incremental route updates via `virtual:cairn/routes`; per-route lazy code splitting out of the box.
- **Disadvantages**: `@cairn/router` owns its own History listener and React context rather than delegating to React Router or TanStack Router.

## Long-Term Consequences

- `virtual:cairn/routes` and the pure `matchRoutes()` function can be shared directly by M4 production builds and M5 `@cairn/server` SSR without changing route definitions.

## Rationale

Keeping matching pure and pre-sorted in `@cairn/router` while isolating Vite virtual-module and watcher lifecycle in `@cairn/vite` preserves Cairn's acyclic package architecture and M2 dev-server stability.
