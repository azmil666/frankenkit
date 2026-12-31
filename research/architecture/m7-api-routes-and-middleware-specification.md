# Cairn M7 — API Routes & Composable Middleware Specification

- **Status**: Proposed for Milestone 7 (M7)
- **Date**: 2026-12-31
- **Baseline**: Commit `286fe3a` (`main`), M0–M6 complete and verified.
- **Related ADRs**: `ADR-017-m7-api-routes-and-middleware.md`, `ADR-006`, `ADR-007`, `ADR-012`, `ADR-016`.

---

## 1. Goals and Non-Goals

### Goals
1. Support standalone HTTP endpoints via `route.ts` / `route.js` co-located inside `app/routes/`.
2. Support directory-scoped, composable request middleware via `_middleware.ts` / `_middleware.js` inside `app/routes/`.
3. Preserve Web Fetch `Request` / `Response` as the primary server runtime contract across dev SSR (`@cairn/vite`) and production (`@cairn/server`, `@cairn/node`).
4. Keep `route.ts` and `_middleware.ts` completely isolated from browser bundles (`client` Vite environment).
5. Preserve M6 security defaults (`security.csrf`, `security.maxBodyBytes`, production `500–599` error sanitization) while allowing explicit, statically validated per-endpoint CSRF opt-out for non-cookie APIs.
6. Provide globally typed `context.locals` via module augmentation without breaking existing untyped usage.

### Non-Goals
- CORS middleware or automatic CORS header generation (explicitly deferred beyond M7).
- API-only server builds without React / SSR (`ssr: false` with `route.ts` / `_middleware.ts` is rejected in M7; see Section 3.3).
- Hosting-provider-specific server plugins or non-Node adapters (deferred to M9).
- Built-in ORM, database client, or session storage libraries.
- `defineServerFn()` 3-way RPC transforms (deferred to M9).

---

## 2. Verified Current Baseline

Inspection of M0–M6 at commit `286fe3a` confirms:
1. `packages/cairn-router/src/scanner.ts` (`getSpecialKind`, L18–L25) only recognizes `_layout`, `_error`, and `_not-found`. `route.ts` is currently scanned as a leaf page route (`/route`), and `_middleware.ts` is ignored (`L39–L41`).
2. `packages/cairn-vite/src/virtual-routes.ts` (`L42–L71`) and `plugin.ts` (`L324–L377`) emit `virtual:cairn/routes` identically for both `client` and `ssr` environments.
3. `packages/cairn-vite/src/route-strip.ts` (`L25`) strips only `loader` and `action` exports in `client`.
4. `packages/cairn-server/src/handler.ts` (`createCairnHandler`, `L598–L951`):
   - Validates CSRF globally (`L612–L623`) **before** `stripBase` and `matchRoutes`.
   - Enforces `maxBodyBytes` on `POST`, `PUT`, `PATCH`, `DELETE` (`L625–L661`).
   - Checks `!build.render` (`L694–L699`) **after** `matchRoutes`, returning `500` even if an API endpoint would not use React rendering.
   - Rejects `OPTIONS` and non-`GET/HEAD/POST/PUT/PATCH/DELETE` methods with `405` (`L827–L856`).
5. `packages/cairn-server/src/context.ts` + `packages/cairn-router/src/types.ts` (`L91–L98`) already provide `RequestContext` (`request`, `url`, `headers`, `params`, `locals`, `platformContext?`), initialized with `locals: {}` per request.
6. `packages/cairn-vite/src/dev-ssr.ts` (`L261–L280`) warms up React route modules (`warmupSsrModules`) and collects dev CSS (`collectDevCssForFiles`) for matched routes.

---

## 3. API Routes (`route.ts`) Architecture

