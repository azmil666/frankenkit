# Cairn M3 Routing Specification

- **Status**: Proposed for Milestone 3 (M3)
- **Date**: 2026-12-28
- **Related ADRs**: `ADR-002`, `ADR-005`, `ADR-006`, `ADR-007`, `ADR-008`

## 1. Scope & Milestone Boundary

M3 delivers **client-side file-based routing, nested layouts, route matching, Vite virtual-module integration, and out-of-band TypeScript type generation**.

### Included in M3
- File-system route discovery in `routesDir` (default: `app/routes`, configured via `cairn.config.ts`).
- Static, nested, dynamic (`[param]`), catch-all (`[...slug]`), and route-group (`(group)`) conventions.
- Special files: `_layout.tsx`, `_error.tsx`, and `_not-found.tsx`.
- Deterministic specificity-ranked route matching shared across `@cairn/router` and `@cairn/vite`.
- Client-side router runtime (`<CairnRouter>`, `<Outlet>`, `<Link>`, `useParams`, `useLocation`, `useNavigate`, `href`).
- Vite plugin integration (`virtual:cairn/routes` manifest + HMR invalidation without full server restarts).
- Out-of-band `.cairn/types/` declaration generation.

### Explicitly Deferred Beyond M3
- **M4 (Production Build)**: `builder.buildApp()` multi-environment bundling and compile-time server/client AST export stripping.
- **M5 (SSR & Hydration)**: `loader`, `action`, `defineServerFn`, API route handlers (`route.ts`), `renderToReadableStream`, `hydrateRoot`, and per-route SSG.
- **Post-M5**: `loading.tsx` streaming convention (M3 relies on standard React `<Suspense>` inside layouts/pages) and React Server Components.

---

## 2. Route File Convention (`app/routes/`)

Cairn uses **folder-and-bracket conventions** with an underscore (`_`) prefix for non-URL special files. Route files must use `.tsx`, `.ts`, `.jsx`, or `.js` extensions (`.tsx` recommended for React components).

### 2.1 Basic & Nested Routes

| File Path (relative to `routesDir`) | URL Path | Notes |
| :--- | :--- | :--- |
| `index.tsx` | `/` | Root index route |
| `about.tsx` | `/about` | Static leaf route |
| `contact.tsx` | `/contact` | Static leaf route |
| `dashboard/index.tsx` | `/dashboard` | Nested index route |
| `dashboard/settings.tsx` | `/dashboard/settings` | Nested static route |
| `dashboard/profile.tsx` | `/dashboard/profile` | Nested static route |

### 2.2 Dynamic Routes

Single-segment dynamic parameters use `[param]`. Multiple dynamic segments may appear in one route path.

| File Path | URL Pattern | Example Match | `params` |
| :--- | :--- | :--- | :--- |
| `[id].tsx` | `/:id` | `/42` | `{ id: '42' }` |
| `users/[userId].tsx` | `/users/:userId` | `/users/ada` | `{ userId: 'ada' }` |
| `orgs/[orgId]/repos/[repoId].tsx` | `/orgs/:orgId/repos/:repoId` | `/orgs/acme/repos/cairn` | `{ orgId: 'acme', repoId: 'cairn' }` |

Parameter names must match `/^[A-Za-z_][A-Za-z0-9_]*$/`.

### 2.3 Catch-All & Optional Catch-All Routes

- **Required Catch-All (`[...slug].tsx`)**: Matches **1 or more** path segments (`*slug`).
  - Example: `docs/[...slug].tsx` matches `/docs/getting-started/install` with `params.slug === 'getting-started/install'` (normalized POSIX-style slash-joined string, URL-decoded per segment).
  - Does **not** match `/docs` (0 segments); `/docs` is handled by `docs/index.tsx` if present, or falls through to `_not-found.tsx`.
- **Optional Catch-All (`[[...slug]].tsx`)**: **Not included in M3** (see `ADR-006`). Keeping `[...slug].tsx` as 1+ segments and `index.tsx` as 0 segments eliminates ambiguity between `docs/index.tsx` and `docs/[[...slug]].tsx` and keeps `params.slug` non-optional (`string`).

### 2.4 Route Groups (`(group)`) & Layout Semantics

Consider this route tree:

```text
app/routes/
├── _layout.tsx
├── (marketing)/
│   ├── _layout.tsx
│   ├── index.tsx
│   └── about.tsx
└── (dashboard)/
    ├── _layout.tsx
    ├── index.tsx
    └── settings.tsx
```

- **Layout Boundaries**: Directories wrapped in parentheses (`(marketing)`, `(dashboard)`) create layout boundaries scoped strictly to their directory (`(marketing)/_layout.tsx` wraps only routes inside `(marketing)/`).
- **Ancestor Composition**: Group layouts compose inside ancestor layouts from outermost to innermost:
  - `/about` renders: `app/routes/_layout.tsx` → `(marketing)/_layout.tsx` → `(marketing)/about.tsx`.
  - `/settings` renders: `app/routes/_layout.tsx` → `(dashboard)/_layout.tsx` → `(dashboard)/settings.tsx`.
