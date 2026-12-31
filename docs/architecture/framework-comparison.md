# Architectural Comparison: FrankenKit vs. Reference Frameworks

_Reconciled post-M6 (2026-12-30). External framework comparisons reflect documented architectures as of the M0–M6 research baseline (`research/decisions/ADR-001`–`ADR-016`) and are marked "Needs research" where current upstream version specifics were not re-queried._

---

## 1. Comparison Matrix

| Dimension                    | FrankenKit (Current M6)                                                                               | Vite (8.4.6)              | Next.js                            | React Router / Remix                     | TanStack Start                          | Astro                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------- | ---------------------------------- | ---------------------------------------- | --------------------------------------- | --------------------------------------- |
| **Role**                     | Full-stack React framework                                                                            | Build tool & dev server   | Full-stack React framework         | Full-stack React router/framework        | Type-safe full-stack React framework    | Content/island web framework            |
| **Bundler / Dev**            | Vite 8 (`build`, `createBuilder`, `RunnableDevEnvironment`)                                           | Rolldown + native ESM dev | Turbopack / Webpack                | Vite                                     | Vite (Vinxi / Vite Environment API)     | Vite                                    |
| **Routing**                  | `app/routes/` scanner + specificity matcher (`@frankenkit/router`)                                    | None                      | App Router (`app/`) / Pages        | File/config routes + nested `<Outlet>`   | File/code routes + typed search/params  | File-based pages                        |
| **SSR Model**                | Opt-in (`ssr: true`), `renderToPipeableStream` + `hydrateRoot`                                        | Low-level SSR hooks       | RSC + SSR streaming                | Streaming SSR (`renderToPipeableStream`) | Streaming SSR + hydration               | Multi-framework SSR + islands           |
| **Data Loading & Mutations** | Co-located `loader` / `action`, `<Form>`, `useSubmit()`, revalidation, `frankenkit:route-strip`       | None                      | Server Components + Server Actions | `loader` / `action` + `<Form>`           | Route `loader` + `createServerFn`       | Frontmatter / Actions                   |
| **Type Safety**              | `.frankenkit/types/` (`Route.ComponentProps`, `LoaderArgs`, `ActionArgs`, `validateSearch`, `href()`) | TS transpilation only     | Typed routes (optional)            | Generated `./+types/*` (RR v7)           | End-to-end params, search, loaders, RPC | Content collections + TS                |
| **Client JS / Hydration**    | Full React hydration + lazy route code splitting                                                      | Manual splitting          | RSC reduces client JS              | Full React hydration + lazy routes       | Full React hydration + lazy routes      | Selective island hydration (`client:*`) |
| **Server / Deployment**      | Web Fetch `@frankenkit/server` (CSRF, body limits, 5xx sanitization) + `@frankenkit/node`             | Middleware / library      | Node / Vercel / Edge               | Fetch adapters (Node, Cloudflare, etc.)  | Nitro / Fetch adapters                  | Adapters (Node, static, edge)           |

---

## 2. Per-Framework Analysis

### Vite

- **Adopted**: Dev server HMR, React Fast Refresh (`@vitejs/plugin-react`), Rolldown production bundling, `Environment API` (`createBuilder`, `RunnableDevEnvironment`, `EnvironmentModuleGraph`).
- **Trade-off**: Vite 8's `Environment API` is Release Candidate; FrankenKit isolates it strictly inside `@frankenkit/vite` (`ADR-011`).
- **Retain**: Delegating bundling, CSS transforms, and HMR to Vite.
- **Avoid**: Reimplementing Vite's module graph, bundler, or custom HMR protocol.

### Next.js

- **Adopted**: File-based `app/routes/` conventions, nested `_layout.tsx` / `_error.tsx` / `_not-found.tsx` boundaries, route groups `(group)/`, streaming SSR.
- **Not Adopted / Avoided**: Proprietary bundler/compiler lock-in, React Server Components (`use client` / `use server` flight serialization) in the core MVP, implicit fetch patching/caching magic.
- **Remaining**: API routes, static prerendering, image/font optimization, and explicit caching policies.

### React Router / Remix

- **Adopted**: Nested `<Outlet>` persistence across sibling navigations, Web Fetch `(Request) => Promise<Response>` contract, `redirect()`, specificity-ranked matching, `./+types/*` out-of-band typegen, co-located route `loader` and `action` lifecycle, `<Form>` progressive enhancement, `useNavigation()`, and automatic active-tree revalidation after mutations.
- **Remaining**: Non-navigating fetcher forms (`<Form navigate={false}>`), deferred past M6.

### TanStack Start

- **Adopted**: Strict route typegen (`FrankenKitRouteRegistry`, branded `ResolvedHref`, typed `href()`, `<Link>`, `useNavigate()`), schema-validated search parameters (`validateSearch`, `useSearch()`), typed `loader` / `action` data (`useLoaderData()`, `useActionData()`), and explicit server/client boundary enforcement.
- **Remaining**: Type-safe RPC server functions (`defineServerFn`, deferred to M9).

### Astro

- **Adopted**: The _goal_ of minimizing unnecessary client JavaScript and keeping server-only code out of the browser.
- **Not Adopted**: Island architecture (`client:load` / `client:visible`). FrankenKit currently ships full React hydration (`hydrateFrankenKit` + `hydrateRoot`).
- **Recommendation**: Do not claim Astro-like selective hydration unless FrankenKit implements explicit static-route rendering or island boundaries in a future milestone.

### React (19.3.1)

- **Adopted**: Standard React 19 `renderToPipeableStream()`, `hydrateRoot()`, `ErrorBoundary`, `Suspense`, `Context`, hooks.
- **Avoided**: Custom reconcilers or non-standard React forks.