### 3.1 File Convention, Extensions & URL Mapping
- **Placement**: Co-located in `routesDir` (default `app/routes/`) alongside page routes.
- **Supported filenames**: `route.ts` and `route.js` only. `.tsx` and `.jsx` are **not** supported for `route` or `_middleware` because API handlers and middleware return Fetch `Response` objects rather than React JSX; `route.tsx` / `_middleware.tsx` MUST be rejected or ignored consistently with `CAIRN_INVALID_ROUTE` (400) so JSX/UI code is never confused with HTTP endpoints.
- **URL mapping**:
  - `app/routes/route.ts` → `/` (root-level API endpoint)
  - `app/routes/api/health/route.ts` → `/api/health`
  - `app/routes/api/users/[id]/route.ts` → `/api/users/[id]`
  - `app/routes/api/files/[...path]/route.ts` → `/api/files/[...path]`
  - Route groups `(v1)/` are stripped from the URL path identically to page routes (`app/routes/(v1)/api/users/route.ts` → `/api/users`).
- **Interaction with pages, layouts & conflicts**:
  - API routes do **not** inherit `_layout.tsx`, `_error.tsx`, or `_not-found.tsx`, and do not participate in React rendering or hydration.
  - A `route.ts` file and a page route (`index.tsx` or `<name>.tsx`) resolving to the same canonical URL pattern (for example, `app/routes/route.ts` + `app/routes/index.tsx`, or `app/routes/users/route.ts` + `app/routes/users.tsx`) MUST fail scanning with `CAIRN_ROUTE_CONFLICT` (400).
  - Multiple `route.*` files in the same directory (e.g. `route.ts` and `route.js`) MUST fail with `CAIRN_ROUTE_CONFLICT` (400).
  - Dynamic directory parameter naming rules (`[id]` vs `[userId]` in sibling branches) apply identically across page routes and API routes.

### 3.2 Handler Contract, `HEAD`, `OPTIONS`, `405`, and CORS
Supported named exports from `route.ts`:
- HTTP method handlers: `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`
- Optional CSRF opt-out: `export const csrf = false;` (static boolean literal; defaults to `true`)

```ts
import type { Route } from './+types/route';

export const csrf = false; // Optional: only for non-cookie/webhook/bearer-token endpoints

export const GET: Route.ApiHandler = async ({ params, url, locals }) => {
  const format = url.searchParams.get('format') ?? 'json';
  return Response.json({ id: params.id, format, requestId: locals.requestId });
};

export const POST: Route.ApiHandler = async ({ request, params }) => {
  const payload = (await request.json()) as { name?: string };
  return Response.json({ id: params.id, updated: payload.name ?? null }, { status: 201 });
};
```

#### Method Dispatch, `HEAD`, `OPTIONS`, and `405`
1. **Unmatched URL**: Falls through to `notFound` handling (`404 Not Found` text when `build.render` is omitted; `_not-found.tsx` on `GET`/`HEAD` when SSR is configured).
2. **Computed `Allow` header**:
   - Includes every exported HTTP method among `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`.
   - When `GET` is exported and `HEAD` is not, `HEAD` is implicitly supported and included in `Allow`.
   - `OPTIONS` is always included in `Allow` (either explicitly exported or handled automatically).
3. **Dispatch rules**:
   - If `request.method` is explicitly exported, invoke it.
   - If `request.method === 'HEAD'` and `HEAD` is omitted while `GET` is exported, invoke `GET` and return a `Response` with the same `status` and `headers` and `null` body.
   - If `request.method === 'OPTIONS'` and `OPTIONS` is omitted, automatically return `204 No Content` with `Allow: <allowedMethods>` and an empty body.
   - If `OPTIONS` is explicitly exported, the exported `OPTIONS` handler completely overrides the automatic `204` response.
   - For any other unsupported method, return `405 Method Not Allowed` (`text/plain; charset=utf-8`) with `Allow: <allowedMethods>`.
4. **No implicit CORS**:
   - Automatic `OPTIONS` `204` + `Allow` does **not** imply CORS support and emits no `Access-Control-Allow-*` headers.
   - CORS configuration and preflight header policies are **explicitly deferred beyond M7**. Applications requiring CORS in M7 can implement it explicitly in `_middleware.ts` or an explicit `OPTIONS` export.

