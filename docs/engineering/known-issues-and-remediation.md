# FrankenKit — Engineering Issues Register & Remediation Plan

## A. Document Metadata

- **Project:** FrankenKit (`@frankenkit/core`, `@frankenkit/router`, `@frankenkit/server`, `@frankenkit/react`, `@frankenkit/node`, `@frankenkit/vite`, `@frankenkit/cli`, `create-frankenkit`)
- **Document Purpose:** Single source of truth for all engineering defects, architectural gaps, documentation discrepancies, and remediation milestones identified during the comprehensive framework engineering audit, prior to any remediation implementation or public `0.1.0` npm release.
- **Created:** 2027-01-01
- **Repository Branch & HEAD (Verified at Inspection):** `main` @ `06513de3a6828d735ecf70d3428e004a0f5fa4ce`
- **Audit Baseline:** Comprehensive M0–M8 framework audit (Phases 1–14)
- **Status Definitions:**
  - `UNVERIFIED` — Reported by audit or static inspection; requires independent reproduction or runtime verification before remediation is designed.
  - `CONFIRMED` — Behavior or discrepancy directly observed in repository source files, configuration, or runtime output.
  - `PARTIALLY CONFIRMED` — Core condition observed in source/docs, with secondary runtime edge cases still requiring reproduction.
  - `NOT REPRODUCIBLE` — Retained for historical auditability when independent verification disproves a reported issue.
- **Verification Note:** Findings in this register originate from the comprehensive framework engineering audit. Any item marked `UNVERIFIED` or `PARTIALLY CONFIRMED` must be independently reproduced before implementation begins, and no claim of remediation is valid until its required regression tests pass.

---

## B. Executive Summary

FrankenKit is a pre-beta (`0.1.0`), pure-ESM, TypeScript-strict React 19 + Vite 8 framework with an acyclic 8-package monorepo architecture, deterministic file-based routing, out-of-band type generation, AST-based client route stripping, opt-in streaming SSR, Web Fetch request/middleware handling, fail-closed CSRF/body-limit protections, and descriptor-hardened Node static serving.

**Previously Reported Verification Baseline** _(not rerun during this documentation task)_:

- `CI=true pnpm test`: 28 test files / 203 tests passed
- `pnpm test:compat`: 1 test file / 2 compatibility tests passed
- `pnpm test:e2e`: 13 Playwright E2E tests passed
- `pnpm verify:packages`: Passed (8 lockstep `0.1.0` manifests, 8 tarballs, standalone SPA + SSR consumers)
- `pnpm verify:npm-consumer`: Passed (isolated local npm registry, `npm create frankenkit@0.1.0`, `npm install`, build, SSR HTTP + `SIGTERM`)
- `pnpm bench:budgets`: Passed (`examples/basic` and `examples/ssr` within bundle budgets)
- `pnpm audit --prod`: 0 known vulnerabilities
- `docker/verify.mjs`: Pending (local Docker daemon unavailable)

**Main Engineering Risk Areas:**

1. **Production SSR Asset & Hydration Parity:** `<Links />` omits layout and `_not-found` assets in production manifests, while loader-triggered 404s and 500 error pages can mismatch or lose `RouterContext` on SSR/hydration.
2. **Source Maps & Static Boundaries:** Stripped `loader`/`action` code can remain inside `sourcesContent` when source maps are enabled, `.map` files are served if emitted, and static AST checks have computed/destructured bypasses.
3. **Dev SSR vs Production Runtime Parity:** `dev-ssr.ts` overwrites multi-value `Set-Cookie`, lacks `drain` backpressure and abort cancellation, and splits `</head>` across chunks naively.
4. **Data/Middleware Contract Consistency:** 2xx loader `Response` headers/`Set-Cookie` are discarded, `assertJsonSerializable` is only enforced on `/__frankenkit/data` (not SSR), and middleware returning a `Response` after `await next()` breaks `/__frankenkit/data`.
5. **Documentation & DX Drift:** `apps/website/src/data/docs.ts` contains four non-compiling or non-existent API examples, and `docs/project-status.md` / `docs/roadmap.md` retain stale pre-M8 statements.

**Why FrankenKit Is Not Yet Ready for Public `0.1.0` Release:**
The P0 correctness, hydration, source-map leakage, and documentation-accuracy blockers above can cause broken production layout styling, failed client hydration on error/404 paths, server-code leakage when source maps are enabled, or failing starter code copied straight from official docs. All confirmed P0 issues and applicable P1 issues must be resolved and verified—alongside Docker SSR verification—before reconsidering a public `0.1.0` npm release.

---

## C. Complete Issue Register

### 1. Production Rendering and Asset Handling

#### FK-001 — Production `<Links />` omits matched layout and `_not-found` CSS/preloads

- **Category:** Production rendering and asset handling
- **Initial Priority:** P0
- **Verification Status:** `RESOLVED (M9.1)`
- **Affected Package & Files:** `@frankenkit/react` — [`packages/frankenkit-react/src/server/document.tsx`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-react/src/server/document.tsx), [`packages/frankenkit-vite/src/manifest.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/manifest.ts)
- **Relevant Symbols & Line References:** `Links()` (`document.tsx:177-187`), `buildClientAssetManifest()` (`manifest.ts:103-124`)
- **Description:** `manifest.ts` populates per-module CSS and modulepreload hints in `clientManifest.routes[entry.id]` for layouts, error boundaries, and `_not-found` routes. However, `Links()` in `document.tsx:177` only looks up `clientManifest.routes[routeId]` (the matched leaf route ID), ignoring `layoutIds` and `notFoundRoute.id`.
- **Expected Behavior:** Production SSR `<head>` should emit deduplicated stylesheets and modulepreload hints for the entry, all matched ancestor layouts (`layoutIds`), and `_not-found` (when rendering 404) as well as the leaf route.
- **Actual Behavior:** Only `entryStyles` and the leaf route's `routes[routeId]` assets are emitted in production; layout-only CSS is omitted (masked in dev because `dev-ssr.ts` merges CSS).
- **User / Developer Impact:** Flash of unstyled content (FOUC) or missing layout styles in production SSR applications.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Pass matched `layoutIds` (and effective `notFoundRouteId` when 404) in `FrankenKitDocumentContextValue` and aggregate assets across all active route/layout entries in `Links()`.
- **Required Regression Tests:** Unit test with a multi-layout `ClientAssetManifest` verifying `<Links />` emits layout + leaf CSS/preloads without duplicates, plus a production SSR E2E test verifying layout CSS loads on `frankenkit start`.
- **Dependencies / Related:** Related to `FK-002`, `FK-003`.
- **Release Gate:** `REQUIRED`

---

### 2. SSR, Error Boundaries, and Hydration

#### FK-002 — Loader-generated 404 responses cause SSR/client hydration mismatch

- **Category:** SSR, error boundaries, and hydration
- **Initial Priority:** P0
- **Verification Status:** `RESOLVED (M9.1)`
- **Affected Package & Files:** `@frankenkit/react`, `@frankenkit/server` — [`packages/frankenkit-react/src/server/render.tsx`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-react/src/server/render.tsx), [`packages/frankenkit-react/src/client/hydrate.tsx`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-react/src/client/hydrate.tsx), [`packages/frankenkit-server/src/handler.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-server/src/handler.ts)
- **Relevant Symbols & Line References:** `renderFrankenKitToStream()` (`render.tsx:177-189`), `hydrateFrankenKit()` (`hydrate.tsx:100-141`), `renderNotFoundFromLoader()` (`handler.ts:1098-1127`)
- **Description:** When a loader throws a 404 `Response`, `handler.ts` renders the `_not-found` boundary with HTTP 404, but `render.tsx:177-181` still serializes `hydrationData.routeId = input.match.route?.id ?? null` and `statusCode: 404` without instructing `hydrateFrankenKit()` to render `_not-found`.
- **Expected Behavior:** Client hydration should render the exact same `_not-found` component (inside its ancestor layouts) that SSR rendered for a loader-triggered 404.
- **Actual Behavior:** Inspected in `render.tsx:177-189`; runtime hydration mismatch still needs explicit Playwright E2E reproduction.
- **User / Developer Impact:** React hydration mismatch warnings and client UI replacing the 404 view with the matched leaf route component (potentially with missing loader data).
- **Security Implications:** None directly, though unexpected leaf-route UI exposure on a 404 URL is undesirable.
- **Proposed Remediation Direction:** Include a `notFound` / `notFoundId` indicator in `FrankenKitHydrationData` (validated in `hydration-data.ts`) and honor it in `hydrateFrankenKit()` / `createRouter()`.
- **Required Regression Tests:** Vitest hydration test + Playwright E2E test where a loader throws `new Response(null, { status: 404 })` and client hydration produces zero React warnings and keeps `_not-found` mounted.
- **Dependencies / Related:** Related to `FK-001`, `FK-003`.
- **Release Gate:** `REQUIRED`

#### FK-003 — SSR 5xx error rendering bypasses `FrankenKitRouter` / `RouterContext` and `_layout` wrappers

