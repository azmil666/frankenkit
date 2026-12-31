# FrankenKit Development Workflow

## Toolchain Requirements

- **Node.js**: `>=22.12.0` (aligned with Vite 8 and native ESM support)
- **Package Manager**: `pnpm >=10.0.0` (pinned via `packageManager` in root `package.json`)
- **TypeScript**: `~6.0.3` with `tsc --build` project references

## Workspace Commands

Run all commands from the repository root:

| Command                | Purpose                                                                       |
| :--------------------- | :---------------------------------------------------------------------------- |
| `pnpm install`         | Install workspace dependencies                                                |
| `pnpm typecheck`       | Run incremental TypeScript typechecking (`tsc --build --emitDeclarationOnly`) |
| `pnpm build`           | Compile all packages to `dist/` (`.js`, `.d.ts`, `.d.ts.map`)                 |
| `pnpm clean`           | Remove `tsc --build` outputs and `.tsbuildinfo` caches                        |
| `pnpm test`            | Run Vitest unit and integration tests                                         |
| `pnpm test:e2e`        | Run Playwright end-to-end browser tests                                       |
| `pnpm lint`            | Run ESLint across the workspace                                               |
| `pnpm format`          | Format files with Prettier                                                    |
| `pnpm format:check`    | Verify formatting without modifying files                                     |
| `pnpm verify:packages` | Pack all 8 tarballs, inspect contents, and verify standalone SPA/SSR apps     |
| `pnpm verify:packages` | Pack all 8 tarballs, inspect contents, and verify standalone SPA/SSR apps     |

## Milestone Execution Workflow

1. **Inspect Before Implementing**: Review relevant `research/decisions/ADR-*.md`, `research/architecture/*.md`, and workspace skills in `.agents/skills/` before writing code.
2. **Respect Milestone Scope**: Implement only the deliverables for the active milestone. Do not introduce speculative abstractions, custom compilers/bundlers, or premature SSR/RSC plumbing.
3. **Keep Dependencies Acyclic**: Verify every new workspace dependency respects the package layering in `docs/architecture-principles.md`.
4. **Verify End-to-End**: Every milestone must pass `pnpm typecheck`, `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm test`, and `pnpm test:e2e` where applicable, plus any milestone-specific runtime verification (e.g., standalone scaffolding in a clean temp directory).

## Coding & Quality Standards

- **Strict TypeScript**: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `isolatedDeclarations`, `verbatimModuleSyntax`, and `erasableSyntaxOnly` are enabled in `tsconfig.base.json`. Never relax compiler flags to silence errors.
- **Explicit Exported Return Types**: Required by `isolatedDeclarations: true` and project conventions.
- **No Unsafe Types**: Ban `any`, `as any`, and non-null assertions (`!`) unless proven safe by a preceding guard. Narrow `unknown` inputs explicitly.
- **ESM Only**: All packages use `"type": "module"` and explicit `NodeNext` `.js` relative import specifiers.
- **Test Quality**: Test behavior over implementation details with deterministic, isolated Vitest tests.

## Agent Execution Rules

- Do not modify files under `references/` or delete `research/` documents.
- Do not create git branches, worktrees, commits, or push unless explicitly requested.
- Stop at the active milestone's acceptance gate and report exact verification results.

## Temporary Local Package Installation Limitation

`create-frankenkit` and `frankenkit create` generate a `package.json` that references `@frankenkit/core`, `@frankenkit/router`, `@frankenkit/cli`, and `@frankenkit/vite` at `^0.1.0`. Because `@frankenkit/*` packages are not yet published to npm:

- Inside this monorepo, `examples/basic` and `examples/ssr` resolve `@frankenkit/*` via `workspace:*`.
- Outside the monorepo (for example, when testing a newly scaffolded project in a temporary directory), `pnpm install` cannot fetch `@frankenkit/*` from the public npm registry yet. Pack `@frankenkit/core`, `@frankenkit/router`, `@frankenkit/cli`, and `@frankenkit/vite` (plus transitive workspace dependencies `@frankenkit/node`, `@frankenkit/server`, and `create-frankenkit`) with `pnpm pack` and point `pnpm.overrides` in the generated project's `package.json` to the local `.tgz` tarballs before running `pnpm install --ignore-workspace`.
