# FrankenKit Architecture Principles

Derived from `research/decisions/ADR-001` through `ADR-005` and `research/architecture/system-overview.md`.

## 1. Web Standards Foundation (ADR-001)

- **Universal HTTP Contract**: FrankenKit's server runtime operates on standard Web Fetch `Request` and `Response` primitives (`URL`, `Headers`, `ReadableStream`, `FormData`).
- **Thin Runtime Adapters**: Platform-specific bridges (such as `@frankenkit/node` for `node:http`) sit at the outer edge and delegate to the Fetch-native core.

## 2. Proven Infrastructure, Focused Ownership (ADR-001, ADR-003, ADR-004)

- **Vite 8 + Rolldown**: FrankenKit delegates bundling, HMR, CSS/asset pipelines, and multi-environment orchestration (`client`, `ssr`) to Vite 8. No custom bundler or HMR protocol.
- **Experimental API Isolation**: Vite 8 Environment APIs (`createBuilder`, `applyToEnvironment`) are isolated inside `@frankenkit/vite` internal wrappers.
- **Stable React 19 APIs Only**: Implemented rendering targets stable `react-dom/server` (`renderToPipeableStream`) and `react-dom/client` (`hydrateRoot`). Static prerendering (`react-dom/static`) and React Server Components (RSC) are deferred.

## 3. File-Based Routing & Out-of-Band Typegen (ADR-002, ADR-006–ADR-008)

- **Independent `@frankenkit/router`**: Folder-and-bracket route conventions (`app/routes/`) with deterministic specificity ranking, shared between client and server.
- **Zero-Pollution `.frankenkit/types/`**: Generated `routes.d.ts` and `+types/<basename>.d.ts` declarations live in `.frankenkit/types/` rather than `src/` or `app/`.

## 4. Compile-Time Module Boundaries (ADR-004, ADR-011, ADR-013)

- **Zero Server Leakage**: Server-only route exports (`loader`, `action`) are stripped from client route modules via AST transformation (`frankenkit:route-strip`). Route `middleware` / `headers` (M7) and `defineServerFn` (M9) are planned for later milestones.
- **Explicit Virtual Guards**: `frankenkit/server-only` / `*.server.*` (in `client`) and `frankenkit/client-only` / `*.client.*` (in `ssr`) fail builds at compile time.

## 5. Acyclic ESM Monorepo & Package Boundaries (ADR-005)

- **ESM-Only**: Every package sets `"type": "module"` and exposes explicit `package.json` `exports` maps (`types` and `import`, plus `types`-only for `@frankenkit/vite/client`).
- **Acyclic Dependency Graph**:
  - `@frankenkit/core` sits at the base (zero runtime dependencies).
  - `@frankenkit/router` depends on `@frankenkit/core` (`react` peerDependency).
  - `@frankenkit/server` depends on `@frankenkit/core` and `@frankenkit/router`.
  - `@frankenkit/react` depends on `@frankenkit/core`, `@frankenkit/router`, and `@frankenkit/server` (`react`, `react-dom` peerDependencies).
  - `@frankenkit/node` depends on `@frankenkit/core`, `@frankenkit/router`, and `@frankenkit/server`.
  - `@frankenkit/vite` depends on `@frankenkit/core`, `@frankenkit/router`, `@frankenkit/server`, and `@vitejs/plugin-react` (`vite` peerDependency; Node/build-only, never imported by browser runtime code).
  - `@frankenkit/cli` depends on `@frankenkit/core`, `@frankenkit/node`, `@frankenkit/router`, `@frankenkit/vite`, and `create-frankenkit` (`vite` peerDependency).
  - `create-frankenkit` has zero external runtime dependencies.
- **Declaration Emit**: Packages compile via `tsc --build` with `composite: true` and `isolatedDeclarations: true`.