- **Category:** SSR, error boundaries, and hydration
- **Initial Priority:** P0
- **Verification Status:** `RESOLVED (M9.1)`
- **Affected Package & Files:** `@frankenkit/react`, `@frankenkit/server` — [`packages/frankenkit-react/src/server/render.tsx`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-react/src/server/render.tsx), [`packages/frankenkit-server/src/handler.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-server/src/handler.ts)
- **Relevant Symbols & Line References:** `renderFrankenKitToStream()` (`render.tsx:203-211`), `resolveModulesForServerMatch()` (`handler.ts:174-186`)
- **Description:** When `input.status >= 500 && input.error !== undefined`, `render.tsx:203-211` renders `<ErrorComponent error={safeError} reset={() => {}} />` directly instead of `<FrankenKitServerApp>`. Any custom `_error.tsx` calling `useLocation()`, `useParams()`, `useNavigate()`, or rendering `<Link>` throws `FRANKENKIT_ROUTER_CONTEXT_MISSING`. It also drops parent `_layout.tsx` wrappers and falls back to `Object.keys(input.modules.errors)[0]` when `match.errorId` is unset (which can pick an unrelated error boundary because `handler.ts:177-186` eagerly loads all `manifest.errors`).
- **Expected Behavior:** Custom `_error.tsx` should render inside router context (and applicable ancestor layouts) during SSR 5xx responses, matching client-side `RouteErrorBoundary` behavior, and hydrate cleanly without mismatch.
- **Actual Behavior:** Confirmed by source inspection in `render.tsx:203-211`.
- **User / Developer Impact:** Custom `_error.tsx` pages that use `<Link>` or `useLocation()` crash SSR with fallback error pages.
- **Security Implications:** Production error sanitization must remain intact (`safeError` must never leak internal messages when `isProduction` is true).
- **Proposed Remediation Direction:** Render SSR 5xx errors through `<FrankenKitServerApp>` with `initialLoadError` (preserving ancestor layouts outside the error boundary) and serialize sanitized error state for hydration. Also scope `resolveModulesForServerMatch` to ancestor `_error` boundaries only.
- **Required Regression Tests:** SSR + hydration tests where `_error.tsx` uses `<Link>` and `useLocation()`, verifying 500 status, production error sanitization, layout preservation, and zero hydration warnings.
- **Dependencies / Related:** Related to `FK-002`, `FK-018`.
- **Release Gate:** `REQUIRED`

#### FK-004 — `render.tsx` registers `abort` listener after `renderToPipeableStream()`

- **Category:** SSR, error boundaries, and hydration
- **Initial Priority:** P2
- **Verification Status:** `RESOLVED (M9.1)`
- **Affected Package & Files:** `@frankenkit/react` — [`packages/frankenkit-react/src/server/render.tsx`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-react/src/server/render.tsx)
- **Relevant Symbols & Line References:** `renderFrankenKitToStream()` (`render.tsx:297-300`)
- **Description:** `input.request.signal.addEventListener('abort', onAbort, { once: true })` is reportedly attached after `renderToPipeableStream(...)`. If `onShellError` fires synchronously inside `renderToPipeableStream`, `cleanup()` can run before the listener is registered, leaving an uncleaned listener on `request.signal`.
- **Expected Behavior:** Abort listener registration and cleanup should be symmetric regardless of synchronous vs asynchronous `onShellError`.
- **Actual Behavior:** Not yet reproduced.
- **User / Developer Impact:** Minor potential listener leak on long-lived `AbortSignal` instances during synchronous shell errors.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Register `onAbort` before `renderToPipeableStream` (or skip registration if already settled).
- **Required Regression Tests:** Unit test simulating synchronous `onShellError` and verifying `request.signal` has no dangling listener.
- **Dependencies / Related:** None.
- **Release Gate:** `OPTIONAL`

---

### 3. Source Maps and Client/Server Boundaries

#### FK-005 — Stripped `loader`/`action` source retained in `sourcesContent` of client source maps

- **Category:** Source maps and client/server boundaries
- **Initial Priority:** P0
- **Verification Status:** `RESOLVED (M9.2)`
- **Affected Package & Files:** `@frankenkit/vite` — [`packages/frankenkit-vite/src/route-strip.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/route-strip.ts), [`packages/frankenkit-vite/src/plugin.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/plugin.ts)
- **Relevant Symbols & Line References:** `applyRemovalsWithMap()` (`route-strip.ts`), `routeStripPlugin.generateBundle()` (`plugin.ts`)
- **Description:** `applyRemovalsWithMap` returned `sourcesContent: [code]` with unstripped code, and Vite/Rolldown's source-map collapsing retained the earlier `vite:oxc` TSX `sourcesContent` on final client `.map` files whenever `build.sourcemap` was enabled (`true`, `'inline'`, or `'hidden'`).
- **Expected Behavior:** Client source maps must never embed stripped server-only code (`loader`, `action`, or server-only imports) in `sourcesContent`.
- **Actual Behavior:** Fixed in `route-strip.ts` (blanks removed ranges in `sourcesContent` while preserving newlines/mappings) and in `plugin.ts` (`generateBundle` nulls out `sourcesContent` entries for route files under `routesDirAbsolute` in client builds while preserving non-route client component `sourcesContent` and v3 mappings).
- **User / Developer Impact:** Server business logic, internal queries, or comments in `loader`/`action` leak into client source maps whenever `build.sourcemap` is enabled.
- **Security Implications:** High information disclosure risk when `build.sourcemap` is enabled (`true` or `'inline'`, or `'hidden'` combined with `FK-006`).
- **Proposed Remediation Direction:** Blank/redact removed character ranges in `sourcesContent` (preserving line/column alignment) and redact route `sourcesContent` in client `generateBundle`.
- **Required Regression Tests:** `route-strip.test.ts` and `ssr-build.test.ts` with `build.sourcemap: true` asserting stripped `loader`/`action` bodies are absent from generated `.map` `sourcesContent` while client component maps remain valid.
- **Dependencies / Related:** Directly paired with `FK-006`.
- **Release Gate:** `REQUIRED`

#### FK-006 — Production static server serves `.map` files publicly when emitted

- **Category:** Source maps and client/server boundaries
- **Initial Priority:** P0
- **Verification Status:** `RESOLVED (M9.2)`
- **Affected Package & Files:** `@frankenkit/node` — [`packages/frankenkit-node/src/static.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-node/src/static.ts)
- **Relevant Symbols & Line References:** `MIME_TYPES['.map']` (`static.ts:15`), `tryServeStaticAsset()` (`static.ts:88-105`)
- **Description:** `static.ts` explicitly mapped `.map` to `application/json; charset=utf-8` and only blocked `index.html` and `.vite/*`. If a project configured `build.sourcemap: 'hidden'` or `true`, `.map` files in `dist/client/assets/` were served over HTTP.
- **Expected Behavior:** Hidden/internal `.map` files should not be publicly served by default in production static serving.
- **Actual Behavior:** Fixed in `static.ts`: `tryServeStaticAsset()` now returns `404 Not Found` (with `X-Content-Type-Options: nosniff`) for `*.map` requests by default.
- **User / Developer Impact:** Source maps—including `'hidden'` maps—are downloadable by any HTTP client.
- **Security Implications:** Compounds `FK-005` and exposes client/route source code when `sourcemap: 'hidden'` is used.
- **Proposed Remediation Direction:** Block `*.map` requests in `tryServeStaticAsset()` by default (returning 404).
- **Required Regression Tests:** `packages/frankenkit-node/src/index.test.ts` verifying `.map` files in `dist/client/assets/` return 404 by default.
- **Dependencies / Related:** Paired with `FK-005`.
- **Release Gate:** `REQUIRED`

#### FK-007 — `process['env']` and `globalThis.process.env` bypass client `process.env` boundary check

