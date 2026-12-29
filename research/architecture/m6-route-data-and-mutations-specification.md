# M6 Specification: Route Data, Mutations & Progressive Forms

- **Status**: Proposed for Review (Architecture & Specification Only)
- **Baseline**: Commit `d75415b` (`main`), M1–M5 complete.
- **Related ADRs**: `ADR-012-m6-route-data-and-mutations.md`, `ADR-013-m6-server-client-route-module-boundaries.md`.

---

## 1. Overview

M6 adds server-executed route `loader` and `action` functions, typed search parameters, `<Form>` progressive enhancement, and automatic revalidation on top of Cairn's M5 Web Fetch (`@cairn/server`), React 19 streaming (`@cairn/react`), file-based router (`@cairn/router`), and Vite 8 (`@cairn/vite`) foundation.

Both development (`cairn dev` via `RunnableDevEnvironment`) and production (`cairn start` via `@cairn/node`) execute the **exact same** `@cairn/server` handler pipeline.

---

## 2. Route Data Model (`loader`)

### 2.1 Route Export Contract

Any page or layout route (`app/routes/**/*.tsx`, `_layout.tsx`) may export a `loader`:

```ts
export interface LoaderArgs<
  TParams extends Record<string, string> = Record<string, string>,
  TSearch = Record<string, string>,
> {
  readonly request: Request;
  readonly params: TParams;
  readonly url: URL;
  readonly search: TSearch;
  readonly context: RequestContext;
}

export type LoaderFunction<TData = unknown, TParams = Record<string, string>, TSearch = unknown> = (
  args: LoaderArgs<TParams, TSearch>,
) => Promise<TData> | TData;
```

- **Server-only execution**: `loader` never runs in the browser and is stripped from client bundles by `@cairn/vite` (see `m6-server-client-module-transformation.md`).
- **Parallel execution & deterministic precedence**: Matched ancestor `_layout.tsx` loaders and the leaf route `loader` execute in parallel via `Promise.allSettled()` for each request, sharing the same `RequestContext` and `request.signal`. If multiple loaders reject or throw `redirect()`, Cairn resolves deterministically in **outermost-to-innermost route order** (`layoutIds[0]` → ... → `leaf`) so an outer auth redirect takes precedence over a child error.
- **Return values & serialization**: Loaders return JSON-serializable values (or `Response`, including `redirect()`). Values are serialized in `#__CAIRN_DATA__` during SSR (via `serializeHydrationData()`) and as `application/json` during client-side navigation. Non-JSON values (functions, class instances, symbols) fail fast with `CAIRN_SERIALIZATION_ERROR`.
- **Error & redirect propagation**:
  - Throwing `redirect(url, status)` returns the redirect `Response` before rendering begins (HTTP `301`/`302`/`303`/`307`/`308` on SSR/document requests, or a `200` JSON redirect payload `{ __cairnRedirect: true, location, status }` on `${base}__cairn/data` client data requests so `fetch()` does not silently follow redirects to HTML).
  - Throwing `new Response(null, { status: 404 })` routes to the nearest `_not-found.tsx` boundary with HTTP `404`.
  - Throwing any `Error` activates the nearest ancestor `_error.tsx` boundary with HTTP `500` (sanitized in production client responses).

### 2.2 Loader Access & Typegen

- **`Route.ComponentProps`**: `.cairn/types/` infers `loaderData: Awaited<ReturnType<typeof loader>>` alongside `params` and `search`.
- **Hooks (`@cairn/router`)**:
  - `useLoaderData<T = unknown>(): T` — reads the current route's loader data from React Context.
  - `useRouteLoaderData<T = unknown>(routeId: string): T | undefined` — reads an ancestor layout's loader data.
- **Trade-off**: Providing both `Route.ComponentProps` (zero-import type inference) and `useLoaderData()` (ergonomic access in nested route subcomponents) avoids prop-drilling while keeping type inference automatic.

### 2.3 Typed Search Parameters

Routes may optionally export a `validateSearch` function (library-agnostic):

```ts
export type SearchValidator<TSearch> = (
  raw: Readonly<Record<string, string | readonly string[]>>,
) => TSearch;
```

- **Library-agnostic**: Works with plain TypeScript functions, Zod, Valibot, or Standard Schema wrappers without forcing any validation dependency into `@cairn/router`.
- **Invalid input**: Validation errors thrown in `validateSearch` route to the nearest `_error.tsx` boundary (or user-provided defaults inside `validateSearch`).
- **Navigation & Typegen**: `.cairn/types/` infers `Route.Search` when `validateSearch` is exported, enabling typed `search` options in `<Link>`, `href()`, and `useNavigate()`, plus `useSearch<T>()` in components.

---

## 3. Mutations, Actions & `<Form>`

### 3.1 Action Contract

Routes may export an `action` for `POST`, `PUT`, `PATCH`, and `DELETE` requests:

```ts
export type ActionFunction<TData = unknown, TParams = Record<string, string>, TSearch = unknown> = (
  args: LoaderArgs<TParams, TSearch>,
) => Promise<TData> | TData;
```

