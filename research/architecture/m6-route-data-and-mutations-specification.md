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

## 3. Mutations, Actions & `<Form>` (M6.4 Detailed Specification)

### 3.1 Server-Side Action Contract & Resolution

- **Supported HTTP methods**: Route `action` functions handle `POST`, `PUT`, `PATCH`, and `DELETE` requests (`MUTATION_METHODS`). Supporting all four standard REST/HTML mutation methods allows `<Form method="post">` for native HTML progressive enhancement as well as programmatic `useSubmit()` / enhanced `<Form method="put" | "patch" | "delete">` without requiring API routes. `GET` and `HEAD` requests never invoke `action` (they execute `loader`s).
- **Route ownership**: Only the matched **leaf route** (`match.route`) owns and executes `action`. Ancestor `_layout.tsx` modules do not execute `action` exports (layouts are shared shells whose `loader`s provide layout data and revalidate after leaf mutations).
- **Unmatched routes (`404`) vs. unsupported methods (`405`) & `Allow` header**:
  - **Unmatched route (`match.isNotFound` or out-of-base)**: Returns **`404 Not Found`** for all HTTP methods (rendering `_not-found.tsx` on `GET`/`HEAD` document requests, or returning `{ __cairnNotFound: true, status: 404 }` on `__cairn/data`). An unmatched route does *not* return `405`.
  - **Matched route without `action` receiving `POST`/`PUT`/`PATCH`/`DELETE`**: Returns **`405 Method Not Allowed`** with **`Allow: GET, HEAD`**.
  - **Matched route receiving any other unsupported method (e.g. `OPTIONS`, `TRACE`)**: Returns **`405 Method Not Allowed`** with **`Allow: GET, HEAD, POST, PUT, PATCH, DELETE`** if `action` is exported, or **`Allow: GET, HEAD`** if no `action` is exported.
  - **Data endpoint (`${base}__cairn/data`) receiving unsupported methods**: Returns **`405 Method Not Allowed`** with **`Allow: GET, HEAD, POST, PUT, PATCH, DELETE`** (or `Allow: GET, HEAD` when the matched target route exports no `action` and a mutation method is attempted).
- **`ActionArgs` construction**:
  - `request`: The Web `Request` (with `targetUrl` for `__cairn/data` submissions or the incoming document `Request` for native form submissions), carrying the unconsumed body stream (`request.formData()`, `request.json()`, `request.text()`) and `request.signal`.
  - `params`: Decoded dynamic route parameters (`match.params`).
  - `url`: Clean target `URL` (without `__cairn/data` wrapper).
  - `search`: Validated search parameters from `leafModule.validateSearch(rawSearch)` (or `rawSearch`).
  - `context`: Request-scoped `RequestContext` inside `runWithRequestContext(context, ...)`, isolated per concurrent request via `AsyncLocalStorage`.
- **Action return values, thrown `Response`s, and error semantics**:
  - **Ordinary serializable return value** (`!(val instanceof Response)`): Status `200`, validated via `assertJsonSerializable()` (failing fast with `CAIRN_SERIALIZATION_ERROR` on functions, symbols, bigints, non-finite numbers, cycles, or class instances), stored as `actionData`, and triggers active loader revalidation. On native `POST`, Cairn renders the HTML document with HTTP `200` (it does **not** auto-redirect; applications wanting refresh-safe PRG should explicitly return/throw `redirect()`).
  - **Validation failure (`Response.json(data, { status: 400 | 422 })`)**: Specifically HTTP `400` or `422` with `content-type: application/json`.
    - *Native `POST`*: Cairn extracts the JSON payload into `actionData`, re-runs active layout + leaf `loader`s, and renders the full HTML SSR document (`build.render({ ..., status, loaderData, actionData, search })`) preserving the `400`/`422` HTTP status and embedding `actionData` in `#__CAIRN_DATA__` (the browser receives HTML, not raw JSON).
    - *Enhanced (`__cairn/data`)*: Cairn returns `Response.json({ actionData, loaderData, search }, { status })` preserving `400`/`422`, and the client router updates `snapshot.actionData` and `snapshot.loaderData` in place.
  - **Other non-OK `Response` (e.g. `401`, `403`, `409`, non-JSON `400`/`422`, `5xx`)**: Treated as an action error (NOT `actionData`) and does **not** revalidate loaders. On `__cairn/data`, returns `{ __cairnError: true, message, status }`. On native document requests, returns the `Response` directly if it has a body, or renders `_error.tsx` with `response.status` if bodyless.
  - **Redirect `Response` (`301`, `302`, `303`, `307`, `308`)** (returned or thrown): Performs Post/Redirect/Get (PRG): HTTP `3xx` (`Location` header) on native document submissions, or `200` `{ __cairnRedirect: true, location, status }` on `__cairn/data` submissions. `actionData` is cleared.
  - **Not-found `Response` (`404`)** (returned or thrown): Does **not** revalidate loaders and clears `actionData`. Routes to `_not-found.tsx` with `404` on native submissions, or `{ __cairnNotFound: true, status: 404 }` on `__cairn/data`.
  - **Uncaught `Error` / `CairnError`**: Does **not** set `actionData` and does **not** revalidate loaders; activates `_error.tsx` with `500` (or `CairnError.statusCode`) on native submissions, or returns `{ __cairnError: true, message, status }` on `__cairn/data` (sanitizing `Error.stack` in production).
  - **TypeScript inference & `Response.json()` limitation**: `Route.ActionData` (`InferActionData<TAction>`) uses `Exclude<Awaited<TResult>, Response>`. Ordinary serializable return values are inferred automatically into `Route.ActionData` and `Route.ComponentProps['actionData']`. However, standard Web `Response` erases the payload type of `Response.json(...)`, so `Route.ActionData` **cannot** infer validation payloads returned via `Response.json()`. Components using `Response.json(errors, { status: 400 | 422 })` should pass an explicit type argument to `useActionData<MyActionData>()` (or type the error shape explicitly).

