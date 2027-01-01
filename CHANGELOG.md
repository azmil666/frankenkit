# Changelog

All notable changes to FrankenKit will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project uses lockstep versioning across its eight packages.

## [0.1.0] - Unreleased (Pre-1.0)

FrankenKit is currently **pre-1.0 and pre-beta**. APIs and behavior may change before `1.0.0`, and packages have not yet been published to npm.

### Added

- **Core, Routing & Typegen (`@frankenkit/core`, `@frankenkit/router`)**:
  - File-based route scanner with specificity-ranked matching, nested layouts, dynamic (`[id]`), and catch-all (`[...slug]`) segments.
  - `_error` and `_not-found` boundaries, typed `validateSearch` / `useSearch()`, and out-of-band `.frankenkit/types/` generation (`frankenkit typegen`).
  - Support for `#hash` and query-only navigation with base-path handling and clean router disposal on unmount.
- **Opt-In Streaming SSR (`@frankenkit/react`, `@frankenkit/server`, `@frankenkit/node`)**:
  - React 19 `renderToPipeableStream()` + `hydrateRoot()` preserving browser history and URL hash fragments.
  - Web Fetch `Request` / `Response` handler with `AsyncLocalStorage`-backed `RequestContext`.
  - Parallel ancestor and leaf `loader` execution, native and enhanced `action` mutations (`<Form>`, `useSubmit()`, `useActionData()`, `useNavigation()`), and active-tree loader revalidation.
  - Co-located `route.ts` / `route.js` HTTP endpoints and directory-scoped `_middleware.ts` / `_middleware.js` with extensible `FrankenKitAppLocals`.
  - Fail-closed CSRF validation (with statically validated `export const csrf = false` opt-out), `maxBodyBytes` limits (`413`), production `500–599` error sanitization, and JSON serializability validation across SSR and `/__frankenkit/data`.
  - Hardened Node.js HTTP server adapter with descriptor-based static serving, weak `ETag` / `If-None-Match` (`304`) support, configurable `keepAliveTimeoutMs`, and graceful/forced shutdown.
- **Vite 8 Integration & Tooling (`@frankenkit/vite`, `@frankenkit/cli`, `create-frankenkit`)**:
  - Vite 8 + Rolldown plugin with `RunnableDevEnvironment` dev SSR, chunk- and UTF-8-safe `</head>` injection, and `getSetCookie()` / stream backpressure / abort parity.
  - AST-based client route stripping (`frankenkit:route-strip`) and compile-time client/server boundary guards (including `process['env']`, `globalThis.process.env`, destructured exports, and `export *` chains).
  - Production `<Links />` asset resolution across matched layouts, leaf routes, and `_not-found` routes with deduplicated CSS and module preloads.
  - `frankenkit` CLI (`dev`, `build`, `start`, `typegen`, `create`) and standalone `create-frankenkit` SPA/SSR project scaffolder.
- **Packaging, Licensing & Open-Source Governance**:
  - MIT `LICENSE` at the repository root and inside all eight publishable packages.
  - Package-level `README.md` files for all eight packages and tarball assertions in `scripts/verify-packaging.mjs`.
  - Root `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `CHANGELOG.md`, and GitHub issue/PR templates.
- **Documentation, Examples & Verification**:
  - Documentation website (`apps/website`) and runnable `examples/basic` (SPA) and `examples/ssr` (SSR) apps.
  - Unit, integration, compatibility (`compat/`), Playwright E2E (`e2e/`), packaging, npm consumer, and Docker SSR verification suites.

### Fixed

- Production SSR asset resolution for nested layouts, leaf routes, and `_not-found`, plus loader 404/error SSR hydration parity (FK-001 through FK-004).
- Source-map security and client/server boundary bypasses (FK-005 through FK-008).
- Dev SSR `Set-Cookie`, streaming backpressure/abort, chunk-split `</head>` injection, and config precedence handling (FK-009 through FK-011, FK-022, FK-023).
- Loader header/cookie forwarding, middleware data-envelope normalization, initial SSR `assertJsonSerializable()` enforcement, and `effectiveRequest` scoping (FK-012 through FK-015).
- Documentation snippet accuracy and Windows-safe `tsc` invocation in `docs-snippets.test.ts`.

### Known Limitations

- Packages are not yet published to npm; `0.1.0` requires maintainer OIDC setup and release approval.
- Fetcher-style `<Form navigate={false}>`, RPC, RSC, SSG, and non-Node adapters are not implemented.
- Local Docker verification (`FK-030`) and live `windows-latest` CI re-runs for recent Windows test fixes require external runner verification.