- **Action selection & 405 handling**: `POST`/`PUT`/`PATCH`/`DELETE` requests execute the matched leaf route's `action`. If the matched route exports no `action`, `@cairn/server` returns `405 Method Not Allowed` (`Allow: GET, HEAD`).
- **Request parsing**: `action` receives the Web `Request` directly (`await request.formData()`, `await request.json()`, `await request.text()`).
- **Validation errors**: Returning `{ errors, values }` (or `Response.json(..., { status: 400 })`) exposes the result via `useActionData<T>()` without triggering a full error boundary.
- **Redirects**: `throw redirect(...)` or `return redirect(...)` performs Post/Redirect/Get (PRG).

### 3.2 `<Form>` & Progressive Enhancement

`<Form>` (`@cairn/router`) renders a native HTML `<form method={method} action={action}>`:
- **Without JS / pre-hydration**: Submits a standard browser HTTP request to the server; `@cairn/server` executes `action`, then either redirects (PRG) or re-renders SSR HTML with `actionData` populated.
- **With JS hydrated**: Intercepts `onSubmit`, serializes `FormData`, sends `fetch('${base}__cairn/data?url=...', { method, body, signal })`, updates `useNavigation()` (`state: 'submitting' | 'loading' | 'idle'`), and cancels superseded submissions via `AbortController`.

### 3.3 Revalidation

- After any non-redirect `action` completes, or after following an action `redirect()`, active loaders for the target matched route tree (layouts + leaf) re-run in parallel.
- No speculative global data cache is introduced in M6; revalidation fetches fresh loader data for the active route tree and aborts stale in-flight requests on concurrent navigations.

---

## 4. Runtime & Transport Integration

- **Client Navigation Data Endpoint**: Client transitions request `${base}__cairn/data?url=<encodedPathnameAndSearch>` (returning `{ loaderData, actionData, redirect, errors }` as `application/json`). A dedicated endpoint avoids user query-string collisions (`loader({ url })` sees the clean target URL) and prevents browser/CDN HTML-vs-JSON cache collisions.
- **SSR Initial Payload**: `CairnHydrationData` extends to include `loaderData: Readonly<Record<string, unknown>>` and optional `actionData?: unknown`.
- **Dev SSR Body Forwarding Fix**: `packages/cairn-vite/src/dev-ssr.ts` (`toWebRequest()`) must be updated in M6 to stream `POST`/`PUT`/`PATCH`/`DELETE` request bodies with `duplex: 'half'` (matching `@cairn/node`'s `request.ts`), ensuring identical action behavior in `cairn dev` and `cairn start`.

---

## 5. Security Model

| Threat | M6 Requirement |
|---|---|
| **CSRF / Cross-origin mutations** | On `POST`/`PUT`/`PATCH`/`DELETE`, `@cairn/server` validates `Origin` (or `Referer` fallback) against the request `URL.origin` and checks `Sec-Fetch-Site` (`same-origin` / `none`), rejecting cross-origin form/action posts with `403`. |
| **Request body DoS** | Configurable `maxBodyBytes` limit (default `1_048_576` bytes / 1 MB) enforced in `@cairn/node` and `dev-ssr.ts` before full body reads (`413 Payload Too Large`). |
| **Open redirects** | Framework provides `redirect()`; applications must allowlist user-supplied `next`/`redirectTo` query params. Client data navigation performs full-page `window.location.assign()` for cross-origin redirects. |
| **Error leakage** | Production SSR/data responses strip internal `Error.stack` from serialized JSON payloads. |
| **Server-only leakage** | AST stripping + `cairn:boundaries` ensure `loader`/`action` and their server-only imports never enter client bundles. |

---

## 6. M6 Implementation Subphases

| Phase | Scope | Packages | Dependencies |
|---|---|---|---|
| **M6.1** | Core `LoaderArgs`/`ActionArgs`, `SearchValidator`, `CairnHydrationData` extension, `.cairn/types/` `loaderData`/`search` inference | `@cairn/core`, `@cairn/router`, `@cairn/react` | M5 |
| **M6.2** | AST route-module stripping (`loader`/`action` + unused-binding/import pruning) & boundary integration | `@cairn/vite` | M6.1 |
| **M6.3** | Parallel `loader` execution in `createCairnHandler()`, SSR hydration, `useLoaderData()`/`useSearch()`, and `${base}__cairn/data` client navigation | `@cairn/server`, `@cairn/react`, `@cairn/router`, `@cairn/vite` | M6.1, M6.2 |
| **M6.4** | `action` execution, `<Form>` progressive enhancement, `useActionData()`, `useNavigation()`, revalidation, and `dev-ssr.ts` body streaming | `@cairn/server`, `@cairn/router`, `@cairn/vite` | M6.3 |
| **M6.5** | CSRF/Origin protection, `maxBodyBytes` enforcement, sanitized production errors, and Playwright E2E suite | `@cairn/server`, `@cairn/node`, `@cairn/vite`, `e2e/` | M6.4 |