### 3.2 Native No-JavaScript Progressive Enhancement Lifecycle

When JavaScript is disabled or has not yet hydrated, `<Form method="post" action="/users/42">` submits a standard browser HTTP `POST` directly to the route URL (not `__cairn/data`):

1. **Browser submits native `POST /users/42`** (`application/x-www-form-urlencoded` or `multipart/form-data`).
2. **`@cairn/server` matches the route & runs `action`**: `createCairnHandler()` strips `base`, matches `matchRoutes(manifest, strippedPathname)` (returning `404` if unmatched, or `405` with `Allow: GET, HEAD` if no `action` is exported), validates search, and executes `leafModule.action(actionArgs)` inside `runWithRequestContext()`.
3. **`@cairn/server` handles the action outcome**:
   - On `3xx` redirect -> returns HTTP `3xx` (`Location`) directly; browser performs a standard `GET` to the redirect target (PRG).
   - On `404` or uncaught `Error` -> renders `_not-found.tsx` (`404`) or `_error.tsx` (`500` / `statusCode`) without running loaders.
   - On an ordinary `200` return value -> executes active layout + leaf `loader`s in parallel and renders the HTML document with HTTP `200` and `actionData` (Cairn does not auto-redirect on `200`; apps wanting refresh-safe PRG return `redirect()`).
   - On `Response.json(data, { status: 400 | 422 })` -> extracts the JSON payload into `actionData`, executes active layout + leaf `loader`s in parallel, and renders the HTML document with HTTP `400`/`422` (never raw JSON) and `actionData` in `#__CAIRN_DATA__`.
4. **`@cairn/react/server` renders HTML with `actionData`**: `renderCairnToStream()` passes `initialActionData: input.actionData` to `<CairnServerApp />` and serializes `actionData` into `#__CAIRN_DATA__`, so `useActionData()` and `Route.ComponentProps.actionData` are populated in the SSR HTML.
5. **Browser displays the response**: Zero-JS users see the redirected page or the re-rendered page with `actionData` and fresh `loaderData`. If JS later hydrates, `hydrateCairn()` restores `initialActionData` from `#__CAIRN_DATA__` without re-submitting.

### 3.3 Mutation Transport Protocol (`${base}__cairn/data`)

M6.4 reuses the dedicated `${base}__cairn/data?url=<encodedTarget>` endpoint for `POST`, `PUT`, `PATCH`, and `DELETE` submissions, keeping a single transport endpoint for all client data/mutation traffic:

- **Request**:
  - Method: `POST` | `PUT` | `PATCH` | `DELETE`.
  - URL: `${base}__cairn/data?url=<encodedPathnameAndSearch>`.
  - Body & `Content-Type`: `FormData` (`multipart/form-data`, browser-generated boundary), `application/x-www-form-urlencoded`, `application/json`, or `text/plain`. Browser `fetch()` sends `credentials: 'same-origin'` (preserving cookies/sessions).
  - Cancellation: Each submission passes an `AbortSignal`; superseded submissions abort the previous `AbortController`.
