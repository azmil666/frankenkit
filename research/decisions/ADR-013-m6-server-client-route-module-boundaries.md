# ADR-013: M6 Server/Client Route Module AST Transformation

- **Status**: Accepted (Implemented with Divergence)
- **Date**: 2026-12-29 (Updated 2026-12-30 post-M6)
- **Context**: In M5, `virtual:cairn/routes` imports `app/routes/*.tsx` in both `client` and `ssr` environments. Co-locating `loader` and `action` exports requires stripping server-only exports and their exclusive imports/helpers from the `client` environment in both `cairn dev` and `cairn build`.

## Original Decision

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

## Implementation Divergence (Shipped in M6.2)

Rather than adding `estree-walker` and `magic-string` as runtime dependencies to `@cairn/vite`, the shipped implementation in `packages/cairn-vite/src/route-strip.ts` uses:

1. **Zero-dependency custom AST walker (`collectReferences`)**:
   - Uses Vite's `this.parse(code)` (Oxc/ESTree output) with a purpose-built lexical-scope reference collector handling nested destructuring defaults (`AssignmentPattern` / `paramScope`), class inner names, `catch` / `for` / `switch` / `block` / `static` scopes, and conservative purity/TDZ analysis (`isPureExpression`, `isPureClass`) so side-effectful initializers, coercions, and TDZ `ReferenceError`s are never silently dropped.
   - Also explicitly rejects destructured `loader`/`action` exports (`export const { loader } = ...`, `export const [loader] = ...`) with `CAIRN_UNSUPPORTED_ROUTE_EXPORT` in addition to `export * from '...'`.
2. **Custom range-removal and source-map generator (`applyRemovalsWithMap`)**:
   - Merges removal byte ranges and emits a valid Source Map v3 (`sourcesContent: [code]`) with VLQ-encoded **segment-start** line/column mappings for kept code segments, rather than `MagicString.generateMap({ hires: true })` per-token mappings.
   - _Trade-off_: Zero external dependencies and exact removal of server-only code, at the cost of coarser (segment-start rather than per-token) source-map granularity inside transformed route modules.

## Consequences

- Zero new AST or source-map dependencies were added to `@cairn/vite`.
- `loader`/`action` exports and exclusively server-reachable dependencies are stripped from client route modules in both `cairn dev` and `cairn build`, while shared exports and client-reachable code remain intact.
- `cairn/server-only` side-effect imports belong inside `*.server.*` modules imported by `loader`/`action`, not at the top level of shared route files.