### 3.3 Coexistence with `ssr: false` vs. SSR vs. API-Only Builds
- **SPA-only builds (`ssr: false`)**: Produce a static client bundle (`dist/`) with no server runtime.
- **SSR application builds (`ssr: true`) with API routes**: Produce `dist/client/` and `dist/server/index.js`; `route.ts` and `_middleware.ts` execute in dev SSR (`cairn dev`) and `@cairn/node` (`cairn start`), while remaining completely excluded from `dist/client/`.
- **Diagnostic on `ssr: false` with server routes**: `@cairn/vite` MUST **not** silently omit `route.ts` or `_middleware.ts` from an SPA build. If `scanRoutes()` discovers any `route.ts` or `_middleware.ts` while `ssr: false` during `cairn dev` or `cairn build`, it MUST fail with a non-zero build/CLI error carrying stable diagnostic code `CAIRN_SSR_REQUIRED`, an actionable message, and the offending route/config file location explaining that API routes and middleware require `ssr: true` (or a server runtime).
- **API-only server builds (deferred)**: Building a headless API server without React or `environments.client` is outside M7 scope. Supporting API-only builds in a future milestone would require a dedicated server-only build mode (e.g. `target: 'api'` in `CairnConfig`) that emits `dist/server/index.js` without `environments.client`, `build.render`, or `@cairn/react` dependencies.
- **`build.render`-optional dispatch**: In `createCairnHandler()`, matched `route.ts` endpoints execute even when `build.render` is `undefined` (for example, direct unit/integration tests calling `createCairnHandler(build)` without an SSR renderer).

### 3.4 Generated Route Types (`+types/route.d.ts`)
- `generateRouteTypes()` generates `<outDir>/<relativeRoutesDir>/<relDir>/+types/route.d.ts` for each `route.ts` (parallel to page `+types/<basename>.d.ts`):
  ```ts
  export namespace Route {
    export type Id = 'api/users/[id]/route';
    export type Path = '/api/users/[id]';
    export type Params = { readonly id: string };
    export type ApiArgs = ApiHandlerArgs<Params>;
    export type ApiHandler = (args: ApiArgs) => Response | Promise<Response>;
  }
  ```
- API routes are **excluded** from `CairnRouteRegistry` page-link destinations (`<Link>`, `href()`, `useNavigate()`) so client router navigation cannot accidentally target JSON/HTTP endpoints.

---

## 4. Composable Middleware (`_middleware.ts`) Architecture

### 4.1 File Convention & Alternatives Evaluated
- **Chosen convention**: `_middleware.ts` / `_middleware.js` placed in any directory under `app/routes/`.
  - `app/routes/_middleware.ts` applies globally to all routes (pages, API routes, and `__cairn/data`).
  - `app/routes/api/_middleware.ts` applies to `/api/*`.
  - `app/routes/dashboard/_middleware.ts` applies to `/dashboard/*`.
- **Alternatives rejected**:
  - *Single `src/middleware.ts`*: Requires manual `pathname.startsWith(...)` branching for subtree concerns.
  - *Per-route `export const middleware = [...]`*: Couples server middleware arrays into client page modules and complicates AST stripping.
- **Conflict rule**: Multiple `_middleware.*` files in the same directory fail scanning with `CAIRN_ROUTE_CONFLICT` (400).

### 4.2 Execution Order, Request Pipeline & `next()` Semantics
```text
HTTP Request
  │
  ▼
1. Parse URL & detect __cairn/data
  │
  ▼
2. stripBase() + matchRoutes() (URL/manifest only — no user code runs yet)
  │
  ▼
3. CSRF Gate (validateCsrfRequest; bypassed ONLY for matched route.ts with csrf === false)
  │
  ▼
4. Body-Size Limit Gate (Content-Length preflight + createLimitedBodyStream on POST/PUT/PATCH/DELETE)
  │
  ▼
5. Middleware Chain (runs ONCE per HTTP request, outer-to-inner)
  ├─► Root _middleware.ts (before next)
  │     └─► Subtree _middleware.ts (before next)
  │           ├─► Matched API route.ts (GET/POST/...)
  │           ├─► Matched Page (action -> loaders -> SSR render)
  │           └─► __cairn/data (action -> loaders -> JSON)
  │     └─► Subtree _middleware.ts (after next)
  └─► Root _middleware.ts (after next)
  │
  ▼
HTTP Response (500–599 sanitized in production)
```