- **Same-origin & base-path validation**:
  - `handleDataEndpointRequest` validates `targetUrl.origin === url.origin` (`400` otherwise) and `stripBase(targetUrl.pathname, base) !== undefined` (`404` otherwise).
  - Cross-origin mutation requests are rejected (see Section 5 for M6.4 same-origin baseline and M6.5 CSRF/body-limit hardening).
- **Response payloads (`application/json`)**:
  - **Success (`200`, or `4xx` from `Response.json(..., { status: 400 | 422 })`)**:
    `{ actionData, loaderData, search }` — includes revalidated `loaderData` from all active layout + leaf loaders!
  - **Redirect (`200`)**:
    `{ __cairnRedirect: true, location, status }` — client updates history and fetches loader data for `location` (or `window.location.assign()` if cross-origin).
  - **Not Found (`404`)**:
    `{ __cairnNotFound: true, status: 404 }`.
  - **Error (`4xx` / `5xx`)**:
    `{ __cairnError: true, message, status }` (no `stack` trace in production).

### 3.4 `<Form>`, `useSubmit()`, `useActionData()`, and `useNavigation()`

- **`<Form>` (`@cairn/router`)**:
  - Renders a native `<form method={method} action={resolvedAction} encType={encType}>` for zero-JS / pre-hydration progressive enhancement.
  - **Supported props**: `method` (`'get' | 'post' | 'put' | 'patch' | 'delete'`, default `'get'`), `action` (defaults to current route pathname), `encType` (`'application/x-www-form-urlencoded' | 'multipart/form-data' | 'text/plain'`), `replace?: boolean`, `navigate?: boolean` (default `true`; `false` for fetcher-like in-place submissions deferred or optional), standard `<form>` attributes, and `ref`.
  - **GET forms**: `<Form method="get">` serializes inputs into URL search parameters and performs a standard client navigation (`router.navigate(urlWithQuery, { replace })`) without calling `action`.
  - **Mutation forms (`post` / `put` / `patch` / `delete`)**:
    - Without JS: browser submits native HTTP `POST` (note: native HTML `<form>` only supports `get`/`post`; `put`/`patch`/`delete` require JS enhancement or explicit `method="post"` for no-JS fallback).
    - With JS hydrated: intercepts `onSubmit`, constructs `new FormData(form, event.nativeEvent.submitter)` (preserving the clicked submit button's `name`/`value`!), and submits via `router.submit(...)`.
  - **File uploads**: Supported when `encType="multipart/form-data"` via `FormData` streaming in both `@cairn/node` and `dev-ssr.ts` (subject to M6.5 `maxBodyBytes` limits).
- **Programmatic `useSubmit()`**:
  - `submit(target, options?: SubmitOptions): Promise<void>` accepts `HTMLFormElement`, `FormData`, `URLSearchParams`, or a plain `Record<string, string | Blob>`, with `{ method, action, encType, replace }`.
- **Hooks (`@cairn/router`)**:
  - `useActionData<T = unknown>(): T | undefined` — returns `snapshot.actionData` for the latest submission on the current route (cleared on route navigation).
  - `useNavigation(): NavigationState` — returns `{ state: 'idle' | 'submitting' | 'loading', location?: RouterLocation, formMethod?: string, formAction?: string }`.
- **Pending & duplicate submissions**:
  - `useNavigation().state` transitions `'idle' -> 'submitting' -> 'idle'` (or `'loading'` during redirect follow-up).
  - Overlapping submissions abort the previous in-flight submission (`AbortController`) and supersede its `navigationId` so stale responses cannot overwrite newer state.

### 3.5 Automatic Loader Revalidation & Concurrency Semantics

| Outcome of `action` | Status | Revalidate active loaders? | `actionData` state | Navigation / URL effect |
|---|---|---|---|---|
| **Successful mutation (`2xx` return / `2xx` `Response.json`)** | `200` (or `2xx`) | **Yes** — active layout + leaf loaders re-run in parallel | Populated with action return value | Stays on current route |
| **Expected validation failure (`Response.json(data, { status: 400 \| 422 })`)** | `400` / `422` | **Yes** — active loaders re-run so page stays consistent | Populated with parsed JSON | Stays on current route |
| **Other client/server `Response` (e.g. `401`, `403`, `409`, non-JSON `400`/`422`, `5xx`)** | `response.status` | **No** | Cleared (`undefined`) | Error (`_error.tsx` / `__cairnError`) or raw response |
| **Redirect (`301`/`302`/`303`/`307`/`308`)** | `3xx` (native) / `200` (`__cairn/data`) | **Yes** — destination route's loaders execute | Cleared (`undefined`) | Redirects to target (`push` or `replace`) |
| **Not-found (`404` `Response`)** | `404` | **No** | Cleared (`undefined`) | Renders `_not-found.tsx` |
| **Uncaught `Error` / `CairnError`** | `500` (or `statusCode`) | **No** — short-circuits before loader revalidation | Cleared (`undefined`) | Renders `_error.tsx` |
| **Back / Forward (`popstate`)** | `200` / `404` | **Yes** (M6.3 loader fetch for target URL) | Cleared (`undefined`) | Restores target history entry |

#### Concurrency & Cancellation Guarantees

- **Two overlapping submissions**: Submission #2 aborts Submission #1's `AbortController` and increments `navigationId`. Submission #1's response is discarded (`currentNavId !== navigationId`); Submission #2 wins, and Submission #2's action and subsequent loader revalidation determine the final UI state.
- **Submission followed by navigation**: `navigate()` aborts the in-flight `submit()` and increments `navigationId`. Any late response from the submission (including any revalidation payload) is discarded; `navigate()` wins and executes loaders for the destination route.
- **Navigation followed by submission**: `submit()` aborts the in-flight `navigate()` and increments `navigationId`. Any late navigation response is discarded; `submit()` wins and its action + revalidated loaders determine the final UI state.
- **Aborted requests whose server-side mutations still complete**: Client cancellation via `AbortController` cancels client-side response handling and signals `request.signal` on the server, **but never rolls back an already-committed server-side mutation**. Discarded responses do not trigger extra client revalidation; subsequent navigations or submissions fetch fresh server state.
- No speculative client cache, optimistic mutation layer, or manual `useRevalidator()` is introduced in M6.4.

---

## 4. Development SSR Body Forwarding (`dev-ssr.ts`)

`packages/cairn-vite/src/dev-ssr.ts` (`toWebRequest()`) must be updated to match `@cairn/node/src/request.ts`:

- **Bodyless methods (`GET`, `HEAD`)**: Construct `new Request(url.toString(), { method, headers, signal })` with no `body` and no `duplex`.
- **Body-carrying methods (`POST`, `PUT`, `PATCH`, `DELETE`)**: Convert `Connect.IncomingMessage` (`req`, a Node `Readable` stream) via `Readable.toWeb(req)` and pass `body: webStream` with `duplex: 'half'` (matching Node >=22 Fetch `Request` requirements).
- **Streaming & single consumption**: Avoids buffering the entire request body in `dev-ssr.ts`, preserves `Content-Length` / chunked `Transfer-Encoding`, preserves multi-value headers and `Set-Cookie` / `Cookie`, and wires `res.once('close', ...)` (`if (!res.writableFinished) controller.abort()`) to `Request.signal` without double-consuming the stream.

---

## 5. Security Model & M6.5 Hardening Contract

For the full threat model, CSRF decision matrix, proxy-origin rules, `413` streaming lifecycle, and error-sanitization contract, see `research/decisions/ADR-016-m6-security-hardening.md`.

| Concern | M6.4 Baseline | M6.5 Contract (`ADR-016`) |
|---|---|---|
| **CSRF / Origin** | `__cairn/data` rejects cross-origin `url` params (`400`); `fetch()` uses `credentials: 'same-origin'` | Fail-closed `Origin` / `Referer` / `Sec-Fetch-Site` validation (`403`) at `createCairnHandler()` for all `POST`/`PUT`/`PATCH`/`DELETE` requests (`GET`/`HEAD` exempt); rejects `same-site`, `none`, `Origin: null`, malformed/conflicting headers, and missing all three headers; explicit `allowedOrigins` opt-in cannot override contradictory or malformed signals |
| **Reverse-proxy origin** | `req.socket.encrypted` + `Host` only | `security.origin` (highest precedence) or opt-in `security.trustProxy` (`X-Forwarded-Proto` / `X-Forwarded-Host` with `400` on conflicting/malformed values; `false` by default) in `@cairn/node` and `dev-ssr.ts` |
| **Body size limits** | Streamed via `Readable.toWeb(req)` | `security.maxBodyBytes` (default `1_048_576` bytes / `413 Payload Too Large`) enforced via `Content-Length` pre-flight and streaming byte-counter (stopping reads and returning `413` with `Connection: close` without premature `req.destroy()`), plus defensive `@cairn/server` enforcement |
| **Open redirects** | Cross-origin `redirect()` triggers full-page `window.location.assign()` on client; internal redirects stay within `base` | Application allowlist guidance |
| **Error sanitization** | JSON error descriptors omit `Error.stack` | Explicit `mode` (`'development' \| 'production'`, default `'production'`) on `CairnServerBuild` / `CreateCairnHandlerOptions` and `isProduction` on `ServerRenderInput`; all production `5xx` responses redact client messages to `"Internal Server Error"` across HTML, `ServerErrorFallback`, and `__cairn/data` JSON while preserving intentional `4xx` messages |
| **Server-only leakage** | M6.2 `cairn:route-strip` already removes `action` and its server-only dependencies from client bundles | — |

### 5.1 Canonical `CairnConfig.security` Shape

- `security.maxBodyBytes?: number` (default `1_048_576`, finite positive safe integer)
- `security.csrf?: { readonly enabled?: boolean; readonly allowedOrigins?: readonly string[] }` (defaults: `enabled: true`, `allowedOrigins: []`)
- `security.origin?: string` (default `undefined`, valid `http:`/`https:` origin without path/query/fragment/credentials)
- `security.trustProxy?: boolean` (default `false`)

Precedence: runtime options (`StartNodeServerOptions.security` / `CreateCairnHandlerOptions.security`) > `CairnServerBuild.security` (`cairn.config.ts`) > defaults.

---

## 6. Package Responsibilities & TypeScript Contracts

- **`@cairn/router`**: `<Form>`, `useSubmit()`, `useActionData()`, `useNavigation()`, `router.submit()`, `SubmitOptions`, `NavigationState`, `RouterSnapshot.actionData`, and `CairnDataResponse` mutation fields.
- **`@cairn/server`**: `executeActionForMatch()`, `handleDataEndpointRequest()` mutation support (`POST`/`PUT`/`PATCH`/`DELETE`), `405` + `Allow` handling, and parallel loader revalidation after non-error actions.
- **`@cairn/react`**: `CairnHydrationData.actionData` round-trip in `renderCairnToStream()` and `hydrateCairn()` (for native `POST` SSR re-renders).
- **`@cairn/vite`**: `dev-ssr.ts` `toWebRequest()` streaming body + `duplex: 'half'` forwarding.
- **`@cairn/node`**: No changes required for M6.4 (`nodeRequestToFetchRequest()` already streams `POST`/`PUT`/`PATCH`/`DELETE` bodies with `duplex: 'half'`).
- **TypeScript / Typegen**: `typegen.ts` already generates `Route.ActionArgs`, `Route.ActionData` (`InferActionData<TAction>` excluding `Response`), and `Route.ComponentProps` (`actionData?: ActionData`). Strictly typed with zero `any`.

---

## 7. M6 Implementation Subphases

| Phase | Scope | Packages | Dependencies |
|---|---|---|---|
| **M6.1** | Core `LoaderArgs`/`ActionArgs`, `SearchValidator`, `CairnHydrationData` extension, `.cairn/types/` `loaderData`/`search` inference | `@cairn/core`, `@cairn/router`, `@cairn/react` | M5 |
| **M6.2** | AST route-module stripping (`loader`/`action` + unused-binding/import pruning) & boundary integration | `@cairn/vite` | M6.1 |
| **M6.3** | Parallel `loader` execution in `createCairnHandler()`, SSR hydration, `useLoaderData()`/`useSearch()`, and `${base}__cairn/data` client navigation | `@cairn/server`, `@cairn/react`, `@cairn/router`, `@cairn/vite` | M6.1, M6.2 |
| **M6.4** | `action` execution, `<Form>` progressive enhancement, `useSubmit()`, `useActionData()`, `useNavigation()`, parallel revalidation, and `dev-ssr.ts` body streaming | `@cairn/server`, `@cairn/router`, `@cairn/react`, `@cairn/vite` | M6.3 |
| **M6.5.1** | Security architecture, `CairnConfig.security` contract, `ADR-016`, and specification alignment | `docs/`, `research/` | M6.4 |
| **M6.5.2** | Strict CSRF (`Origin`/`Referer`/`Sec-Fetch-Site`) & reverse-proxy origin/`trustProxy` enforcement | `@cairn/core`, `@cairn/server`, `@cairn/node`, `@cairn/vite` | M6.5.1 |
| **M6.5.3** | Streaming `maxBodyBytes` (`413`) enforcement without premature connection teardown | `@cairn/node`, `@cairn/vite`, `@cairn/server`, `@cairn/router` | M6.5.2 |
| **M6.5.4** | Production `5xx` error sanitization (`mode` contract) and security Playwright E2E suite | `@cairn/vite`, `@cairn/server`, `@cairn/react`, `e2e/` | M6.5.3 |
