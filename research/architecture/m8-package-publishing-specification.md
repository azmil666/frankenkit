# Cairn M8 — npm Package Publishing & Tarball Verification Specification

- **Status**: Proposed for Milestone 8 (M8)
- **Date**: 2026-12-31
- **Baseline**: Commit `08831b2` (`main`), M0–M7 complete.
- **Related ADRs**: `ADR-020-m8-cross-platform-and-coordinated-publishing.md`, `ADR-005-package-boundaries.md`.

---

## 1. Audited Package Manifests (8 Packages)

Inspection of `packages/*/package.json` at `08831b2` confirms:
- All 8 packages (`@cairn/core`, `@cairn/router`, `@cairn/server`, `@cairn/react`, `@cairn/node`, `@cairn/vite`, `@cairn/cli`, `create-cairn`) use `"type": "module"`, `"version": "0.1.0"`, `"engines": { "node": ">=22.12.0" }`, `"exports"` pointing to `./dist/*.d.ts` and `./dist/*.js`, and `"files"` allowlists (`["dist"]`, plus `"bin"` for `@cairn/cli` and `"client.d.ts"` for `@cairn/vite`).
- **Missing npm metadata**: None of the 8 `package.json` files currently declare `license`, `repository`, `homepage`, `bugs`, or `publishConfig: { "access": "public" }`.
- **Internal `workspace:*` dependencies**: `@cairn/cli` depends on `@cairn/core`, `@cairn/node`, `@cairn/router`, `@cairn/vite`, and `create-cairn`; `create-cairn` templates hardcode `^0.1.0` for `@cairn/*` dependencies (`packages/create-cairn/src/index.ts`).

---

## 2. Coordinated Lockstep Versioning Decision

- **Coordinated release**: All 8 packages MUST be versioned and released in lockstep (single shared version, e.g. `0.2.0`), rather than independent per-package versions, because internal runtime/type contracts (`CairnServerBuild`, `RouteManifest`, `CairnAppLocals`) and `create-cairn` template ranges (`^<version>`) are tightly coupled.
- **Template synchronization**: Add a release-check assertion verifying `packages/create-cairn/src/index.ts` template dependency ranges match the workspace package version before packing/publishing.

---

## 3. Tarball Validation & Standalone Consumer Verification

Before any npm publish (and verifiable locally in M8 without publishing):
1. **Clean build**: `pnpm clean && pnpm build && pnpm typecheck && pnpm lint && pnpm test`.
2. **Pack all 8 packages**: `pnpm -r pack --pack-destination <tmpTarballsDir>`.
3. **Tarball content audit**:
   - Verify every `.tgz` contains `package.json`, `dist/` (`.js` + `.d.ts`), `README.md`/`LICENSE`, `@cairn/cli`'s `bin/cairn.js`, and `@cairn/vite`'s `client.d.ts`.
   - Verify zero `src/`, `*.test.*`, `.tsbuildinfo`, or `node_modules/` files are included.
   - Verify `workspace:*` references in packed `package.json` manifests are rewritten to concrete version ranges.
4. **Standalone SPA & SSR verification (zero workspace symlinks)**:
   - Run `create-cairn` (SPA) and `create-cairn --ssr` (SSR) in isolated temp directories outside the monorepo.
   - Install **only** from the packed `.tgz` tarballs + public React/Vite/TypeScript dependencies (`pnpm install --ignore-workspace` with local tarball overrides, or a local Verdaccio registry in CI dry-run).
   - Verify `pnpm typegen`, `pnpm typecheck`, `pnpm build` (both SPA and SSR), and `cairn start` + HTTP `GET /` `200` + hydration/asset checks.

---

## 4. Safe Release Workflow (Never in Ordinary CI)

- **Manual/tag-only release**: Publishing MUST never run on ordinary branch pushes or PRs.
- **Local dry-run verification**: Run `pnpm pack` tarball checks and local `npm publish --access public --dry-run` (without `--provenance`, since `--provenance` requires a supported CI OIDC environment and does not verify OIDC attestation locally).
- **CI OIDC release workflow**: A dedicated manual (`workflow_dispatch`) or signed-tag release workflow with `permissions: { id-token: write, contents: read }` runs `pnpm build`, tarball + standalone scaffold verification, and `npm publish --provenance --access public --dry-run` (or live `npm publish --provenance --access public` on explicit maintainer approval).