- **Category:** Source maps and client/server boundaries
- **Initial Priority:** P1
- **Verification Status:** `RESOLVED (M9.2)`
- **Affected Package & Files:** `@frankenkit/vite` — [`packages/frankenkit-vite/src/boundary.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/boundary.ts)
- **Relevant Symbols & Line References:** `isProcessObject()`, `isProcessEnvMember()`, `isAllowedNodeEnvAccess()`, `assertNoClientProcessEnv()` (`boundary.ts`)
- **Description:** `isProcessEnvMember` previously returned `false` whenever `node.computed === true`, and only checked `obj.name === 'process'` + `prop.name === 'env'`. Computed access (`process['env']`), `globalThis.process.env` (and `window`/`self`), or destructuring (`const { env } = process`) bypassed the static boundary check.
- **Expected Behavior:** Client modules should consistently reject `process['env']`, `globalThis.process.env`, and `env`/`process` destructuring (outside `process.env.NODE_ENV`).
- **Actual Behavior:** Fixed in `boundary.ts` with AST checks for computed `'env'` string/template literals, `globalThis`/`window`/`self` `.process` member chains, and destructuring of `env` from `process` or `process` from globals, while preserving `NODE_ENV` reads.
- **User / Developer Impact:** Inconsistent build-time enforcement of server-only environment variable rules.
- **Security Implications:** Low–Medium (static bypass; requires bundler `define`/polyfill to leak values into bundle).
- **Proposed Remediation Direction:** Support computed `'env'` literals in `isProcessEnvMember` and detect `globalThis.process` and destructuring reads outside `NODE_ENV`.
- **Required Regression Tests:** `ssr-build.test.ts` verifying `process['env'].SECRET`, `globalThis.process.env.SECRET`, and `const { env } = process` fail client builds with `FRANKENKIT_BOUNDARY_VIOLATION` while `NODE_ENV` reads succeed.
- **Dependencies / Related:** None.
- **Release Gate:** `RECOMMENDED`

#### FK-008 — Destructured `csrf` export and `export *` bypass static API route `csrf` validation

- **Category:** Source maps and client/server boundaries
- **Initial Priority:** P1
- **Verification Status:** `RESOLVED (M9.2)`
- **Affected Package & Files:** `@frankenkit/vite` — [`packages/frankenkit-vite/src/boundary.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/boundary.ts), [`packages/frankenkit-vite/src/build.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/build.ts)
- **Relevant Symbols & Line References:** `validateApiRouteCsrfExport()` (`boundary.ts`), `rethrowBuildError()` (`build.ts`)
- **Description:** `validateApiRouteCsrfExport` previously only inspected `ExportNamedDeclaration` with `varId.type === 'Identifier' && varId.name === 'csrf'` or named `ExportSpecifier`s. Destructured exports (`export const { csrf } = { csrf: false }`) and `export * from './other'` bypassed the build-time check.
- **Expected Behavior:** Malformed or re-exported `csrf` configuration in `route.ts` should be caught at build time consistently.
- **Actual Behavior:** Fixed in `boundary.ts` and `build.ts`: `validateApiRouteCsrfExport()` now recursively inspects destructuring patterns on `VariableDeclarator.id` for `csrf` and rejects `ExportAllDeclaration` (`export *`) in API `route.ts` modules with `FRANKENKIT_INVALID_ROUTE_CONFIG`.
- **User / Developer Impact:** Delayed error discovery (runtime instead of build time) for invalid API route `csrf` exports.
- **Security Implications:** Low (runtime check in `handler.ts` remains fail-closed).
- **Proposed Remediation Direction:** Recursively inspect destructuring patterns on `VariableDeclarator.id` and reject `ExportAllDeclaration` in API `route.ts` modules.
- **Required Regression Tests:** `ssr-build.test.ts` build-time tests for `export const { csrf } = ...` and `export * from ...` in `route.ts`, plus `export *` re-export chains of `*.server.ts` into client modules.
- **Dependencies / Related:** None.
- **Release Gate:** `RECOMMENDED`

---

### 4. Development SSR and Streaming

#### FK-009 — `dev-ssr.ts` overwrites multi-value `Set-Cookie` headers

- **Category:** Development SSR and streaming
- **Initial Priority:** P1
- **Verification Status:** `RESOLVED (M9.3)`
- **Affected Package & Files:** `@frankenkit/vite` — [`packages/frankenkit-vite/src/dev-ssr.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/dev-ssr.ts)
- **Relevant Symbols & Line References:** `createDevSsrMiddleware()` (`dev-ssr.ts`)
- **Description:** `response.headers.forEach((value, key) => res.setHeader(key, value))` overwrote previous `Set-Cookie` headers on Node's `ServerResponse` when an API route, action, or middleware set multiple cookies.
- **Expected Behavior:** All `Set-Cookie` headers from Web Fetch `Response` objects should be preserved in dev SSR, matching `@frankenkit/node` production behavior.
- **Actual Behavior:** Fixed in `dev-ssr.ts`: forwards `response.headers.getSetCookie()` as an array and skips `set-cookie`/`transfer-encoding` in `forEach`, matching `packages/frankenkit-node/src/response.ts`.
- **User / Developer Impact:** Setting multiple cookies in dev SSR drops all but the last cookie, causing dev vs prod divergence.
- **Security Implications:** Auth/session cookie loss in development.
- **Proposed Remediation Direction:** Skip `set-cookie` in `forEach` and forward `response.headers.getSetCookie()` as an array, matching `packages/frankenkit-node/src/response.ts`.
- **Required Regression Tests:** `dev-ssr.test.ts` test returning multiple `Set-Cookie` headers and asserting all cookies arrive on the HTTP response.
- **Dependencies / Related:** Related to `FK-013`.
- **Release Gate:** `REQUIRED`

#### FK-010 — `dev-ssr.ts` lacks stream backpressure (`drain`) and abort reader cancellation

- **Category:** Development SSR and streaming
- **Initial Priority:** P1
- **Verification Status:** `RESOLVED (M9.3)`
- **Affected Package & Files:** `@frankenkit/vite` — [`packages/frankenkit-vite/src/dev-ssr.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/dev-ssr.ts)
- **Relevant Symbols & Line References:** `createDevSsrMiddleware()` (`dev-ssr.ts`)
- **Description:** `res.write(value)` ignored its boolean return value (never awaiting `'drain'`), and `while (!controller.signal.aborted)` exited on abort without calling `await reader.cancel()`. Also, mid-stream read errors after `res.headersSent` fell through to `next(error)`.
- **Expected Behavior:** Dev SSR streaming should respect Node `ServerResponse` backpressure, cancel the upstream `ReadableStream` on abort, and not call `next(error)` after headers are sent.
- **Actual Behavior:** Fixed in `dev-ssr.ts`: uses `Readable.fromWeb` + `stream.pipeline` with `res.once('close', ...)` cancellation and `res.headersSent` error handling, matching `packages/frankenkit-node/src/response.ts`.
- **User / Developer Impact:** Unbounded buffering on slow clients, leaked upstream stream work on disconnect, and Express/Connect warnings on mid-stream errors.
- **Security Implications:** Minor DoS/memory amplification in dev on slow/aborted large streams.
- **Proposed Remediation Direction:** Use `Readable.fromWeb` + `stream.pipeline`, matching `packages/frankenkit-node/src/response.ts`.
- **Required Regression Tests:** `dev-ssr.test.ts` tests for mid-stream client abort cancellation and post-headers stream error handling.
- **Dependencies / Related:** Related to `FK-011`.
- **Release Gate:** `RECOMMENDED`

#### FK-011 — `dev-ssr.ts` `</head>` Vite client injection fails if split across chunks or multi-byte UTF-8

- **Category:** Development SSR and streaming
- **Initial Priority:** P1
- **Verification Status:** `RESOLVED (M9.3)`
- **Affected Package & Files:** `@frankenkit/vite` — [`packages/frankenkit-vite/src/dev-ssr.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/dev-ssr.ts)
- **Relevant Symbols & Line References:** `createHeadInjectionTransform()` (`dev-ssr.ts`)
- **Description:** `text.includes('</head>')` checked individual `ReadableStream` chunks, skipping Vite's `<head>` injection if `</head>` spanned chunks and risking multi-byte UTF-8 corruption/duplication across chunks.
- **Expected Behavior:** `</head>` injection should work reliably across arbitrary chunk boundaries without corrupting UTF-8.
- **Actual Behavior:** Fixed in `dev-ssr.ts` via `createHeadInjectionTransform()`, which decodes chunks with a streaming `TextDecoder`, holds a 6-character rolling tail until `</head>` is matched, and re-encodes cleanly.
- **User / Developer Impact:** Intermittent missing Vite HMR/Fast Refresh client script in dev SSR.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Decode consistently with `TextDecoder` and buffer a rolling tail until `</head>` is matched.
- **Required Regression Tests:** `dev-ssr.test.ts` test streaming `</head>` split across two chunks plus a 3-byte UTF-8 character (`€`) split across chunk boundaries.
- **Dependencies / Related:** Related to `FK-010`.
- **Release Gate:** `RECOMMENDED`

---

### 5. Loaders, Actions, and Middleware

#### FK-012 — Loaders returning 2xx `Response.json(..., { headers })` discard headers and `Set-Cookie`

