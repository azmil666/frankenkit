# ADR-012: M6 Route Data, Mutations & Progressive Forms

- **Status**: Accepted (Implemented in M6)
- **Date**: 2026-12-29
- **Context**: Cairn M5 provides streaming SSR, hydration, and `@cairn/node`, but lacks route data loading, mutations, and typed search parameters.

## Decisions

1. **Co-located Route `loader` and `action` Exports**
   - Routes export `loader` (GET/HEAD data) and `action` (POST/PUT/PATCH/DELETE mutations) executed exclusively on the server via `@cairn/server`.
   - Ancestor layout and leaf `loader`s execute in parallel via `Promise.all()`.
   - _Rejected_: Next.js-style RSC-only async server components (deferred) or separate `*.loader.ts` files (more boilerplate, worse colocation).

2. **Library-Agnostic Search Parameter Validation (`validateSearch`)**
   - Routes may export a `validateSearch(raw)` function compatible with plain TypeScript, Zod, Valibot, or Standard Schema without bundling a mandatory validation library into `@cairn/router`.
   - _Rejected_: Hardcoding Zod as a core dependency of `@cairn/router`.

3. **Progressive `<Form>` & Parallel Tree Revalidation**
   - `<Form>` renders a standard `<form>` for no-JS fallback and upgrades to `fetch()` with `AbortController` + `useNavigation()` pending state when hydrated.
   - After an `action` completes (or redirects), active loaders for the matched route tree re-run in parallel.
   - _Rejected_: Complex client normalized entity caches or ISR tags in M6.

4. **Dedicated `${base}__cairn/data?url=...` Client Data Transport**
   - Client-side navigations and `<Form>` submissions fetch JSON via `${base}__cairn/data?url=<encodedTarget>`, avoiding user query-string collisions (unlike `?_cairn_data=1`) and browser/CDN HTML-vs-JSON cache collisions (unlike `Accept`/`Vary` headers on the same URL).
   - Redirects on data requests return a `200` JSON redirect descriptor (`{ __cairnRedirect: true, location, status }`) so `fetch()` does not silently follow `302` redirects to HTML.

5. **M6 Security Baseline**
   - Enforce same-origin (`Origin` / `Referer` / `Sec-Fetch-Site`) CSRF checks on `POST`/`PUT`/`PATCH`/`DELETE` actions, bounded `maxBodyBytes` (default 1 MB) in both `@cairn/node` and `dev-ssr.ts`, and sanitized production error payloads.

## Consequences

- `dev-ssr.ts` must be updated to stream `POST`/`PUT`/`PATCH`/`DELETE` request bodies with `duplex: 'half'` (matching `@cairn/node`).
- Requires AST server-export stripping (`ADR-013`) before `loader`/`action` can safely co-exist with client-bundled route components.
