# ADR-014: M6.4 Server Actions, Mutation Transport & Dev SSR Body Forwarding

- **Status**: Accepted (Implemented in M6.4)
- **Date**: 2026-12-29
- **Baseline**: Commit `181e35c` (`main`), M6.1–M6.3 complete.
- **Related**: `m6-route-data-and-mutations-specification.md`, `ADR-012-m6-route-data-and-mutations.md`, `ADR-015-m6-form-and-revalidation-semantics.md`.

---

## Context

M6.3 implemented parallel route `loader` execution, SSR hydration, and the `${base}__cairn/data?url=...` client GET/HEAD transport. M6.4 introduces server-side route mutations (`action`) and needs clear policies for HTTP methods, route ownership, mutation transport, error/redirect handling, and development SSR body forwarding.

## Decisions

### 1. Leaf-Route Action Ownership

- Only the matched **leaf route** (`match.route`) executes `action` exports. Ancestor `_layout.tsx` modules do not execute `action` functions.
- **Rationale**: Layout components wrap multiple routes and should not ambiguously compete for a single form `POST` body. Layout data stays fresh via automatic loader revalidation after the leaf action completes.

### 2. Supported Mutation Methods (`POST`, `PUT`, `PATCH`, `DELETE`), `404` vs `405`, & `Allow` Semantics

- Route `action` functions accept `POST`, `PUT`, `PATCH`, and `DELETE`. `GET` and `HEAD` invoke `loader`s, never `action`.
- **Unmatched route (`404`)**: Both document requests and `__cairn/data` mutation requests targeting an unmatched or out-of-base route return **`404 Not Found`** (not `405`).
- **Matched route without `action` receiving a mutation method**: Returns **`405 Method Not Allowed`** with **`Allow: GET, HEAD`**.
- **Matched route receiving any other unsupported method (e.g. `OPTIONS`, `TRACE`)**: Returns **`405 Method Not Allowed`** with **`Allow: GET, HEAD, POST, PUT, PATCH, DELETE`** when `action` is exported, or **`Allow: GET, HEAD`** when no `action` is exported.
- **Native no-JS `POST` lifecycle**: Native `<Form method="post">` submits directly to the route URL. On `200` return values, Cairn re-runs active loaders and renders SSR HTML with HTTP `200` (it does not auto-redirect; apps wanting refresh-safe PRG return `redirect()`). On `Response.json(data, { status: 400 | 422 })`, Cairn extracts the JSON payload into `actionData`, re-runs active loaders, and renders SSR HTML (not raw JSON) preserving status `400`/`422` with `actionData` in `#__CAIRN_DATA__`. On `3xx` redirects, `@cairn/server` returns HTTP `3xx` directly for standard PRG.

### 3. Unified `${base}__cairn/data` Transport for Mutations

- Enhanced client submissions send `POST`/`PUT`/`PATCH`/`DELETE` requests to `${base}__cairn/data?url=<encodedTarget>` with `FormData`, `application/x-www-form-urlencoded`, `application/json`, or `text/plain` bodies and `credentials: 'same-origin'`.
- Successful or `400`/`422` JSON validation responses return `{ actionData, loaderData, search }` (preserving `200`, `400`, or `422` status).
- Other non-OK `Response`s (e.g. `401`, `403`, `409`, non-JSON `4xx`, `5xx`) and uncaught errors return `{ __cairnError: true, message, status }` without `Error.stack` in production and without revalidating loaders.
- Redirects return `200` `{ __cairnRedirect: true, location, status }` so `fetch()` does not silently follow 3xx redirects to HTML.
- **Rationale**: Reusing `${base}__cairn/data` avoids query-parameter collisions, HTML-vs-JSON CDN cache collisions, and duplicated same-origin/base-stripping logic.

### 4. Streaming Request-Body Forwarding in `dev-ssr.ts`

- `packages/cairn-vite/src/dev-ssr.ts` (`toWebRequest()`) must convert `Connect.IncomingMessage` for non-GET/HEAD methods using `Readable.toWeb(req)` with `duplex: 'half'`, matching `@cairn/node/src/request.ts`.
- **Rationale**: Guarantees identical `request.formData()`, `request.json()`, `request.text()`, header/cookie, and `AbortSignal` behavior between `cairn dev` and `cairn start` without buffering request bodies in memory.

### 5. Security Boundary (M6.4 vs. M6.5)

- M6.4 enforces same-origin target URL validation on `__cairn/data`, `credentials: 'same-origin'`, `assertJsonSerializable()` on `actionData`, and stack-free error JSON descriptors.
- Full `Origin`/`Referer`/`Sec-Fetch-Site` CSRF validation (`403`) and configurable `maxBodyBytes` (`413`) limits are explicitly scoped to **M6.5**.

## Consequences

- `createCairnHandler()` handles both `GET`/`HEAD` loaders and `POST`/`PUT`/`PATCH`/`DELETE` actions through a single Fetch handler.
- `dev-ssr.ts` and `@cairn/node` share identical Web `Request` stream semantics on Node >=22.
