# ADR-006: Routing Conventions, Layouts & Special Files

- **Status**: Accepted (Implemented in M3; `route.ts` API endpoints targeted for M7)
- **Date**: 2026-12-28
- **Extends**: `ADR-002`

## Context

Cairn needs an unambiguous, developer-friendly file-based routing convention for `app/routes/` that supports nested layouts, dynamic parameters, catch-all routes, error/not-found boundaries, and co-located non-route files—without pulling M4/M5 server/SSR features into M3.

## Decision

1. **Folder-and-Bracket Syntax**:
   - `index.tsx` -> directory index
   - `about.tsx` -> `/about`
   - `[param].tsx` -> dynamic single segment (`:param`)
   - `[...slug].tsx` -> required catch-all (**1 or more** segments, `*slug`)
   - `(group)/` -> route group for layout scoping without URL segments (`route.id` retains the group path so cross-group navigation unmounts/remounts group layouts cleanly)
2. **Underscore-Prefixed Special Files**:
   - `_layout.tsx` (nested layout via `<Outlet />`)
   - `_error.tsx` (subtree React Error Boundary)
   - `_not-found.tsx` (scoped 404 fallback inside ancestor layouts)
   - All other `_`-prefixed files/directories (e.g., `_components/`) are ignored by the scanner so co-located helpers never become URLs.
3. **Explicit Deferrals**:
   - **Optional catch-all (`[[...slug]].tsx`)**: Excluded in M3; use `index.tsx` + `[...slug].tsx` to avoid ambiguity and keep `params.slug` non-optional (`string`).
   - **`loading.tsx`**: Excluded in M3; use standard React `<Suspense>` inside layouts/pages.
   - **Server endpoints (`route.ts`)**: Deferred to M5 (`@cairn/server`).

## Alternatives Considered

- **Next.js unprefixed special files (`page.tsx`, `layout.tsx`, `error.tsx`, `not-found.tsx`)**: Requires every leaf route to be a folder (`about/page.tsx`) instead of a single file (`about.tsx`).
- **TanStack/Remix flat dot-notation (`posts.$id.tsx`)**: Becomes hard to read and organize in deep hierarchies; folder-and-bracket maps cleanly to URL structure.

## Advantages & Disadvantages

- **Advantages**: Single-file leaf routes (`about.tsx`) + clean folder nesting (`dashboard/settings.tsx`); `_` prefix prevents reserved-filename collisions with URLs like `/layout` or `/error`; co-located `_components/` work naturally.
- **Disadvantages**: Developers coming from Next.js App Router must learn `_layout.tsx` instead of `layout.tsx` and `about.tsx` instead of `about/page.tsx`.

## Long-Term Consequences

- `_layout.tsx`, `_error.tsx`, and `_not-found.tsx` compose cleanly with future M5 `loader`/`action` exports on the same route modules without changing file conventions.

## Rationale

Folder-and-bracket with `_`-prefixed special files minimizes boilerplate for small apps while scaling cleanly to large nested hierarchies and co-located modules.
