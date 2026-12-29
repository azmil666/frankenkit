# ADR-013: M6 Server/Client Route Module AST Transformation

- **Status**: Proposed
- **Date**: 2026-12-29
- **Context**: In M5, `virtual:cairn/routes` imports `app/routes/*.tsx` in both `client` and `ssr` environments. Co-locating `loader` and `action` exports requires stripping server-only exports and their exclusive imports/helpers from the `client` environment in both `cairn dev` and `cairn build`.

## Decisions

1. **Vite 8 `this.parse(code)` + `estree-walker` + `magic-string` in `@cairn/vite`**
   - Run `cairn:route-strip` in Vite's `transform` hook for `this.environment.name === 'client'` **after** Vite's built-in `vite:oxc` TypeScript/JSX compilation.
   - _Rejected_:
     - Regex stripping (unsafe for nested scopes, strings, comments, and re-exports).
     - Embedding `typescript` compiler in `@cairn/vite` runtime (unnecessary bundle weight when Vite already compiles TS/JSX to ESM JS).
     - Relying solely on production Rolldown tree-shaking (fails in `cairn dev`, where individual ESM modules are served unbundled and unused `*.server.*` imports would trigger `CAIRN_BOUNDARY_VIOLATION`).

2. **Iterative Reachability Pruning**
   - Remove `loader` and `action` exports (`FunctionDeclaration`, `VariableDeclaration`, `ExportNamedDeclaration`), then iteratively prune unreferenced top-level declarations and named/default/namespace `ImportSpecifier`s.
   - Preserve side-effect-only imports (`import './style.css'`, `import 'cairn/client-only'`).

3. **Fail Loudly on Unsupported Patterns**
   - Reject `export * from '...'` in route modules with `CAIRN_UNSUPPORTED_ROUTE_EXPORT`.
   - Retain `cairn:boundaries` (`resolveId`) as the second line of defense if any surviving client code still references `*.server.*` or `cairn/server-only`.

## Consequences

- Zero custom compiler or parser dependencies added outside Vite's existing ecosystem (`magic-string` / `estree-walker` / `this.parse`).
- Source maps remain accurate via `MagicString.generateMap({ hires: true })`.
- `cairn/server-only` side-effect imports belong inside `*.server.*` modules imported by `loader`/`action`, not at the top level of shared route files.
