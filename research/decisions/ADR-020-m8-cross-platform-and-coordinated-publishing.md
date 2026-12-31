# ADR-020: M8 Cross-Platform CI, Docker Contract, and Coordinated Publishing

- **Status**: Proposed for Milestone 8 (M8)
- **Date**: 2026-12-31
- **Baseline**: Commit `08831b2` (`main`), M0–M7 complete.
- **Related**: `m8-platform-and-docker-specification.md`, `m8-package-publishing-specification.md`, `ADR-005`, `ADR-018`.

---

## Context

Cairn M0–M7 has only been verified on macOS/Ubuntu and uses `workspace:*` dependencies without npm publishing metadata. M8 prepares Cairn for Windows contributors, container deployments, and npm distribution.

## Decisions

1. **Windows CI Portability**:
   - Replace POSIX `chmod +x` in root `package.json` `build` with a cross-platform Node step.
   - Use `'junction'` for directory symlinks in tests on `win32`, convert filesystem paths via `pathToFileURL()` before dynamic `import()`, and guard POSIX `SIGTERM` test assertions on `win32`.
   - Add `windows-latest` (Node 22) to `.github/workflows/ci.yml`'s `verify` job.

2. **Minimal Multi-Stage Docker Verification Contract**:
   - Verify SSR apps in a minimal multi-stage `node:22-slim` container running `HOST=0.0.0.0 cairn start` (`ENV HOST=0.0.0.0` + exec-form `CMD`, since `startNodeServer()` defaults to `127.0.0.1` while `cairn start` reads `process.env.HOST`) with `STOPSIGNAL SIGTERM` for clean PID 1 shutdown.

3. **Coordinated Lockstep Publishing & Standalone Tarball Gate**:
   - Publish all 8 Cairn packages in lockstep (synchronized with `create-cairn` template ranges) with `publishConfig.access: "public"`, `license`, and `repository` metadata.
   - Local verification uses `pnpm pack`, standalone SPA + SSR scaffold verification (without workspace symlinks), and `npm publish --access public --dry-run` (without `--provenance`).
   - Provenance-enabled publication (`npm publish --provenance --access public`) runs only in a manual/tag-triggered GitHub Actions OIDC release workflow (`id-token: write`), never in ordinary CI.

## Consequences

- **Positive**: Cross-platform CI parity, reproducible container startup/shutdown, and verified standalone npm tarballs without premature per-package versioning complexity.
- **Negative / Risks**: Lockstep releases bump all 8 packages together even when only one package changes.
