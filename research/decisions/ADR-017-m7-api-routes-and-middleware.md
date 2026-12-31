# ADR-017: M7 API Routes (`route.ts`) and Composable Middleware (`_middleware.ts`)

- **Status**: Proposed for Milestone 7 (M7)
- **Date**: 2026-12-31
- **Baseline**: Commit `286fe3a` (`main`), M0–M6 complete.
- **Related**: `m7-api-routes-and-middleware-specification.md`, `ADR-006`, `ADR-007`, `ADR-012`, `ADR-016`.

---

## Context

Cairn M6 provides co-located page `loader` and `action` exports, progressive `<Form>` mutations, AST export stripping, and M6.5 security hardening. However, applications also need standalone HTTP endpoints (`GET`/`POST`/webhooks returning raw `Response`s without React rendering) and composable request middleware (authentication, request IDs, logging, response headers) shared across pages, loaders, actions, `__cairn/data`, and API routes.

## Decisions

1. **Co-located `route.ts` / `route.js` API Endpoints in `app/routes/`**
   - `route.ts` / `route.js` files (excluding `.tsx`/`.jsx`) live alongside pages in `routesDir` and export named HTTP method handlers (`GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`) accepting `Route.ApiArgs` and returning `Response | Promise<Response>`.
   - `HEAD` falls back to `GET` (body stripped) when `HEAD` is omitted; unexported `OPTIONS` automatically returns `204 No Content` with `Allow` (without emitting CORS headers; CORS is explicitly deferred beyond M7); explicit `OPTIONS` exports override automatic behavior; other unsupported methods return `405 Method Not Allowed` with `Allow`.
   - Same-URL conflicts with page routes fail scanning with `CAIRN_ROUTE_CONFLICT` (400).
   - `route.ts` / `_middleware.ts` discovered in `ssr: false` builds fail with a non-zero build/CLI error (`CAIRN_SSR_REQUIRED`, actionable message, and offending file path) rather than being silently omitted; API-only server builds without React remain deferred beyond M7.
   - `createCairnHandler()` executes matched API routes even when `build.render` is omitted.

2. **Directory-Scoped `_middleware.ts` with `next()` Composition & Typed `locals`**
   - `_middleware.ts` / `_middleware.js` files apply to their directory subtree and execute **once per HTTP request**, outer-to-inner, with `(context: MiddlewareContext, next: () => Promise<Response>) => Response | Promise<Response>`.
   - Calling `next()` more than once throws `CAIRN_MIDDLEWARE_ERROR` (500).
   - Middleware shares request-scoped state via `context.locals` (`CairnLocals`, defaulting to `Record<string, unknown>` and globally extensible via `declare module '@cairn/router' { interface CairnAppLocals { ... } }` so SPA and SSR apps share the same declaration), can short-circuit by returning a `Response`, and modifies response headers without buffering `response.body`.
   - Target-route middleware executes once around `${base}__cairn/data` requests so client-side navigations cannot bypass route-tree middleware guards.

3. **Server-Only Virtual Module Isolation**
   - `route.ts` and `_middleware.ts` are excluded from `virtual:cairn/routes` and loaded exclusively via `virtual:cairn/server-routes` in the `ssr` environment.
   - `cairn:boundaries` blocks any client import of `route.*` or `_middleware.*` with `CAIRN_BOUNDARY_VIOLATION`.

4. **Security Defaults & Statically Validated Per-Endpoint CSRF Opt-Out**
   - Request pipeline order: URL parse → `stripBase()` + `matchRoutes()` (manifest-only) → CSRF gate → `maxBodyBytes` body-limit gate → `_middleware.ts` chain → target handler.
   - `security.csrf` remains enabled by default for all routes; `route.ts` endpoints using non-cookie auth (bearer tokens, signed webhooks, public endpoints) may opt out via `export const csrf = false;` (statically validated as a boolean literal `const`, rejecting non-boolean/dynamic values at build/dev time with `CAIRN_INVALID_ROUTE_CONFIG`).

## Consequences

- **Positive**: Clean single-tree `app/routes/` convention, zero client bundle exposure for server handlers/middleware, globally typed `locals` via module augmentation, and full parity between SSR HTML, `__cairn/data`, and API routes.
- **Negative / Risks**: `createCairnHandler()` must match the target route before running CSRF checks so `route.ts` `csrf = false` can be honored without executing handler/middleware code first.
