# FrankenKit Vision & Engineering Principles

## 1. What FrankenKit Is

FrankenKit is an independent, ESM-only, full-stack React 19 + Vite 8 framework built around Web Fetch standards (`Request`, `Response`, `ReadableStream`), deterministic file-based routing, out-of-band TypeScript route type generation, and opt-in streaming Server-Side Rendering (SSR).

## 2. The Problem FrankenKit Solves

React developers often face a false choice between:

- **Assembling raw Vite + router + SSR + Node plumbing manually**, which is fragile and repetitive, or
- **Adopting heavy, opinionated monoliths** that hide bundling behind proprietary compilers, couple routing and data to specific runtimes, or introduce complex mental models (such as dual-world compiler directives) before an application needs them.

FrankenKit aims to provide a cohesive, type-safe, standards-based React framework whose internals remain small, inspectable, and cleanly layered.

## 3. Intended Audience

- TypeScript-first React teams who want Vite 8 speed, predictable file-based routing, and SSR without opaque compiler magic.
- Library and infrastructure engineers who value explicit server/client boundaries, Web Fetch portability, and acyclic package architecture.

## 4. Framework Inspirations

| Reference          | What FrankenKit Adopts                                                                                | What FrankenKit Aims to Improve or Avoid                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Vite**           | Fast HMR, Rolldown production bundling, `Environment API`, plugin ecosystem                           | Avoid exposing raw Vite Environment APIs directly in app runtime packages; isolate Vite behind `@frankenkit/vite`. |
| **Next.js**        | File-based `app/routes/` conventions, nested layouts, error/not-found boundaries, streaming SSR       | Avoid proprietary bundler forks, opaque caching rules, and premature RSC-only complexity.                          |
| **React Router**   | Nested `<Outlet>` layout persistence, Web Fetch request/response model, URL specificity ranking       | Keep route matching and URL generation deterministic and pure without runtime coupling.                            |
| **Remix**          | Web standards (`Request`/`Response`, progressive enhancement, `redirect()`), server request isolation | Pair Remix-style Web semantics with generated out-of-band route types instead of manual type wiring.               |
| **TanStack Start** | Out-of-band typegen, typed `href()`/`<Link>`, explicit server/client boundaries                       | Avoid cluttering source route directories with generated files by placing types in `.frankenkit/types/`.           |
| **Astro**          | Minimal client JavaScript ambition, explicit server-only vs. client-only discipline                   | Measure and opt into selective hydration deliberately rather than inventing unsafe silent transforms.              |
| **React**          | Standard React 19 rendering (`renderToPipeableStream`, `hydrateRoot`), hooks, Context, Suspense       | Never reimplement React reconciliation or break third-party React library compatibility.                           |

## 5. Core Engineering Principles

1. **React-Native**: Do not reimplement React; use stable React 19 APIs (`renderToPipeableStream`, `hydrateRoot`).
2. **Vite-Powered, Vite-Isolated**: Leverage Vite 8 (`createServer`, `build`, `createBuilder`, `RunnableDevEnvironment`) without leaking Vite types into `@frankenkit/core`, `@frankenkit/router`, `@frankenkit/server`, `@frankenkit/react`, or `@frankenkit/node`.
3. **Web Standards First**: Model server handlers as `(request: Request) => Promise<Response>` using standard `URL`, `Headers`, `Response`, and `ReadableStream`.
4. **Type-Safe by Default**: Enforce strict TypeScript (`strict`, `isolatedDeclarations`, `verbatimModuleSyntax`, `exactOptionalPropertyTypes`) and out-of-band `.frankenkit/types/` generation.
5. **Explicit Server/Client Boundaries**: Fail builds loudly (`FRANKENKIT_BOUNDARY_VIOLATION`) when `frankenkit/server-only`, `*.server.*`, `frankenkit/client-only`, or `*.client.*` cross environment boundaries.
6. **Deployment Independence**: Keep `@frankenkit/server` platform-agnostic and isolate Node.js HTTP bridging in `@frankenkit/node`.
7. **Composable, Acyclic Packages**: Every package has a single responsibility and an acyclic dependency graph rooted at `@frankenkit/core`.
8. **Measured Performance Over Assumptions**: Never claim bundle or latency wins without reproducible benchmarks.
9. **Complexity Must Justify Its Existence**: Prefer one clear, composable mechanism over competing ways to do the same task.

### Resolving Principle Conflicts

- **Web Standards vs. Node Performance**: `@frankenkit/react/server` uses React's Node-recommended `renderToPipeableStream()` internally and bridges to Web `Response` via `PassThrough` + `Readable.toWeb()`, preserving both Node streaming throughput and the Web Fetch public contract.
- **Type Safety vs. Zero Boilerplate**: Route types are generated out-of-band in `.frankenkit/types/` using `rootDirs` so source route files stay clean while `tsc --noEmit` validates `Route.ComponentProps`, `href()`, `<Link>`, and `useNavigate()`.

## 6. What FrankenKit Is Not (Explicit Non-Goals)

- Not a custom bundler or HMR engine (Vite 8 owns bundling and HMR).
- Not a second React reconciliation runtime.
- Not a hosting-provider-locked platform.
- Not an RSC-first framework (React Server Components remain deferred until tooling and ecosystem semantics stabilize).
- Not a kitchen-sink collection of overlapping routing, state, or RPC APIs.
