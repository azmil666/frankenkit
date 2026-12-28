# ADR-005: Package Boundaries & TypeScript Declarations

- **Status**: Accepted (Proposed for Milestone 1)
- **Date**: 2026-12-28

## Context
Cairn's codebase must remain modular, acyclic, tree-shakeable, and easy to evolve across runtimes (Node, Edge, Browser) without circular dependencies or broken `.d.ts` exports.

## Decision
1. Organize Cairn as an **ESM-only (`"type": "module"`) pnpm monorepo** with 8 explicit packages: `@cairn/core`, `@cairn/router`, `@cairn/react`, `@cairn/server`, `@cairn/vite`, `@cairn/node`, `@cairn/cli`, and `create-cairn`.
2. Enforce **strict acyclic dependencies** (`@cairn/core` at the base; `@cairn/vite` and `@cairn/node` never imported by runtime browser code).
3. Use **explicit `package.json` `exports` maps** with subpath isolation (`@cairn/react/server` vs `@cairn/react/client`, `@cairn/router/scanner`).
4. Generate `.d.ts` declarations via **`tsc --build`** with `composite: true`, `isolatedDeclarations: true`, and `verbatimModuleSyntax: true`, paired with `rolldown` for ESM JS emit.

## Consequences
- **Positive**: Zero CJS/ESM dual-package hazards, fast incremental typechecking, and CI-verifiable package boundaries (`publint` + `@arethetypeswrong/cli`).
- **Negative / Risks**: Requires Node `>=22` (ESM + modern Web APIs) and explicit return types on exported APIs for `isolatedDeclarations`.