- **Category:** Loaders, actions, and middleware
- **Initial Priority:** P1
- **Verification Status:** `RESOLVED (M9.4)`
- **Affected Package & Files:** `@frankenkit/server` — [`packages/frankenkit-server/src/handler.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-server/src/handler.ts)
- **Relevant Symbols & Line References:** `executeLoadersForMatch()`, `withForwardedHeaders()` (`handler.ts`)
- **Description:** When a loader returned a 2xx JSON `Response`, `executeLoadersForMatch` parsed its JSON body and discarded `value.headers`.
- **Expected Behavior:** 2xx `Response` objects returned by loaders should forward `Set-Cookie` and safe custom headers consistently with actions.
- **Actual Behavior:** Fixed in `handler.ts`: `executeLoadersForMatch` collects `Set-Cookie` (including multi-value) and safe custom headers via `copyForwardedHeaders()` and forwards them onto both SSR and `/__frankenkit/data` responses.
- **User / Developer Impact:** Developers returning `Response.json(data, { headers: { 'set-cookie': ... } })` from a loader silently lost cookies and headers.
- **Security Implications:** Auth/session cookies set in loaders are now preserved.
- **Proposed Remediation Direction:** Collect and forward `Set-Cookie` and safe custom headers from 2xx loader `Response`s onto SSR and `/__frankenkit/data` responses.
- **Required Regression Tests:** `loader.test.ts` verifying single and multi-value `Set-Cookie` and custom headers from loader `Response.json(...)` on both SSR and `/__frankenkit/data`.
- **Dependencies / Related:** Related to `FK-009`, `FK-013`.
- **Release Gate:** `RECOMMENDED`

#### FK-013 — Middleware returning a `Response` _after_ `await next()` breaks `/__frankenkit/data`

- **Category:** Loaders, actions, and middleware
- **Initial Priority:** P1
- **Verification Status:** `RESOLVED (M9.4)`
- **Affected Package & Files:** `@frankenkit/server`, `@frankenkit/router` — [`packages/frankenkit-server/src/handler.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-server/src/handler.ts)
- **Relevant Symbols & Line References:** `handleDataEndpointRequest()` (`handler.ts`)
- **Description:** `handleDataEndpointRequest` previously only wrapped `resultRes` into `toDataEndpointResponseResult()` when `!terminalCompleted`. If middleware called `await next()` (`terminalCompleted = true`) and then returned a redirect, 404, or error `Response`, the raw `Response` was returned directly to `defaultFetchData`.
- **Expected Behavior:** Any redirect/error/not-found `Response` returned by middleware on `/__frankenkit/data` should be normalized into the JSON descriptor contract (`__frankenkitRedirect`, `__frankenkitNotFound`, `__frankenkitError`).
- **Actual Behavior:** Fixed in `handler.ts`: `handleDataEndpointRequest` tracks terminal data envelopes (including middleware-cloned wrappers via a stripped internal envelope marker) and normalizes any other `Response` returned by middleware—before or after `await next()`—through `toDataEndpointResponseResult()`.
- **User / Developer Impact:** Client-side navigation fails with a parse error when middleware overrides a downstream response after `await next()`.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Normalize non-data-envelope `Response`s returned from the middleware chain on `/__frankenkit/data` regardless of `terminalCompleted`.
- **Required Regression Tests:** `api-middleware.test.ts` test where middleware calls `await next()` and returns `redirect('/app/login')`, `401`, `404`, or a wrapped 200 JSON response during a `/__frankenkit/data` request.
- **Dependencies / Related:** Related to `FK-012`.
- **Release Gate:** `RECOMMENDED`

#### FK-014 — `assertJsonSerializable` enforced on `/__frankenkit/data` but not on initial SSR render

- **Category:** Loaders, actions, and middleware
- **Initial Priority:** P1
- **Verification Status:** `RESOLVED (M9.4)`
- **Affected Package & Files:** `@frankenkit/server` — [`packages/frankenkit-server/src/handler.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-server/src/handler.ts)
- **Relevant Symbols & Line References:** `assertSerializableRouteData()`, `handleDataEndpointRequest()`, SSR render path (`handler.ts`)
- **Description:** `assertJsonSerializable()` was called on `loaderData`/`actionData` for `/__frankenkit/data` requests, but not before passing `loaderData`/`actionData` into `render()` on initial SSR.
- **Expected Behavior:** Initial SSR and `/__frankenkit/data` should enforce the exact same JSON serializability contract.
- **Actual Behavior:** Fixed in `handler.ts`: extracted `assertSerializableRouteData()` and invoked it on both `/__frankenkit/data` and initial SSR render paths (normal and not-found).
- **User / Developer Impact:** Bugs in loader/action return types pass SSR testing and fail unexpectedly during client-side navigation.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Run `assertJsonSerializable()` on SSR `loaderData` and `actionData` before invoking `build.render(...)`.
- **Required Regression Tests:** `loader.test.ts` verifying non-serializable `loaderData` fails consistently with 500 on both SSR and `/__frankenkit/data`.
- **Dependencies / Related:** None.
- **Release Gate:** `RECOMMENDED`

#### FK-015 — Unmatched 404 routes skip root `_middleware.ts` & raw `request` passed to loaders

- **Category:** Loaders, actions, and middleware
- **Initial Priority:** P2
- **Verification Status:** `RESOLVED (M9.4)`
- **Affected Package & Files:** `@frankenkit/server` — [`packages/frankenkit-server/src/handler.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-server/src/handler.ts)
- **Relevant Symbols & Line References:** `resolveMiddlewareIdsForMatch()`, `handleDataEndpointRequest()`, SSR handler (`handler.ts`)
- **Description:** Unmatched 404 routes previously skipped root/ancestor `_middleware.ts` because `match.route?.middlewareIds` was `undefined`, and SSR `executeLoadersForMatch` / `renderNotFoundFromLoader` received raw `request` instead of `effectiveRequest`.
- **Expected Behavior:** Root/applicable non-group `_middleware.ts` runs on 404s (matching layout/error 404 scoping), and `effectiveRequest` is passed consistently to loaders and `build.render`.
- **Actual Behavior:** Fixed in `handler.ts`: `resolveMiddlewareIdsForMatch()` resolves non-group prefix middlewares on unmatched 404 routes, and `effectiveRequest` is passed consistently to `executeLoadersForMatch` and `renderNotFoundFromLoader`.
- **User / Developer Impact:** Missing `locals` / logging / security headers from root `_middleware.ts` on 404 responses.
- **Security Implications:** Low (depends on whether security headers are attached in `_middleware.ts`).
- **Proposed Remediation Direction:** Attach applicable non-group `_middleware.ts` on unmatched 404s and pass `effectiveRequest` consistently.
- **Required Regression Tests:** `api-middleware.test.ts` covering root `_middleware.ts` on 404 routes.
- **Dependencies / Related:** None.
- **Release Gate:** `OPTIONAL`

---

### 6. Router and Navigation

#### FK-016 — `prependBase` / `buildHref` breaks hash-only (`#section`) and query-only targets