#### Contract Rules (`(context, next) => Response | Promise<Response>`)
1. **Default export**: `_middleware.ts` exports `default` as a single `CairnMiddleware` function (or `readonly CairnMiddleware[]` executed sequentially in declaration order).
2. **`next()` single-call invariant**: Each middleware invocation may call `next()` **at most once**. Calling `next()` more than once MUST throw `CairnError` (`CAIRN_MIDDLEWARE_ERROR`, 500) to prevent duplicate downstream execution or corrupted `RequestContext`.
3. **Short-circuiting**: Returning a `Response` without calling `await next()` short-circuits inner middleware and the target handler (e.g. `401 Unauthorized`, `redirect('/login')`).
4. **Exception & redirect propagation**: Thrown `Response` (such as `redirect()`) or `Error` / `CairnError` from inner middleware or handlers rejects the `await next()` promise. Outer middleware may `try/catch` around `await next()` to recover or transform application errors, **provided** it checks `context.request.signal.aborted` (and rethrows or returns `499`) so client-abort cancellation is never converted into an ordinary `500` response. Uncaught rejections reach `createCairnHandler()`'s error handler and production `500–599` sanitization.
5. **Zero-buffering header modification & stream ownership**:
   - Middleware MUST **not** buffer `response.body` (`text()` / `arrayBuffer()`).
   - When modifying headers on a `Response` whose headers may be immutable (e.g., `Response.redirect()` or `Response.json()`), middleware creates a shallow header-mutable wrapper without reading the body stream:
     ```ts
     const res = await next();
     const out = new Response(res.body, {
       status: res.status,
       statusText: res.statusText,
       headers: new Headers(res.headers),
     });
     out.headers.set('x-request-id', requestId);
     return out;
     ```
   - `request.body` is owned by the target handler/action; if middleware consumes `request.body` before `next()`, downstream handlers cannot re-read it.
6. **Header precedence**: Inner middleware and the target handler set initial headers; outer middleware runs **after** `await next()` and can `.set()` (override) or `.append()` (e.g. `set-cookie`) headers on the returned `Response`.
7. **`__cairn/data` parity (single execution per HTTP request)**:
   - Middleware runs **once per HTTP request**.
   - On `${base}__cairn/data?url=<encodedTarget>`, `createCairnHandler()` first validates the `url` query parameter before running any user middleware or handlers:
     - **Missing `url`, invalid URL, or cross-origin `url`**: Returns `400 JSON` (`{ __cairnError: true, status: 400 }`) immediately without executing middleware or handlers.
     - **Target URL outside `base` or not matching any page route**: Returns `404 JSON` (`{ __cairnNotFound: true, status: 404 }`) without executing page loaders.
     - **Target URL matching an API `route.ts` endpoint**: Returns `404 JSON` (`{ __cairnNotFound: true, status: 404 }`), never invoking the `route.ts` handler through the page data endpoint.
   - When the target URL matches a page route, `createCairnHandler()` selects that target page route's `_middleware.ts` chain and executes it **once** around `handleDataEndpointRequest()`.
   - If middleware short-circuits with a redirect or `401`/`403` `Response`, `handleDataEndpointRequest()` maps it via `toDataEndpointResponseResult()` so client navigation handles auth redirects consistently.
8. **Cancellation**: `request.signal` is preserved on `context.request` and propagates through downstream middleware, handlers, `loader`/`action` execution, and response stream cleanup. If the client disconnects (`request.signal.aborted === true`), Cairn preserves its M5/M6 internal `499` cancellation classification in `createCairnHandler()`, and middleware error handlers must not mask aborts as `500`.

### 4.3 Typed `locals` via Module Augmentation
The canonical `CairnAppLocals` interface is declared directly in `@cairn/router` (where `RouteDataContext`, `LoaderArgs`, `ActionArgs`, `ApiHandlerArgs`, and generated `+types/*` contracts live):

