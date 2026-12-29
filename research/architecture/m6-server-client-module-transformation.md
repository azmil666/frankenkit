# M6 Specification: Server/Client Route Module AST Transformation

- **Status**: Proposed for Review (Architecture & Specification Only)
- **Baseline**: Commit `d75415b` (`main`)
- **Related ADR**: `ADR-013-m6-server-client-route-module-boundaries.md`

---

## 1. Problem Statement

In M5, `virtual:cairn/routes` imports route files into **both** the `client` and `ssr` environments. While `cairn:boundaries` (`packages/cairn-vite/src/boundary.ts`) blocks `cairn/server-only` and `*.server.*` in the client bundle, co-locating `export async function loader()` or `export async function action()` inside `app/routes/*.tsx` would leak server code and trigger boundary errors unless server-only exports and their exclusive dependencies are stripped from the `client` environment.

---

## 2. Transformation Pipeline in `@cairn/vite`

### 2.1 Parser & Tooling Choice

- **Use Vite 8's built-in `this.parse(code)` + `estree-walker` + `magic-string`** inside a `@cairn/vite` plugin (`cairn:route-strip`).
- **Why**:
  - Runs **after** Vite's built-in `vite:oxc` TypeScript/JSX compilation (normal plugin order, before `resolveId` scans remaining imports), so `.ts`, `.tsx`, `.js`, and `.jsx` are already valid standard ESM JavaScript.
  - Zero custom compiler or TypeScript runtime parser dependency in `@cairn/vite`.
  - `magic-string` emits accurate `hires: true` source maps for debugging and error stack traces.

### 2.2 Environment & File Targeting

- **Target files**: Only modules inside `routesDirAbsolute` matching supported route extensions (`.ts`, `.tsx`, `.jsx`, `.js`) excluding `_error`? (Applies to all route/layout files in `routesDirAbsolute`).
- **SSR environment (`this.environment.name === 'ssr'`)**: No-op. `loader` and `action` remain intact.
- **Client environment (`this.environment.name === 'client'`)**: Strips `loader` and `action` exports and prunes unreachable bindings/imports.

---

## 3. Stripping & Dead-Import Pruning Algorithm

1. **Parse**: Parse the compiled ESM JS module into an ESTree AST via `this.parse(code)`.
2. **Identify server-only exports to remove**:
   - `export function loader(...) {}` / `export async function loader(...) {}`
   - `export function action(...) {}` / `export async function action(...) {}`
   - `export const loader = ...` / `export let loader = ...` (and `action`)
   - `export { loader, action }` or `export { myLoader as loader }` (surgically remove only the matching `ExportSpecifier` while keeping sibling client exports intact; remove the statement only if `specifiers` becomes empty)
   - `export { loader } from './other'` (remove specifier/statement)
3. **Lexical Scope-Aware Dead-Binding Pruning**:
   - Treat `export default` and all non-`loader`/non-`action` exports as reachability roots.
   - Track lexical scopes (`FunctionDeclaration`, `FunctionExpression`, `ArrowFunctionExpression`, `BlockStatement`, `CatchClause`, `ForInStatement`, `ForOfStatement`) so shadowed local variables (e.g. a component parameter named `db`) do **not** falsely retain top-level server imports.
   - Iteratively remove any unreferenced top-level declaration or named/default/namespace `ImportSpecifier` until fixed point (handling chains like `loader` → `getDb` helper → `import { db } from './db.server'`).
4. **Side-Effect Imports**:
   - Side-effect-only imports (`import './style.css'`, `import 'cairn/client-only'`) are **preserved** for client behavior.
   - Consequently, `import 'cairn/server-only'` must be placed inside `*.server.*` modules imported by `loader`/`action` (not as a top-level side-effect import in the shared route file), or `cairn:boundaries` will still reject it in the client bundle.
5. **Emit**: Apply removals via `MagicString` and return `{ code: s.toString(), map: s.generateMap({ hires: true }) }`.

---

## 4. Unsupported Patterns & Diagnostics

The transform must fail loudly with an actionable `CairnError` (`CAIRN_UNSUPPORTED_ROUTE_EXPORT`) rather than silently mis-transforming:

- **Wildcard re-exports** (`export * from '...'`) in a route module (cannot statically guarantee whether `loader`/`action` is re-exported).
- **Destructured `loader`/`action` exports** (`export const { loader, action } = ...`) in a route module (use direct named exports `export function loader` / `export const loader = ...`).
- **Dynamic `export { ... }` or `Object.assign` on module namespace**.
- **Shared server/client side effects**: If a helper is used by *both* `loader` and the React component, it is retained in the client bundle; if it imports `*.server.*`, `cairn:boundaries` (`resolveId`) catches and rejects it with `CAIRN_BOUNDARY_VIOLATION`.

---

## 5. Dev & Production Parity + HMR

- Because `cairn:route-strip` runs in Vite's `transform` hook for `this.environment.name === 'client'` in **both** `cairn dev` and `cairn build`, Vite's dev server never requests stripped `*.server.*` imports for the browser, and React Fast Refresh HMR continues to work on the remaining component code.
- Editing `loader` or `action` in `app/routes/*.tsx` triggers Vite's normal watcher invalidation in `ssr` (updating the server loader/action immediately) while keeping the client module clean.