- **Category:** Router and navigation
- **Initial Priority:** P1
- **Verification Status:** `CONFIRMED`
- **Affected Package & Files:** `@frankenkit/router` — [`packages/frankenkit-router/src/href.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-router/src/href.ts)
- **Relevant Symbols & Line References:** `prependBase()` (`href.ts:163-181`)
- **Description:** When `target` is `'#section'` (empty `pathname`), `prependBase` normalizes `pathname` to `'/'` and returns `'/#section'` (or `'/app/#section'` when `base: '/app'`), navigating to the root path instead of the current route's hash.
- **Expected Behavior:** Hash-only (`#...`) and query-only (`?...`) targets should resolve against the current route rather than forcing `/`.
- **Actual Behavior:** Confirmed in `href.ts:171-179`.
- **User / Developer Impact:** In-page anchor links (`#heading`) on nested pages jump back to `/`.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Preserve `target` unchanged (or resolve against current pathname) when `target.startsWith('#')` or `target.startsWith('?')`.
- **Required Regression Tests:** `base.test.tsx` / `router.test.tsx` verifying `<Link to="#section">` on `/docs/ssr` with `base: '/app/'` stays on `/app/docs/ssr#section`.
- **Dependencies / Related:** Related to `FK-017`.
- **Release Gate:** `RECOMMENDED`

#### FK-017 — Trailing-slash and hash-only navigations trigger redundant `/__frankenkit/data` fetches

- **Category:** Router and navigation
- **Initial Priority:** P2
- **Verification Status:** `UNVERIFIED`
- **Affected Package & Files:** `@frankenkit/router` — [`packages/frankenkit-router/src/router.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-router/src/router.ts)
- **Relevant Symbols & Line References:** `parseLocationString()` (`router.ts:25-38`), `syncToLocation()` (`router.ts:644-685`)
- **Description:** Reportedly, `matcher.ts` strips trailing slashes while `parseLocationString` preserves them, and hash-only changes trigger `syncToLocation`, causing redundant history pushes and `/__frankenkit/data` fetches.
- **Expected Behavior:** Hash-only changes on the same route + search should not re-fetch `/__frankenkit/data`.
- **Actual Behavior:** Needs independent reproduction in `router.test.tsx`.
- **User / Developer Impact:** Extra network requests and loader re-execution when jumping to `#anchors`.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Short-circuit data fetching in `syncToLocation` when only `hash` changed.
- **Required Regression Tests:** `router.test.tsx` verifying hash-only navigation updates `location.hash` with zero `fetchData` calls.
- **Dependencies / Related:** Related to `FK-016`.
- **Release Gate:** `OPTIONAL`

#### FK-018 — `FrankenKitRouter` leaks internally created `Router` on unmount & `NotFoundComponent` inherits parent `RouteIdContext`

- **Category:** Router and navigation
- **Initial Priority:** P2
- **Verification Status:** `UNVERIFIED`
- **Affected Package & Files:** `@frankenkit/router` — [`packages/frankenkit-router/src/components.tsx`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-router/src/components.tsx), [`packages/frankenkit-router/src/router.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-router/src/router.ts)
- **Relevant Symbols & Line References:** `FrankenKitRouter()` (`components.tsx:333-344`), `NotFoundComponent` (`components.tsx:259-266`)
- **Description:** Reportedly: (1) `FrankenKitRouter` creates a router inside `useMemo` without a `useEffect` cleanup calling `router.dispose()`, and `createRouter()` triggers async `syncToLocation` during render when initial modules are lazy; (2) `NotFoundComponent` renders without `<RouteIdContext.Provider value={undefined}>`, so `useLoaderData()` inside `_not-found.tsx` reads the parent layout's loader data; (3) in `dataLoading: false` SPA mode, `validateSearch` is not invoked client-side.
- **Expected Behavior:** Unmounting `FrankenKitRouter` disposes its owned router; `_not-found.tsx` has isolated `RouteIdContext`; `validateSearch` runs consistently.
- **Actual Behavior:** Needs independent reproduction.
- **User / Developer Impact:** Listener leaks when dynamically mounting/unmounting `<FrankenKitRouter>`, and unexpected `useLoaderData()` behavior in `_not-found.tsx`.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Add `useEffect(() => () => ownedRouter?.dispose(), [ownedRouter])`, wrap `NotFoundComponent` with `RouteIdContext.Provider value={undefined}`, and run `validateSearch` in `dataLoading: false`.
- **Required Regression Tests:** `router.test.tsx` tests for unmount cleanup, `_not-found.tsx` `useLoaderData()`, and `dataLoading: false` `validateSearch`.
- **Dependencies / Related:** Related to `FK-003`.
- **Release Gate:** `OPTIONAL`

---

### 7. Node Production Server and Static Assets

#### FK-019 — Missing default `X-Content-Type-Options: nosniff` on static/server responses

- **Category:** Node production server and static assets
- **Initial Priority:** P1
- **Verification Status:** `RESOLVED (M9.2)`
- **Affected Package & Files:** `@frankenkit/node` — [`packages/frankenkit-node/src/static.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-node/src/static.ts), [`packages/frankenkit-node/src/server.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-node/src/server.ts)
- **Relevant Symbols & Line References:** `tryServeStaticAsset()` (`static.ts:100-145`), `MIME_TYPES['.svg']` (`static.ts:16`)
- **Description:** Static asset and server responses did not set `X-Content-Type-Options: nosniff` by default.
- **Expected Behavior:** Production static responses should include `X-Content-Type-Options: nosniff` by default.
- **Actual Behavior:** Fixed in `static.ts`: `tryServeStaticAsset()` now sets `X-Content-Type-Options: nosniff` on served static assets and `.map` 404 responses.
- **User / Developer Impact:** Browsers may MIME-sniff static files; untrusted `.svg` assets can execute inline scripts on the app origin.
- **Security Implications:** Medium defense-in-depth hardening gap.
- **Proposed Remediation Direction:** Set `X-Content-Type-Options: nosniff` on static responses in `static.ts`.
- **Required Regression Tests:** `packages/frankenkit-node/src/index.test.ts` asserting `x-content-type-options: nosniff` on served static assets.
- **Dependencies / Related:** None.
- **Release Gate:** `RECOMMENDED`

#### FK-020 — Missing `ETag`/`304`, `Range` (`206`), compression, and proxy keep-alive timeout configuration

- **Category:** Node production server and static assets
- **Initial Priority:** P3
- **Verification Status:** `PARTIALLY CONFIRMED`
- **Affected Package & Files:** `@frankenkit/node` — [`packages/frankenkit-node/src/static.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-node/src/static.ts), [`packages/frankenkit-node/src/server.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-node/src/server.ts)
- **Relevant Symbols & Line References:** `tryServeStaticAsset()` (`static.ts:125-145`), `startNodeServer()` (`server.ts:205`)
- **Description:** `tryServeStaticAsset` streams `200 OK` with `content-type`, `content-length`, and `cache-control`, without `ETag`/`Last-Modified` (`304`), `Range` (`206`), or `gzip`/`br` compression. `http.createServer` uses Node default `keepAliveTimeout` (5s), which can cause 502s behind reverse proxies with longer idle timeouts.
- **Expected Behavior:** Optional HTTP caching/compression and configurable `keepAliveTimeout` for reverse-proxy deployments.
- **Actual Behavior:** Confirmed missing in `static.ts` / `server.ts`. Not a release blocker (usually handled by CDN/reverse proxy, though helpful for standalone Node).
- **User / Developer Impact:** Larger asset transfers and potential proxy 502s under default 5s Node keep-alive.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Add `ETag` + `304` handling and optional `keepAliveTimeoutMs` on `StartNodeServerOptions`.
- **Required Regression Tests:** Static `If-None-Match` -> `304` test in `packages/frankenkit-node/src/index.test.ts`.
- **Dependencies / Related:** None.
- **Release Gate:** `OPTIONAL`

#### FK-021 — `Host` comma handling asymmetry & prototype-key lookup on raw query/param bags

- **Category:** Node production server and static assets
- **Initial Priority:** P2
- **Verification Status:** `UNVERIFIED`
- **Affected Package & Files:** `@frankenkit/core`, `@frankenkit/server`, `@frankenkit/react` — [`packages/frankenkit-core/src/index.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-core/src/index.ts), [`packages/frankenkit-server/src/handler.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-server/src/handler.ts), [`packages/frankenkit-react/src/shared/hydration-data.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-react/src/shared/hydration-data.ts)
- **Relevant Symbols & Line References:** `resolveRequestOrigin()` (`core/src/index.ts:644-652`), `parseRawSearchParams()` (`handler.ts:224-230`), `validateHydrationData()` (`hydration-data.ts:94-106`)
- **Description:** Reportedly: (1) string `Host` headers skip `extractHeaderValues` comma-conflict checking while array `Host` headers run it; (2) `raw` and `cleanParams` use `{}` instead of `Object.create(null)`, causing `'__proto__'` keys to be dropped and `'constructor'` to shadow `Object.prototype.constructor`.
- **Expected Behavior:** Uniform `Host` validation and null-prototype parameter maps.
- **Actual Behavior:** Needs independent verification.
- **User / Developer Impact:** Edge-case inconsistency on malformed headers or `__proto__` query keys.
- **Security Implications:** Low (string/string[] assignments cannot pollute `Object.prototype`, though `Object.create(null)` is cleaner defense-in-depth).
- **Proposed Remediation Direction:** Normalize `Host` through `extractHeaderValues` and initialize parameter maps with `Object.create(null)`.
- **Required Regression Tests:** Unit tests in `frankenkit-core` and `frankenkit-server` for comma-separated `Host` strings and `__proto__` query parameters.
- **Dependencies / Related:** None.
- **Release Gate:** `OPTIONAL`

---

### 8. Vite Integration and Configuration

#### FK-022 — Custom `vite.config.*` calling `frankenkit()` without options silently ignores `frankenkit.config.ts`

- **Category:** Vite integration and configuration
- **Initial Priority:** P2
- **Verification Status:** `RESOLVED (M9.3)`
- **Affected Package & Files:** `@frankenkit/vite` — [`packages/frankenkit-vite/src/plugin.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/plugin.ts)
- **Relevant Symbols & Line References:** `frankenkit()`, `foundationPlugin.config()`, `routesPlugin.configureServer()` (`plugin.ts`)
- **Description:** When `vite.config.*` called `frankenkit()` without `{ config }`, `frankenkit.config.ts` was ignored and `configureServer` checked `resolved.ssr` instead of `activeSsr`.
- **Expected Behavior:** Auto-load `frankenkit.config.*` when `options?.config` is omitted while preserving `buildProject({ ssr })` override precedence.
- **Actual Behavior:** Fixed in `plugin.ts`: `foundationPlugin.config()` now calls `loadFrankenKitConfig()` when `options?.config === undefined`, and `configureServer` checks `activeSsr`.
- **User / Developer Impact:** Confusing silent fallback to defaults when customizing `vite.config.ts`.
- **Security Implications:** None (could silently disable `security` settings in `frankenkit.config.ts` if a user omits `{ config }` in `vite.config.ts`).
- **Proposed Remediation Direction:** Auto-resolve `frankenkit.config.*` in `foundationPlugin.config()` when `options?.config` is `undefined`, and check `activeSsr` in `configureServer`.
- **Required Regression Tests:** `packages/frankenkit-vite/src/index.test.ts` with `vite.config.ts` calling `frankenkit()` alongside `frankenkit.config.ts` and testing `buildProject({ ssr: false })` override precedence.
- **Dependencies / Related:** None.
- **Release Gate:** `RECOMMENDED`

#### FK-023 — `routeStripPlugin` (`enforce: 'post'`) runs after `@vitejs/plugin-react`, affecting Fast Refresh & `validateSearch`

- **Category:** Vite integration and configuration
- **Initial Priority:** P2
- **Verification Status:** `PARTIALLY CONFIRMED`
- **Affected Package & Files:** `@frankenkit/vite` — [`packages/frankenkit-vite/src/plugin.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/plugin.ts), [`packages/frankenkit-vite/src/dev-ssr.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-vite/src/dev-ssr.ts)
- **Relevant Symbols & Line References:** `createDevSsrMiddleware()` (`dev-ssr.ts`), `routeStripPlugin` (`plugin.ts`)
- **Description:** Reportedly, because `routeStripPlugin` has `enforce: 'post'` (to parse compiled JS after TS/JSX), `@vitejs/plugin-react` inspects route modules _before_ `loader`/`action` are stripped, causing Fast Refresh to detect non-component exports and fall back to full-page reloads. `validateSearch` is also not stripped or handled for Fast Refresh. Also `dev-ssr.ts` hit cold-start `entryStyles: []` before `/src/main.tsx` was requested.
- **Expected Behavior:** Cold SSR requests should include entry CSS (`entryStyles`), and route stripping must preserve TS/JSX compilation order.
- **Actual Behavior:** Cold-start `entryStyles: []` fixed in `dev-ssr.ts` (pre-warms `clientEnv.transformRequest(clientEntry.src)` when `entryStyles` is empty). `routeStripPlugin` intentionally remains `enforce: 'post'` so `this.parse()` runs on compiled JS rather than TSX; Fast Refresh invalidation on routes exporting `loader`/`action`/`validateSearch` remains a known Vite/React Refresh trade-off.
- **User / Developer Impact:** Cold-start entry CSS FOUC is resolved; editing routes with `loader`/`action`/`validateSearch` still triggers full reload in dev.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Cold-start entry CSS warm-up completed in M9.3; Fast Refresh plugin ordering remains optional future work.
- **Required Regression Tests:** `packages/frankenkit-vite/src/dev-ssr.test.ts` test verifying cold-start entry CSS on first SSR request.
- **Dependencies / Related:** None.
- **Release Gate:** `OPTIONAL`

---

### 9. CLI and Scaffolding

#### FK-024 — CLI unknown top-level flags exit `0`, fragile `argv.indexOf()` slicing, and `PORT` error wording

- **Category:** CLI and scaffolding
- **Initial Priority:** P2
- **Verification Status:** `UNVERIFIED`
- **Affected Package & Files:** `@frankenkit/cli`, `create-frankenkit` — [`packages/frankenkit-cli/src/index.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-cli/src/index.ts), [`packages/create-frankenkit/src/bin.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/create-frankenkit/src/bin.ts), [`packages/create-frankenkit/src/index.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/create-frankenkit/src/index.ts)
- **Relevant Symbols & Line References:** `runCli()` (`frankenkit-cli/src/index.ts:377-457`), `handleStart()` (`343-347`), `ensureTargetDirectory()` (`create-frankenkit/src/index.ts:36-50`)
- **Description:** Reportedly: (1) `frankenkit --unknown-flag` prints `HELP_TEXT` and exits `0` because `parseArgs({ strict: false })` is used at top level; (2) subcommand args are sliced via `argv.slice(argv.indexOf('<cmd>') + 1)`, which breaks if a flag value matches the command name; (3) invalid `process.env.PORT` reports `"Invalid --port value"`; (4) both CLIs hardcode `pnpm install` / `pnpm dev` in `Next steps:` regardless of `npm_config_user_agent`; (5) `ensureTargetDirectory` throws raw `ENOTDIR` if `targetDir` is an existing regular file, and `toValidPackageName` only strips a single leading `.` or `_`; (6) SPA template omits `_not-found.tsx` while SSR includes it.
- **Expected Behavior:** Unknown flags should exit non-zero with a clear error; subcommand slicing should use the first positional token index; `PORT` env errors should name `PORT`; package manager next-steps should respect `npm_config_user_agent` when available.
- **Actual Behavior:** Needs independent reproduction in `packages/frankenkit-cli/src/index.test.ts` and `packages/create-frankenkit/src/index.test.ts`.
- **User / Developer Impact:** Confusing CLI error messages and inaccurate next-steps output for `npm create frankenkit@latest` users.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Fix `runCli` token slicing and unknown-flag rejection, separate `PORT` env validation message, detect `npm_config_user_agent` in `Next steps:`, and add `ENOTDIR` handling in `ensureTargetDirectory`.
- **Required Regression Tests:** CLI unit tests for `frankenkit --unknown`, `frankenkit --root dev dev`, invalid `PORT`, and `create-frankenkit` `ENOTDIR`.
- **Dependencies / Related:** None.
- **Release Gate:** `OPTIONAL`

---

### 10. TypeScript and Developer Experience

#### FK-025 — Extensionless generated imports in `typegen.ts` break `moduleResolution: "NodeNext"`

- **Category:** TypeScript and developer experience
- **Initial Priority:** P2
- **Verification Status:** `CONFIRMED`
- **Affected Package & Files:** `@frankenkit/router` — [`packages/frankenkit-router/src/typegen.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-router/src/typegen.ts)
- **Relevant Symbols & Line References:** `renderRegistryFile()` (`typegen.ts:68-86`), `renderRouteTypesFile()` (`typegen.ts:107-120`)
- **Description:** `typegen.ts` emits extensionless relative module specifiers (`./app/routes/index` and `../index`) in `.frankenkit/types/`. While this works under `moduleResolution: "bundler"` (the `create-frankenkit` default), any consumer project configured with `moduleResolution: "NodeNext"` or `"Node16"` fails with `TS2835`. Also, `typegen.ts` generates `+types/` for `manifest.routes` and `manifest.apiRoutes`, but not for `_layout.tsx`, `_error.tsx`, or `_not-found.tsx`.
- **Expected Behavior:** Generated declarations should work cleanly under both `bundler` and `NodeNext` (or explicitly document `bundler` requirement), and layouts/boundaries should have `+types/` support.
- **Actual Behavior:** Confirmed in `typegen.ts:68-120`.
- **User / Developer Impact:** TypeScript errors in `NodeNext` consumer projects and missing `Route.*` types in `_layout.tsx`.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Detect or support `.js` extension emission for `NodeNext` (or use `allowImportingTsExtensions`/`.js` mapping) and emit `+types/` for `_layout`, `_error`, and `_not-found`.
- **Required Regression Tests:** `typegen.test.ts` running `tsc --noEmit` on a `NodeNext` fixture and a `_layout.tsx` using `./+types/_layout`.
- **Dependencies / Related:** None.
- **Release Gate:** `OPTIONAL`

#### FK-026 — `useLoaderData<typeof loader>()` / `useActionData<typeof action>()` inference & `useRouteLoaderData` string typing

- **Category:** TypeScript and developer experience
- **Initial Priority:** P2
- **Verification Status:** `UNVERIFIED`
- **Affected Package & Files:** `@frankenkit/router` — [`packages/frankenkit-router/src/components.tsx`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-router/src/components.tsx), [`packages/frankenkit-router/src/href.ts`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-router/src/href.ts)
- **Relevant Symbols & Line References:** `useLoaderData()` (`components.tsx:81`), `useRouteLoaderData()` (`94`), `useSearch()` (`103`), `useActionData()` (`112`), `href()` (`href.ts:188-196`)
- **Description:** Reportedly: `useLoaderData<T = unknown>()` does not unwrap `typeof loader` via `InferLoaderData<T>` (passing `typeof loader` returns the function type instead of its return type); `useRouteLoaderData` takes `string` instead of `RegisteredRouteId`; `href()` does not accept a `search` parameter; and `Link` with a union of static + dynamic routes can compute `params?: never`.
- **Expected Behavior:** Either support `InferLoaderData<T>` / `InferActionData<T>` when a function type is passed (matching the intuition shown in docs) or keep `Route.LoaderData` as the sole pattern and update docs accordingly.
- **Actual Behavior:** Needs independent TypeScript verification in `typegen.test.ts`.
- **User / Developer Impact:** Subtle DX friction and confusion (already caused broken doc examples in `FK-027`).
- **Security Implications:** None.
- **Proposed Remediation Direction:** Make `useLoaderData<T>` / `useActionData<T>` infer `T extends (...args: never[]) => unknown ? InferLoaderData<T> : T` (or document `Route.LoaderData` strictly), and accept `RegisteredRouteId | (string & {})` in `useRouteLoaderData`.
- **Required Regression Tests:** `typegen.test.ts` type-level assertions for both `useLoaderData<Route.LoaderData>()` and `useLoaderData<typeof loader>()`.
- **Dependencies / Related:** Directly related to `FK-027`.
- **Release Gate:** `RECOMMENDED`

---

### 11. Documentation and Project Status

#### FK-027 — Four invalid or non-existent API code examples in `apps/website/src/data/docs.ts`

- **Category:** Documentation and project status
- **Initial Priority:** P0
- **Verification Status:** `CONFIRMED`
- **Affected Package & Files:** `apps/website` — [`apps/website/src/data/docs.ts`](file:///Users/azmilmohammed/Desktop/cairn/apps/website/src/data/docs.ts)
- **Relevant Symbols & Line References:** `DOC_PAGES` (`docs.ts:127, 160, 179, 466`)
- **Description:** Four examples in the website documentation do not compile or reference non-existent APIs:
  1. `docs.ts:127`: `<Link to={href('/users/[id]', { id: '42' })}>` fails typechecking once `FrankenKitRouteRegistry` is augmented (`ResolvedHref` is not assignable to `LinkProps['to']`; must be `<Link to="/users/[id]" params={{ id: '42' }}>`).
  2. `docs.ts:160`: `useLoaderData<typeof loader>()` returns the loader function type rather than `Route.LoaderData`.
  3. `docs.ts:179`: `useActionData<typeof action>()` returns the action function type rather than `Route.ActionData`.
  4. `docs.ts:466`: Lists `<Document>` under `@frankenkit/react`, which does not exist (`packages/frankenkit-react/src/server/index.ts` exports `FrankenKitDocumentProvider`, `Html`, `Head`, `Meta`, `Links`, `Scripts`).
- **Expected Behavior:** Every code example in `apps/website/src/data/docs.ts` must reflect actual exported APIs and compile cleanly in a typechecked FrankenKit project.
- **Actual Behavior:** Confirmed by inspecting `docs.ts:127,160,179` and `apps/website` build errors earlier when `href()` was passed to `<Link to>`.
- **User / Developer Impact:** Developers copying official documentation examples immediately hit TypeScript errors.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Update the four snippets in `apps/website/src/data/docs.ts` (and align with `FK-026` if `typeof loader` inference is added).
- **Required Regression Tests:** Typecheck extracted website documentation snippets against workspace packages (or add a docs-snippet check).
- **Dependencies / Related:** Related to `FK-026`.
- **Release Gate:** `REQUIRED`

#### FK-028 — Stale pre-M8 statements in `docs/project-status.md` and `docs/roadmap.md`

- **Category:** Documentation and project status
- **Initial Priority:** P1
- **Verification Status:** `UNVERIFIED`
- **Affected Package & Files:** Root docs — [`docs/project-status.md`](file:///Users/azmilmohammed/Desktop/cairn/docs/project-status.md), [`docs/roadmap.md`](file:///Users/azmilmohammed/Desktop/cairn/docs/roadmap.md)
- **Relevant Symbols & Line References:** `docs/project-status.md:3-65`, `docs/roadmap.md:16`
- **Description:** Reportedly, `docs/project-status.md` still cites pre-M8 test counts (26 Vitest files / 12 Playwright tests) and lists M8 as the next milestone at line 65, while `docs/roadmap.md:16` says `Current Position: Post-M7... M8 is the next planned phase` even though lines 135–146 mark M8 complete.
- **Expected Behavior:** Project status and roadmap headers should accurately reflect completed M8.1–M8.6 work and current test counts.
- **Actual Behavior:** Needs full line-by-line review of `docs/project-status.md` and `docs/roadmap.md`.
- **User / Developer Impact:** Misleading project status for contributors and reviewers.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Reconcile `docs/project-status.md` and `docs/roadmap.md` with M8 completion and this M9 remediation plan.
- **Required Regression Tests:** Documentation consistency audit.
- **Dependencies / Related:** None.
- **Release Gate:** `RECOMMENDED`

---

### 12. Deployment, Packaging, and Architecture

#### FK-029 — Production Docker SSR image pulls `@frankenkit/vite` and `@vitejs/plugin-react` via `@frankenkit/cli`

- **Category:** Deployment, packaging, and architecture
- **Initial Priority:** P2
- **Verification Status:** `CONFIRMED`
- **Affected Package & Files:** `@frankenkit/cli`, `docker` — [`packages/frankenkit-cli/package.json`](file:///Users/azmilmohammed/Desktop/cairn/packages/frankenkit-cli/package.json), [`docker/ssr.Dockerfile`](file:///Users/azmilmohammed/Desktop/cairn/docker/ssr.Dockerfile)
- **Relevant Symbols & Line References:** `dependencies` (`frankenkit-cli/package.json:27-33`), `deploy` (`ssr.Dockerfile:37-39`)
- **Description:** `@frankenkit/cli` lists `@frankenkit/vite` (and `@vitejs/plugin-react` transitively) as runtime dependencies. Deploying `@frankenkit/cli` into `/opt/frankenkit-cli` in `docker/ssr.Dockerfile` includes Vite build tooling inside the production runner stage even though `frankenkit start` only serves the prebuilt SSR bundle via `@frankenkit/node`.
- **Expected Behavior:** Production SSR runtime containers ideally only ship runtime dependencies (`@frankenkit/node`, `@frankenkit/server`, `@frankenkit/react`, `@frankenkit/router`, `@frankenkit/core`).
- **Actual Behavior:** Confirmed in `packages/frankenkit-cli/package.json:27-33` and `docker/ssr.Dockerfile:37-39`.
- **User / Developer Impact:** Larger production Docker image size; not a functional correctness bug.
- **Security Implications:** Slightly larger dependency surface in production containers.
- **Proposed Remediation Direction:** Consider documenting direct `startNodeServer()` programmatic entry for minimal containers or splitting `@frankenkit/cli` runtime `start` deps in a future minor release.
- **Required Regression Tests:** `docker/verify.mjs`.
- **Dependencies / Related:** Related to `FK-030`.
- **Release Gate:** `OPTIONAL`

#### FK-030 — Docker SSR container verification (`docker/verify.mjs`) pending daemon availability

- **Category:** Deployment, packaging, and architecture
- **Initial Priority:** P0
- **Verification Status:** `CONFIRMED`
- **Affected Package & Files:** `docker` — [`docker/ssr.Dockerfile`](file:///Users/azmilmohammed/Desktop/cairn/docker/ssr.Dockerfile), [`docker/verify.mjs`](file:///Users/azmilmohammed/Desktop/cairn/docker/verify.mjs)
- **Relevant Symbols & Line References:** `main()` (`docker/verify.mjs`)
- **Description:** Local Docker daemon was unavailable (`Cannot connect to the Docker daemon`), so `node docker/verify.mjs` has not yet been executed locally after the Cairn -> FrankenKit rename and `apps/website` addition.
- **Expected Behavior:** `node docker/verify.mjs` builds `docker/ssr.Dockerfile`, boots the container, verifies `/`, assets, `/users/42`, `404`, no `.env` files, and `SIGTERM` exit `0`.
- **Actual Behavior:** Confirmed blocked locally due to stopped Docker daemon; CI `.github/workflows/ci.yml` runs `node docker/verify.mjs` on `ubuntu-latest`.
- **User / Developer Impact:** Containerized SSR deployment unverified locally since rename.
- **Security Implications:** None.
- **Proposed Remediation Direction:** Run `node docker/verify.mjs` with Docker Desktop running or verify green CI `docker` job.
- **Required Regression Tests:** `node docker/verify.mjs` exiting `0`.
- **Dependencies / Related:** Related to `FK-029`.
- **Release Gate:** `REQUIRED`

---

## E. Findings That Are Not Automatically Defects

These capabilities are missing or deferred by design and must **not** be treated as bugs without an explicit product decision:

| Capability                                                                     | Classification                   | Notes                                                                                                                                                   |
| ------------------------------------------------------------------------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React Server Components (RSC) & `"use server"` Server Actions                  | **Deferred roadmap capability**  | Out of scope for M0–M8; listed under M9 exploration in [`docs/roadmap.md`](file:///Users/azmilmohammed/Desktop/cairn/docs/roadmap.md).                  |
| RPC layer (typed client-server RPC)                                            | **Deferred roadmap capability**  | M9 exploration; current data/mutations use `loader`, `action`, and `route.ts`.                                                                          |
| Static Site Generation (SSG / prerendering)                                    | **Deferred roadmap capability**  | M9 exploration.                                                                                                                                         |
| Selective hydration                                                            | **Deferred roadmap capability**  | M9 exploration; React 19 streaming + `<Suspense>` is inherited from React.                                                                              |
| Non-Node deployment adapters (Cloudflare, Vercel, Bun, Deno)                   | **Deferred roadmap capability**  | `@frankenkit/server` uses Web Fetch `Request`/`Response` to enable future adapters, while `@frankenkit/node` is the only shipped runtime adapter today. |
| Fetcher-style forms (`<Form navigate={false}>` / `useFetcher`)                 | **Potential future enhancement** | Documented as not yet implemented in `README.md`.                                                                                                       |
| Advanced HTTP optimizations (`Range` 206, `gzip`/`br` compression, CDN `ETag`) | **Requires product decision**    | Commonly offloaded to reverse proxy/CDN; optional for `@frankenkit/node` (`FK-020`).                                                                    |
| Optional route segments (`[[param]]`)                                          | **Intentionally out of scope**   | Explicitly rejected with diagnostic error in `scanner.ts`.                                                                                              |

---

## F. Prioritization Summary

| Priority | Meaning                                                                            | Release Expectation                                         | Issue IDs (Provisional)                                                                                                |
| -------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **P0**   | Correctness or security issue with substantial impact (or unverified release gate) | Must resolve/verify before public `0.1.0` beta if confirmed | `FK-001`, `FK-002`, `FK-003`, `FK-005`, `FK-006`, `FK-027`, `FK-030`                                                   |
| **P1**   | Important framework behavior or developer-facing defect                            | Resolve before public beta where applicable                 | `FK-007`, `FK-008`, `FK-009`, `FK-010`, `FK-011`, `FK-012`, `FK-013`, `FK-014`, `FK-016`, `FK-019`, `FK-026`, `FK-028` |
| **P2**   | Compatibility, usability, or reliability improvement                               | Planned follow-up                                           | `FK-004`, `FK-015`, `FK-017`, `FK-018`, `FK-021`, `FK-022`, `FK-023`, `FK-024`, `FK-025`, `FK-029`                     |
| **P3**   | Optional enhancement                                                               | No immediate release requirement                            | `FK-020`                                                                                                               |

_Note: All priorities are provisional until `UNVERIFIED` items are independently reproduced._

---

## G. Proposed Remediation Roadmap

### M9.1 — Production Assets and SSR Hydration Correctness

- **Issue IDs:** `FK-001`, `FK-002`, `FK-003`, `FK-004`
- **Affected Packages:** `@frankenkit/react`, `@frankenkit/server`, `@frankenkit/vite`
- **Scope:** Aggregate `layoutIds` and `notFoundRoute` assets in `<Links />`; serialize 404/error state in `#__FRANKENKIT_DATA__` for `hydrateFrankenKit()`; render `_error.tsx` inside router/layout context; register `abort` listener before `renderToPipeableStream()`.
- **Required Regression Tests:** Production manifest `<Links />` unit test, 404-from-loader and 500 SSR hydration tests, `_error.tsx` router-hook SSR test, synchronous `onShellError` listener cleanup test.
- **Acceptance Criteria:** Layout CSS appears in production SSR `<head>`; zero React hydration warnings on 404/500 SSR pages; `_error.tsx` can use `<Link>` and `useLocation()`.
- **Dependencies:** None.
- **Must Remain Unchanged:** Public `<Html>`, `<Head>`, `<Meta>`, `<Links>`, `<Scripts>`, `hydrateFrankenKit()`, and production 5xx message sanitization.

### M9.2 — Source-Map Exposure and Client/Server Boundary Hardening

- **Issue IDs:** `FK-005`, `FK-006`, `FK-007`, `FK-008`, `FK-019`
- **Affected Packages:** `@frankenkit/vite`, `@frankenkit/node`
- **Scope:** Redact/omit stripped `loader`/`action` ranges from `sourcesContent` in `route-strip.ts`; block `*.map` static serving by default in `static.ts`; add `X-Content-Type-Options: nosniff`; close `process['env']` / `globalThis.process` and destructured/`export *` `csrf` static bypasses in `boundary.ts`.
- **Required Regression Tests:** `sourcemap: true` build test asserting no server code in `.map` `sourcesContent`; `static.ts` test asserting `.map` returns 404 and assets include `nosniff`; `boundary.ts` tests for `process['env']` and destructured `csrf`.
- **Acceptance Criteria:** Enabling `build.sourcemap` leaks zero stripped server exports in `.map` files and `.map` files are not publicly served by `@frankenkit/node`.
- **Dependencies:** None.
- **Must Remain Unchanged:** Default `build.sourcemap: false`, `process.env.NODE_ENV` allowance, and `export const csrf = false` runtime behavior.

### M9.3 — Development SSR Streaming and Response Parity

- **Issue IDs:** `FK-009`, `FK-010`, `FK-011`, `FK-022`, `FK-023`
- **Affected Packages:** `@frankenkit/vite`
- **Scope:** Forward `getSetCookie()` in `dev-ssr.ts`; handle stream `drain` backpressure, abort `reader.cancel()`, and post-headers error handling; make `</head>` injection chunk- and UTF-8-safe; resolve `frankenkit.config.*` precedence when `vite.config.*` calls `frankenkit()`.
- **Required Regression Tests:** `dev-ssr.test.ts` multi-`Set-Cookie`, split-`</head>`, and mid-stream abort tests; `vite.config.ts` without `{ config }` precedence test.
- **Acceptance Criteria:** `dev-ssr.ts` matches `@frankenkit/node` header/cookie/stream behavior without chunk-split injection failures.
- **Dependencies:** None.
- **Must Remain Unchanged:** SPA dev server behavior and `buildProject({ ssr })` override precedence.

### M9.4 — Loader, Action, Middleware, and Serialization Correctness

- **Issue IDs:** `FK-012`, `FK-013`, `FK-014`, `FK-015`
- **Affected Packages:** `@frankenkit/server`, `@frankenkit/router`
- **Scope:** Forward `Set-Cookie` and safe headers from 2xx loader `Response`s; normalize middleware post-`next()` `Response`s on `/__frankenkit/data`; enforce `assertJsonSerializable()` on initial SSR render; pass `effectiveRequest` to loaders and clarify 404 middleware behavior.
- **Required Regression Tests:** `loader.test.ts` header/cookie and SSR `assertJsonSerializable` tests; `api-middleware.test.ts` post-`next()` redirect on `/__frankenkit/data` and 404 middleware tests.
- **Acceptance Criteria:** SSR and `/__frankenkit/data` enforce identical serialization and header/cookie semantics.
- **Dependencies:** M9.1.
- **Must Remain Unchanged:** `loader`/`action` signature, CSRF validation order, and `RequestContext` `AsyncLocalStorage` isolation.

### M9.5 — Documentation and API Example Corrections

- **Issue IDs:** `FK-027`, `FK-028`
- **Affected Packages / Areas:** `apps/website`, `docs/`
- **Scope:** Fix the four invalid/non-existent snippets in `apps/website/src/data/docs.ts`; reconcile `docs/project-status.md` and `docs/roadmap.md` with M8 completion and M9 remediation milestones.
- **Required Regression Tests:** Typecheck all documentation code snippets against `@frankenkit/*` declarations; rebuild `apps/website`.
- **Acceptance Criteria:** Zero non-compiling or non-existent API references in `apps/website` and consistent milestone reporting in `docs/`.
- **Dependencies:** Align with `FK-026` decision in M9.6.
- **Must Remain Unchanged:** Historical M0–M8 ADRs and `research/` / `docs/audits/` / `docs/benchmarks/`.

### M9.6 — Router, CLI, NodeNext, and Production Server Improvements

- **Issue IDs:** `FK-016`, `FK-017`, `FK-018`, `FK-020`, `FK-021`, `FK-024`, `FK-025`, `FK-026`, `FK-029`
- **Affected Packages:** `@frankenkit/router`, `@frankenkit/cli`, `create-frankenkit`, `@frankenkit/node`, `@frankenkit/core`
- **Scope:** Fix `#hash` `prependBase`, redundant hash/trailing-slash fetches, router `dispose()` on unmount, `_not-found` `RouteIdContext`, and `dataLoading: false` `validateSearch`; improve CLI flag/subcommand/error handling and package-manager detection; evaluate `NodeNext` typegen extensions and `useLoaderData<typeof loader>()` inference; optionally add `ETag`/`304` and `keepAliveTimeoutMs`.
- **Required Regression Tests:** `router.test.tsx`, `base.test.tsx`, `typegen.test.ts` (`NodeNext`), `frankenkit-cli/src/index.test.ts`, `create-frankenkit/src/index.test.ts`, `frankenkit-node/src/index.test.ts`.
- **Acceptance Criteria:** All targeted edge-case tests pass with zero regressions in existing SPA/SSR flows.
- **Dependencies:** M9.1–M9.4.
- **Must Remain Unchanged:** Package names, lockstep `0.1.0` versioning, and acyclic dependency graph.

### M9.7 — Full Regression, Consumer, Deployment, and Release Verification

- **Issue IDs:** `FK-030` + all M9.1–M9.6 gates
- **Affected Packages / Areas:** Entire monorepo, `compat/`, `e2e/`, `docker/`, `scripts/`
- **Scope:** Run full sequential verification (`format:check`, `build`, `typecheck`, `lint`, `CI=true pnpm test`, `pnpm test:compat`, `pnpm test:e2e`, `pnpm verify:packages`, `pnpm verify:npm-consumer`, `pnpm bench:budgets`, `node docker/verify.mjs`) and final release-readiness audit.
- **Required Regression Tests:** Full suite + Docker verification passing cleanly.
- **Acceptance Criteria:** Every checklist item in Section H is checked off with recorded evidence.
- **Dependencies:** M9.1–M9.6.
- **Must Remain Unchanged:** Do not publish or push without explicit maintainer approval.

---

## H. Public Release Checklist

- [ ] All P0 issues independently verified and resolved (`FK-001`, `FK-002`, `FK-003`, `FK-005`, `FK-006`, `FK-027`, `FK-030`).
- [ ] Applicable P1 issues resolved (`FK-007`–`FK-014`, `FK-016`, `FK-019`, `FK-026`, `FK-028`).
- [ ] Regression tests added for every resolved issue.
- [ ] Full unit/integration suite passes (`CI=true pnpm test`).
- [ ] Compatibility tests pass (`pnpm test:compat`).
- [ ] Playwright E2E tests pass (`pnpm test:e2e`).
- [ ] Production builds pass (`pnpm build`, examples, and `apps/website`).
- [ ] Source-map security behavior verified (`build.sourcemap: true` / `'hidden'`).
- [ ] Standalone npm consumer verification passes (`pnpm verify:npm-consumer`).
- [ ] Generated SPA and SSR applications work end-to-end.
- [ ] SSR HTTP and graceful `SIGTERM` shutdown verified.
- [ ] Docker SSR verification passes (`node docker/verify.mjs`).
- [ ] Website documentation examples compile or are otherwise validated.
- [ ] Package manifests and release artifacts verified (`pnpm verify:packages`).
- [ ] Final release-readiness review completed.

---

## I. Issue Lifecycle Rules

1. Every newly logged issue starts as `UNVERIFIED` unless directly confirmed in source/runtime during registration.
2. Independent reproduction determines its verification status (`CONFIRMED`, `PARTIALLY CONFIRMED`, or `NOT REPRODUCIBLE`).
3. Implementation does not begin until the expected behavior and acceptance criteria are clear.
4. Each issue is resolved in its assigned focused milestone (M9.1–M9.6).
5. Each fix requires a regression test where practical.
6. An issue is closed only after its acceptance criteria and regression tests pass.
7. If a finding cannot be reproduced, retain its history and document why it was downgraded or closed.
8. New issues discovered during implementation receive new sequential IDs (`FK-031+`).
9. Never silently delete old issues or alter their original meaning.