- **URL Exclusion**: Group names are omitted from URLs (`/about`, `/settings`).
- **Duplicate URL Detection Across Groups**: In the example above, `(marketing)/index.tsx` and `(dashboard)/index.tsx` both resolve to `/`. The route scanner rejects this as a **duplicate URL pattern conflict** (`CAIRN_ROUTE_CONFLICT`) naming both files. Removing one `index.tsx` makes the tree valid.
- **Cross-Group Navigation**: Navigating from `/about` (`(marketing)`) to `/settings` (`(dashboard)`) keeps the shared `app/routes/_layout.tsx` mounted, unmounts `(marketing)/_layout.tsx`, and mounts `(dashboard)/_layout.tsx`.
- **Route Identity**: Every route's `route.id` is derived from its **normalized relative file path** (e.g., `routes/(marketing)/_layout`, `routes/(dashboard)/_layout`, `routes/(marketing)/about`), never from the group-stripped URL. Different route groups therefore never share layout identity or state.

### 2.5 Special Files

| File | Scope | Role |
| :--- | :--- | :--- |
| `_layout.tsx` | Directory & all descendants | Wraps child routes via `<Outlet />` |
| `_error.tsx` | Directory & all descendants | React Error Boundary catching render/lifecycle errors in subtree |
| `_not-found.tsx` | Directory & all descendants | Rendered when no child route matches under that layout subtree |

**Ignored Files**:
- Files/directories starting with `.` (e.g., `.DS_Store`), test files (`*.test.*`, `*.spec.*`), and declaration files (`*.d.ts`).
- Non-special `_`-prefixed files or directories (e.g., `_components/Button.tsx` or `_helpers.ts`) are ignored by the route scanner, allowing co-located UI components inside `app/routes/` without becoming URLs.

---

## 3. Layouts, Persistence, Error & Not-Found Composition

### 3.1 Layout Inheritance & Composition Order

Layouts compose from outermost (`app/routes/_layout.tsx`) to innermost (`app/routes/dashboard/_layout.tsx`), wrapping the matched leaf route component:

```text
Root _layout.tsx
  └── (group) _layout.tsx (if present)
        └── dashboard/_layout.tsx (if present)
              └── dashboard/settings.tsx
```

Each layout renders `<Outlet />` from `@cairn/router` to mount its matched child. If a root `_layout.tsx` is absent, Cairn renders the matched route directly without requiring boilerplate.

### 3.2 Layout Persistence Across Navigation

- When navigating between sibling routes sharing an ancestor layout (e.g., `/dashboard/settings` → `/dashboard/profile`), Cairn preserves the mounted `_layout.tsx` React component instances and their local state (`useState`, scroll containers, etc.), updating only the `<Outlet />` subtree where the matched route IDs diverge.
- Full unmount/remount of a layout occurs only when the layout's `route.id` leaves the active matched chain (or when its `key` changes).

### 3.3 Error & Not-Found Interaction

- **`_error.tsx`**: Wraps the `<Outlet />` inside its directory's `_layout.tsx` (or wraps the subtree if no `_layout.tsx` exists in that directory). Errors thrown inside a child route or nested layout bubble to the nearest ancestor `_error.tsx` boundary, keeping outer navigation chrome (`_layout.tsx`) intact.
- **`_not-found.tsx`**: When no route matches the current URL:
  1. Cairn finds the deepest ancestor directory whose prefix matches the URL and defines a `_not-found.tsx` (falling back to root `app/routes/_not-found.tsx`, or Cairn's built-in minimal 404 fallback).
  2. The `_not-found.tsx` component renders inside the ancestor `_layout.tsx` chain.

---

## 4. Runtime API & Package Ownership

### 4.1 Package Responsibilities

- **`@cairn/router`** (Isomorphic runtime + Node scanner subpath):
  - `@cairn/router`: `matchRoutes`, `createRouter`, `CairnRouter`, `Outlet`, `Link`, `useParams`, `useLocation`, `useNavigate`, `href`, and type registry interface `CairnRouteRegistry`.
  - `@cairn/router/scanner` (Node-only): `scanRoutes(routesDir)`, `validateRoutes(routes)`, `sortRoutes(routes)`.
- **`@cairn/vite`** (Node dev/build integration):
  - Calls `scanRoutes()` on startup and route filesystem events.
  - Exposes `virtual:cairn/routes` containing lazy `() => import(...)` route entries.
  - Generates `.cairn/types/` declarations and invalidates `virtual:cairn/routes` via Vite HMR without restarting the server.

### 4.2 Developer-Facing Example

```tsx
// app/routes/_layout.tsx
import type { ReactElement } from 'react';
import { Link, Outlet } from '@cairn/router';

export default function RootLayout(): ReactElement {
  return (
    <div>
      <nav>
        <Link to="/">Home</Link>
        <Link to="/users/[userId]" params={{ userId: 'ada' }}>
          Ada Profile
        </Link>
      </nav>
      <main>
        <Outlet />
      </main>
    </div>
  );
}
```

```tsx
// app/routes/users/[userId].tsx
import type { ReactElement } from 'react';
import type { Route } from './+types/[userId]';

export default function UserPage({ params }: Route.ComponentProps): ReactElement {
  return <h1>User: {params.userId}</h1>;
}
```
