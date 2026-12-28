# Cairn Architecture Principles

Derived from `research/decisions/ADR-001` through `ADR-005` and `research/architecture/system-overview.md`.

## 1. Web Standards Foundation (ADR-001)

- **Universal HTTP Contract**: Cairn's server runtime operates on standard Web Fetch `Request` and `Response` primitives (`URL`, `Headers`, `ReadableStream`, `FormData`).
- **Thin Runtime Adapters**: Platform-specific bridges (such as `@cairn/node` for `node:http`) sit at the outer edge and delegate to the Fetch-native core.

## 2. Proven Infrastructure, Focused Ownership (ADR-001, ADR-003, ADR-004)

- **Vite 8 + Rolldown**: Cairn delegates bundling, HMR, CSS/asset pipelines, and multi-environment orchestration (`client`, `ssr`) to Vite 8. No custom bundler or HMR protocol.
- **Experimental API Isolation**: Vite 8 Environment APIs (`createBuilder`, `applyToEnvironment`) are isolated inside `@cairn/vite` internal wrappers.
- **Stable React 19 APIs Only**: MVP rendering targets stable `react-dom/server`, `react-dom/static`, and `react-dom/client`. React Server Components (RSC) are explicitly deferred.

## 3. File-Based Routing & Out-of-Band Typegen (ADR-002)

- **Independent `@cairn/router`**: Folder-and-bracket route conventions (`app/routes/`) with deterministic specificity ranking, shared between client and server.
- **Zero-Pollution `.cairn/types/`**: Generated route and `+types.d.ts` declarations live in `.cairn/types/` rather than `src/` or `app/`.

## 4. Compile-Time Module Boundaries (ADR-004)

- **Zero Server Leakage**: Server-only route exports (`loader`, `action`, `headers`, `middleware`) and `defineServerFn` implementations must never reach client bundles.
- **Explicit Virtual Guards**: `cairn/server-only` (in `client`) and `cairn/client-only` (in `ssr`) fail builds at compile time.

## 5. Acyclic ESM Monorepo & Package Boundaries (ADR-005)

- **ESM-Only**: Every package sets `"type": "module"` and exposes explicit `package.json` `exports` maps (`types`, `import`, `default`).
- **Acyclic Dependency Graph**:
  - `@cairn/core` sits at the base (zero runtime dependencies).
  - `@cairn/router` depends on `@cairn/core`.
  - `@cairn/vite` depends on `@cairn/core` and `@cairn/router` (Node/build-only, never imported by browser runtime code).
  - `@cairn/cli` depends on `@cairn/vite`, `@cairn/core`, and `create-cairn` (plus `@cairn/node` in later milestones).
  - `create-cairn` has minimal/zero external dependencies.
- **Declaration Emit**: Packages compile via `tsc --build` with `composite: true` and `isolatedDeclarations: true`.
