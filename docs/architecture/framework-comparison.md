# Architectural Comparison: Cairn vs. Reference Frameworks

_Audit baseline: commit `b09ed2e` (2026-12-29). External framework comparisons reflect documented architectures as of the M0–M5 research baseline (`research/decisions/ADR-001`–`ADR-011`) and are marked "Needs research" where current upstream version specifics were not re-queried._

---

## 1. Comparison Matrix

| Dimension                    | Cairn (Current M5)                                                            | Vite (8.4.6)              | Next.js                            | React Router / Remix                     | TanStack Start                          | Astro                                   |
| ---------------------------- | ----------------------------------------------------------------------------- | ------------------------- | ---------------------------------- | ---------------------------------------- | --------------------------------------- | --------------------------------------- |
| **Role**                     | Full-stack React framework                                                    | Build tool & dev server   | Full-stack React framework         | Full-stack React router/framework        | Type-safe full-stack React framework    | Content/island web framework            |
| **Bundler / Dev**            | Vite 8 (`build`, `createBuilder`, `RunnableDevEnvironment`)                   | Rolldown + native ESM dev | Turbopack / Webpack                | Vite                                     | Vite (Vinxi / Vite Environment API)     | Vite                                    |
| **Routing**                  | `app/routes/` scanner + specificity matcher (`@cairn/router`)                 | None                      | App Router (`app/`) / Pages        | File/config routes + nested `<Outlet>`   | File/code routes + typed search/params  | File-based pages                        |
| **SSR Model**                | Opt-in (`ssr: true`), `renderToPipeableStream` + `hydrateRoot`                | Low-level SSR hooks       | RSC + SSR streaming                | Streaming SSR (`renderToPipeableStream`) | Streaming SSR + hydration               | Multi-framework SSR + islands           |
| **Data Loading & Mutations** | **Not implemented** (deferred to M6)                                          | None                      | Server Components + Server Actions | `loader` / `action` + `<Form>`           | Route `loader` + `createServerFn`       | Frontmatter / Actions                   |
| **Type Safety**              | `.cairn/types/` (`Route.ComponentProps`, `href()`, `<Link>`, `useNavigate()`) | TS transpilation only     | Typed routes (optional)            | Generated `./+types/*` (RR v7)           | End-to-end params, search, loaders, RPC | Content collections + TS                |
| **Client JS / Hydration**    | Full React hydration + lazy route code splitting                              | Manual splitting          | RSC reduces client JS              | Full React hydration + lazy routes       | Full React hydration + lazy routes      | Selective island hydration (`client:*`) |
| **Server / Deployment**      | Web Fetch `@cairn/server` + `@cairn/node` (`cairn start`)                     | Middleware / library      | Node / Vercel / Edge               | Fetch adapters (Node, Cloudflare, etc.)  | Nitro / Fetch adapters                  | Adapters (Node, static, edge)           |

---

## 2. Per-Framework Analysis

### Vite

- **Adopted**: Dev server HMR, React Fast Refresh (`@vitejs/plugin-react`), Rolldown production bundling, `Environment API` (`createBuilder`, `RunnableDevEnvironment`, `EnvironmentModuleGraph`).
- **Trade-off**: Vite 8's `Environment API` is Release Candidate; Cairn isolates it strictly inside `@cairn/vite` (`ADR-011`).
- **Retain**: Delegating bundling, CSS transforms, and HMR to Vite.
- **Avoid**: Reimplementing Vite's module graph, bundler, or custom HMR protocol.

### Next.js

- **Adopted**: File-based `app/routes/` conventions, nested `_layout.tsx` / `_error.tsx` / `_not-found.tsx` boundaries, route groups `(group)/`, streaming SSR.
- **Not Adopted / Avoided**: Proprietary bundler/compiler lock-in, React Server Components (`use client` / `use server` flight serialization) in the core MVP, implicit fetch patching/caching magic.
- **Remaining**: API routes, static prerendering, image/font optimization, and explicit caching policies.

### React Router / Remix

- **Adopted**: Nested `<Outlet>` persistence across sibling navigations, Web Fetch `(Request) => Promise<Response>` contract, `redirect()`, specificity-ranked matching, and `./+types/*` out-of-band typegen inspiration.
- **Remaining (Critical Gap)**: Route `loader` and `action` lifecycle, `<Form>` progressive enhancement, revalidation after mutations, and search-parameter state management.

### TanStack Start

- **Adopted**: Strict route typegen (`CairnRouteRegistry`, branded `ResolvedHref`, typed `href()`, `<Link>`, `useNavigate()`), explicit server/client boundary mindset.
- **Remaining**: Type-safe search parameter validation (e.g., schema-validated `useSearch()`), typed `loader` data (`loaderData`), and type-safe RPC server functions (`defineServerFn`).

### Astro

- **Adopted**: The _goal_ of minimizing unnecessary client JavaScript and keeping server-only code out of the browser.
- **Not Adopted**: Island architecture (`client:load` / `client:visible`). Cairn currently ships full React hydration (`hydrateCairn` + `hydrateRoot`).
- **Recommendation**: Do not claim Astro-like selective hydration unless Cairn implements explicit static-route rendering or island boundaries in a future milestone.

### React (19.3.1)

- **Adopted**: Standard React 19 `renderToPipeableStream()`, `hydrateRoot()`, `ErrorBoundary`, `Suspense`, `Context`, hooks.
- **Avoided**: Custom reconcilers or non-standard React forks.
