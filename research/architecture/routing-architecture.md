# Routing Architecture

This document covers file-based routing, route matching, nested layouts, API routes, and out-of-band TypeScript type generation.

## 1. Existing Implementations
- **React Router (`references/react-router/packages/react-router-fs-routes`, `react-router-dev/typegen`)**: `flatRoutes` scans `app/routes/` into `RouteConfigEntry[]`; `typegen/generate.ts` writes `.react-router/types/` (`+routes.ts` and per-route `+types/<route>.ts`) using `GetInfo`/`GetAnnotations` and `Matches` tuples.
- **TanStack Router (`references/tanstack-start/packages/router-generator`)**: Scans routes and emits `src/routeTree.gen.ts` with `FileRoutesByPath` module augmentation.
- **Astro (`references/astro/packages/astro/src/core/routing/create-manifest.ts`, `priority.ts`)**: Scans `src/pages/`, splits dynamic/rest segments (`[id]`, `[...slug]`), and sorts deterministically via `routeComparator`.
- **Next.js (`references/next/src/build/route-discovery.ts`, `typegen.ts`)**: App Router conventions (`page.tsx`, `layout.tsx`, `route.ts`, `(group)`) with `.next/types/` generation.

## 2. Recommended Cairn File-Based Routing Design

### Route Directory & File Conventions (`app/routes/`)
Cairn uses **folder-and-bracket conventions** (familiar from Next.js/Astro, cleaner than flat dot-notation for large apps):

| File Pattern | Meaning | Example URL |
| :--- | :--- | :--- |
| `index.tsx` | Index page of directory | `/` |
| `about.tsx` | Static page | `/about` |
| `posts/[id].tsx` | Dynamic segment (`params.id`) | `/posts/42` |
| `files/[...slug].tsx` | Catch-all rest segment (`params.slug`) | `/files/a/b/c` |
| `[[lang]]/home.tsx` | Optional segment (`params.lang?`) | `/home` or `/en/home` |
| `(marketing)/pricing.tsx` | Route group (layout grouping, omitted from URL) | `/pricing` |
| `_layout.tsx` | Nested layout wrapping sibling & child routes via `<Outlet />` | *(wraps children)* |
| `_error.tsx` | Route-level `ErrorBoundary` | *(catches subtree errors)* |
| `api/users.ts` (or `*.route.ts`) | API route exporting `GET`, `POST`, etc. | `/api/users` |

### Route Tree & Specificity Ranking
`@cairn/router/scanner` builds an in-memory `RouteTree` and sorts sibling routes deterministically (following Astro's `priority.ts` pattern):
1. Static segments (`about`) — highest priority
2. Dynamic segments (`[id]`)
3. Optional segments (`[[lang]]`)
4. Catch-all rest segments (`[...slug]`) — lowest priority

Each route node stores:
- `id`: deterministic route ID (e.g., `routes/posts/[id]`)
- `path`: normalized URL pattern
- `file`: relative file path
- `parentId`: nearest `_layout.tsx` ancestor
- `hasLoader`, `hasAction`, `hasComponent`, `methods` (detected via fast AST/export scan)

### Client & Server Matching
- Both `@cairn/server` and `@cairn/router` share the exact same pure-JS segment matcher (`matchRoutes(routeTree, pathname)`), returning the matched ancestor chain `[rootLayout, groupLayout, page]`.
- On the client, `<Link to="...">` triggers route chunk preloading (`import()`) + `/_cairn/data?url=...` fetching in parallel, updating `<Outlet />` without full-page reloads.

## 3. Out-of-Band Type Generation (`.cairn/types/`)

### Approach
Inspired by React Router's `.react-router/types/` (`references/react-router/packages/react-router-dev/typegen/generate.ts`):
1. **Generated Artifacts** (gitignored in `.cairn/types/`):
   - `.cairn/types/routes.d.ts`: Declares `CairnRouteMap` mapping every route pattern to its `params` type and `loader`/`action` return types via module augmentation on `@cairn/core`. Enables type-safe `<Link to="/posts/[id]" params={{ id: '1' }} />` and `href('/posts/[id]', { id: '1' })`.
   - `.cairn/types/routes/<route-path>/+types.d.ts`: Exports `Route.LoaderArgs`, `Route.ActionArgs`, `Route.ComponentProps` with exact inferred `params` and `loaderData`.
2. **IDE Integration**:
   - Users include `.cairn/types/**/*` in `tsconfig.json` `include` (or `rootDirs: [".", "./.cairn/types"]` for clean relative `import type { Route } from './+types'`).
3. **Lifecycle**:
   - `cairn typegen` runs on demand (for CI/typecheck).
   - `@cairn/vite` runs typegen automatically on `buildStart` and incrementally on `hotUpdate` when route files are added, deleted, or renamed.

### Alternative Considered
- **In-source `routeTree.gen.ts`** (TanStack Start): Avoided because committing generated code into `src/` causes merge conflicts and noisy diffs.

## 4. Testing Strategy & Known Technical Risks

### Testing Strategy
- **Unit Tests (`@cairn/router`)**: Exhaustive matcher tests covering static vs dynamic vs optional vs catch-all precedence, route groups `(group)` URL omission, trailing slashes, and URL-encoded params.
- **Typegen Tests (`@cairn/vite`)**: `tsc --noEmit` fixture tests verifying that invalid `<Link to="/nonexistent">` or wrong `params` keys fail TypeScript compilation.

### Known Technical Risks
1. **Circular Type Inference**: If a route file imports `Route.ComponentProps` from `+types` while `+types` infers `loaderData` via `typeof import('./route').loader`, TypeScript handles it *if* `loader` has an explicit return type or non-circular signature; if `loader` depends on `Route.LoaderArgs`, `LoaderArgs` must NOT depend on `typeof import('./route')`. Cairn avoids this by deriving `LoaderArgs` purely from the route's `params` (computed from the filename, not the file's exports).
2. **Windows vs POSIX Path Normalization**: Route IDs and generated import paths must always normalize `\` to `/`.