```ts
// Declared directly in @cairn/router
export interface CairnAppLocals {}

export type CairnLocals = keyof CairnAppLocals extends never
  ? Record<string, unknown>
  : CairnAppLocals;
```

- **Default behavior**: When `CairnAppLocals` is empty, `CairnLocals` evaluates to `Record<string, unknown>` (100% backward-compatible with M6).
- **Application extension**: Applications augment `@cairn/router` globally (for example in `src/env.d.ts`). SPA projects without `@cairn/server` installed can use this contract directly:
  ```ts
  declare module '@cairn/router' {
    interface CairnAppLocals {
      requestId: string;
      user: {
        id: string;
      } | null;
    }
  }
  ```
- **Shared everywhere automatically**: Because `RouteDataContext`, `MiddlewareContext`, `LoaderArgs`, `ActionArgs`, `ApiHandlerArgs`, `getRequestContext()`, and generated `+types/*` route types all reference `RouteDataContext['locals']` (`CairnLocals`), typed `locals` flows consistently across middleware, loaders, actions, API handlers, and SSR without extra generics in generated `+types/*` files.

---

## 5. Security & Client Isolation

### 5.1 CSRF Opt-Out Contract (`export const csrf = false`)
- **Permitted auth models**: Only non-cookie endpoints — bearer/JWT `Authorization` header APIs, HMAC/signature-verified webhooks, or intentionally public unauthenticated endpoints.
- **Cookie/session endpoints**: Any mutation endpoint relying on browser `Cookie` authentication MUST keep `csrf: true` (the default), because browsers attach cookies automatically on cross-site requests.
- **Static & runtime validation**:
  - `@cairn/vite` statically inspects any `export ... csrf` in `route.ts` during dev/build: only `export const csrf = false;` or `export const csrf = true;` (a boolean literal `const`) is permitted. Non-boolean or dynamic initializers (e.g. `export const csrf = envFlag`, `export let csrf = false`, `export const csrf = 'false'`) MUST fail the build/dev run with a non-zero error carrying stable diagnostic code `CAIRN_INVALID_ROUTE_CONFIG`, an actionable message, and the offending route file location.
  - At runtime, `createCairnHandler()` verifies `csrf === undefined || typeof csrf === 'boolean'` (fail-closed `500` otherwise) and skips `validateCsrfRequest()` **only** when `matchedRoute.kind === 'api'` and `apiModule.csrf === false` (never on `__cairn/data`, page actions, or `route.ts` without `csrf = false`).
- **Pipeline ordering**: `stripBase()` + `matchRoutes()` (manifest-only, no handler execution) → CSRF gate → `maxBodyBytes` body-limit gate → `_middleware.ts` chain → target handler.

### 5.2 Server-Only Virtual Module Isolation
- `route.ts` and `_middleware.ts` are excluded from `virtual:cairn/routes` and emitted exclusively in `virtual:cairn/server-routes` (imported only by `virtual:cairn/server-entry` in `ssr`).
- `cairn:boundaries` blocks any client import of `route.*` or `_middleware.*` with `CAIRN_BOUNDARY_VIOLATION`.

---

## 6. Acceptance Criteria
1. `route.ts` / `route.js` (and rejection of `route.tsx` / `_middleware.tsx`) works across `cairn dev` (`ssr: true`) and `@cairn/node`, with `HEAD` fallback, automatic `OPTIONS` `204` + `Allow` (no CORS headers), `405` + `Allow`, and `CAIRN_ROUTE_CONFLICT` on page-route collisions.
2. `ssr: false` with `route.ts` or `_middleware.ts` fails cleanly with `CAIRN_SSR_REQUIRED`.
3. `_middleware.ts` executes once per HTTP request (outer-to-inner) across SSR, API routes, and `__cairn/data`, enforces single-call `next()`, supports zero-buffering header updates, and shares typed `CairnAppLocals` across middleware/loaders/actions/API handlers.
4. `export const csrf = false` is statically validated and allows webhook/token `POST`s while keeping `csrf: true` enforced for all other mutations.
