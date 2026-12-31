# Cairn npm Packaging & Release Guide

This document covers package verification, standalone consumer testing, and the coordinated npm release workflow for Cairn's eight publishable packages.

> [!NOTE]
> Cairn packages (`0.1.0`) are **not yet published** to the public npm registry. Packaging readiness and standalone tarball installation are verified locally and in CI, while actual public publication requires a maintainer-triggered release with npm OIDC trusted publishing configured.

## 1. Publishable Packages (Lockstep `0.1.0`)

All eight packages share one lockstep version (`0.1.0`), `"type": "module"`, `"engines": { "node": ">=22.12.0" }`, `"license": "MIT"`, `"publishConfig": { "access": "public" }`, and matching `repository` metadata for npm provenance:

- `@cairn/core` (`packages/cairn-core`)
- `@cairn/router` (`packages/cairn-router`)
- `@cairn/server` (`packages/cairn-server`)
- `@cairn/react` (`packages/cairn-react`)
- `@cairn/node` (`packages/cairn-node`)
- `@cairn/vite` (`packages/cairn-vite`)
- `@cairn/cli` (`packages/cairn-cli`)
- `create-cairn` (`packages/create-cairn`)

## 2. Packaging & Standalone Consumer Verification

Run the end-to-end packaging and standalone consumer verification script:

```bash
pnpm build
pnpm verify:packages
```

`scripts/verify-packaging.mjs` performs:

1. **Manifest & template validation**: Verifies lockstep versions, ESM metadata, `publishConfig.access`, `repository` URL/directory, and `create-cairn` template ranges (`^0.1.0`).
2. **Tarball packing & inspection**: Runs `pnpm pack` for all 8 packages into a temporary directory, inspects every `.tgz` for `package.json`, `dist/*.js`, `dist/*.d.ts`, `@cairn/cli` `bin/cairn.js` + `dist/bin.js`, `create-cairn` `dist/bin.js`, and `@cairn/vite` `client.d.ts`, and verifies zero `src/`, `*.test.*`, `.tsbuildinfo`, `node_modules/`, or unconverted `workspace:` specifiers.
3. **Standalone SPA consumer**: Extracts the packed `create-cairn` tarball, scaffolds a fresh SPA project in an isolated temp directory, installs dependencies from the 8 `.tgz` tarballs via `pnpm.overrides` (`pnpm install --ignore-workspace`), verifies no monorepo symlinks, and runs `pnpm typegen`, `pnpm typecheck`, and `pnpm build`.
4. **Standalone SSR consumer**: Scaffolds a fresh `--ssr` project from the packed `create-cairn` tarball, installs from tarballs, runs `pnpm typegen`, `pnpm typecheck`, and `pnpm build`, starts `cairn start`, and verifies `GET /` (`200`), static JS/CSS assets (`200`), `GET /about` (`200`), and `GET /non-existent-route` (`404`).

## 3. Release Workflow & OIDC Prerequisites

`.github/workflows/release.yml` handles coordinated publishing and never runs on pull requests or ordinary branch pushes:

- **Triggers**:
  - `workflow_dispatch` with `dry_run` input (defaults to `true`) for pre-release validation.
  - `push.tags` matching `v*` (e.g. `v0.1.0`) for live releases.
- **Runtime & Permissions**: Runs on Node.js 24 LTS (`>= 22.14.0`) with `npm >= 11.5.1` asserted before publishing, minimal `contents: read` and `id-token: write` permissions for GitHub Actions OIDC trusted publishing and `--provenance` attestation, and no long-lived `NPM_TOKEN` secret. Each package is packed with `pnpm pack` (converting `workspace:*` to concrete lockstep versions) and published with `npm publish --provenance --access public`.
- **Initial npm Package Bootstrap (One-Time Prerequisite)**:
  - npmjs.com requires a package name to **already exist** on the registry before a GitHub Actions Trusted Publisher can be attached to it. The automated OIDC `release.yml` workflow cannot bootstrap brand-new package names that have never been published.
  - For the initial `0.1.0` release, an authorized maintainer must perform a deliberate one-time bootstrap publish:
    1. Run `pnpm build && pnpm verify:packages` locally.
    2. Authenticate with npm (interactive maintainer login or short-lived granular publish token) and pack/publish all 8 packages in topological order (`pnpm --dir packages/<dir> pack` -> `npm publish <tgz> --access public`).
    3. On npmjs.com, configure GitHub Actions as a Trusted Publisher (`azmil666/cairn`, workflow `release.yml`) on each of the 8 packages.
    4. All subsequent coordinated releases (`0.1.1+`) run automatically through `release.yml` via OIDC Trusted Publishing with `--provenance` and zero stored npm tokens.
- **Topological publish order**: `@cairn/core` -> `create-cairn` -> `@cairn/router` -> `@cairn/server` -> `@cairn/react` -> `@cairn/node` -> `@cairn/vite` -> `@cairn/cli`.

## 4. Dry-Run Validation

Before tagging a release:

1. Run local checks: `pnpm format:check && pnpm build && pnpm typecheck && pnpm lint && CI=true pnpm test && pnpm verify:packages`.
2. Trigger **Release Packages** (`workflow_dispatch`) in GitHub Actions with `dry_run: true`. This runs the full test suite, `pnpm verify:packages`, packs each package with `pnpm pack`, verifies registry `dist.integrity` against the local SHA-512 digest, and runs `npm publish <tarball> --access public --dry-run` for all 8 packages. Live releases (`dry_run: false` or `v*` tag push) publish the verified tarballs via `npm publish <tarball> --provenance --access public`.

## 5. Partial Publishing Failure Recovery

npm publishing is not an atomic multi-package transaction. If some packages publish and a later package fails:

1. **Identify published vs. unpublished versions**: Check npm for each package in topological order (`npm view <pkg>@<version> version`).
2. **Never reuse or overwrite an already-published version**: npm versions are immutable once published.
3. **Resume safely with remaining packages**:
   - If the failure was transient (network/registry error) and no source or manifest changes are needed, re-run the `release.yml` workflow on the same tag/version. The workflow packs each tarball, compares its local SHA-512 integrity against the registry's `dist.integrity`, skips already-published packages only when the integrity matches, and fails immediately if a version exists with different contents or if the registry query returns a non-`E404` error.
   - If a code or manifest fix is required for any unpublished (or already-published) package, bump **all 8 packages** together to the next lockstep version (e.g. `0.1.1`) and synchronize `packages/create-cairn/src/index.ts`, then tag and release the new version.
4. **Failure visibility**: `set -euo pipefail` stops the release job on any publish error so a partial release is never reported as complete.
