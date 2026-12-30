# ADR-005: Package Boundaries & TypeScript Declarations

- **Status**: Accepted (Implemented in M1–M5)
- **Date**: 2026-12-28

## Context
Cairn's codebase must remain modular, acyclic, tree-shakeable, and easy to evolve across runtimes (Node, Edge, Browser) without circular dependencies or broken `.d.ts` exports.

## Decision
1. Organize Cairn as an **ESM-only (`"type": "module"`) pnpm monorepo** with 8 explicit packages: `@cairn/core`, `@cairn/router`, `@cairn/react`, `@cairn/server`, `@cairn/vite`, `@cairn/node`, `@cairn/cli`, and `create-cairn`.
2. Enforce **strict acyclic dependencies** (`@cairn/core` at the base; `@cairn/vite` and `@cairn/node` never imported by runtime browser code).
3. Use **explicit `package.json` `exports` maps** with subpath isolation (`@cairn/react/server` vs `@cairn/react/client`, `@cairn/router/scanner`).
4. Compile ESM JavaScript and `.d.ts` declarations via **`tsc --build`** with `composite: true`, `isolatedDeclarations: true`, and `verbatimModuleSyntax: true`.

## Consequences
- **Positive**: Zero CJS/ESM dual-package hazards, fast incremental typechecking, and explicit `exports` maps (`types`, `import`). (`publint` and `@arethetypeswrong/cli` are planned pre-release CI checks, not yet configured in `.github/workflows/ci.yml`.)
- **Negative / Risks**: Requires Node `>=22` (ESM + modern Web APIs) and explicit return types on exported APIs for `isolatedDeclarations`.
