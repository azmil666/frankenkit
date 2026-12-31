# Cairn M8 — Windows CI & Docker Deployment Specification

- **Status**: Proposed for Milestone 8 (M8)
- **Date**: 2026-12-31
- **Baseline**: Commit `08831b2` (`main`), M0–M7 complete.
- **Related ADRs**: `ADR-020-m8-cross-platform-and-coordinated-publishing.md`, `ADR-018-m7-production-hardening-and-ssr-scaffolding.md`.

---

## 1. Audited Cross-Platform Risks (Windows)

Inspection of the current repository at `08831b2` identifies five concrete Windows portability issues:

1. **POSIX `chmod +x` in root `package.json` (`L10`)**:
   - `build` runs `tsc --build tsconfig.json && chmod +x packages/cairn-cli/dist/bin.js packages/create-cairn/dist/bin.js`, which fails in Windows shells where `chmod` is absent.
   - **Fix**: Replace `chmod +x` with a cross-platform Node script (`node -e` or `scripts/postbuild.mjs`) that skips `chmodSync` on `win32`.
2. **Directory symlinks in tests (`EPERM` on Windows)**:
   - `packages/cairn-cli/src/start.test.ts` (`L142-L150`), `packages/cairn-cli/src/index.test.ts` (`L252`), `packages/cairn-router/src/typegen.test.ts` (`L181, L323, L479`), `packages/create-cairn/src/index.test.ts`, and `packages/cairn-vite/src/dev-ssr.test.ts` (`L36-L49`) call `symlink(target, dest)` without `'junction'`.
   - **Fix**: Pass `process.platform === 'win32' ? 'junction' : 'dir'` for directory symlinks.
3. **Raw filesystem path passed to dynamic `import()`**:
   - `packages/cairn-vite/src/dev-ssr.test.ts` (`L771`) runs `await import(prod.serverEntry ?? '')`. On Windows, `C:\...` throws `ERR_UNSUPPORTED_ESM_URL_SCHEME`.
   - **Fix**: Always convert filesystem paths with `pathToFileURL(filePath).href` before dynamic `import()`.
4. **POSIX `SIGTERM` in `packages/cairn-cli/src/start.test.ts` (`L219`)**:
   - Windows does not deliver POSIX `SIGTERM` to Node signal handlers (`child.kill('SIGTERM')` terminates immediately).
   - **Fix**: Gate POSIX signal delivery assertions to `process.platform !== 'win32'` and verify `server.close()` shutdown on Windows.
5. **Path normalization**:
   - `packages/cairn-router/src/scanner.ts`, `typegen.ts`, and `packages/cairn-vite/src/manifest.ts` already normalize to POSIX `/` for route IDs and virtual modules; verify no `\\` leaks into generated `+types/*` or `virtual:cairn/*` on Windows.

---

## 2. Windows CI Strategy

Extend `.github/workflows/ci.yml`:
- Keep `ubuntu-latest` with Node `[22, 24]`.
- Add `windows-latest` (Node `22`) to the `verify` job (`format:check`, `typecheck`, `build`, `examples` build, `lint`, `pnpm test`).
- Keep `e2e` on `ubuntu-latest` (Node `22`) initially to avoid duplicating Chromium setup time unless Windows E2E is later required.

---

## 3. Minimal Multi-Stage Production Docker Contract

For SSR applications served by `@cairn/node` (`cairn start`):

1. **Multi-stage `Dockerfile` (reference verification fixture, not forced into user scaffolds)**:
   - **Builder stage (`node:22-slim`)**: `corepack enable`, `pnpm install --frozen-lockfile`, `pnpm build` (generating `dist/client/` and `dist/server/index.js`).
   - **Runner stage (`node:22-slim`)**: Copy only `package.json`, production `node_modules` (`pnpm deploy --prod` or pruned workspace deps), `dist/client/`, and `dist/server/index.js`.
2. **Runtime requirements**:
   - **`HOST=0.0.0.0` (`HOST=0.0.0.0 cairn start`)**: `startNodeServer()` in `@cairn/node` defaults `host` to `'127.0.0.1'` (`DEFAULT_HOST`), which is unreachable from outside a container. `cairn start` reads `process.env.HOST`, so the container image MUST set `ENV HOST=0.0.0.0` (or pass `HOST=0.0.0.0 cairn start`) to accept external connections.
   - **`ENV NODE_ENV=production`** and explicit `PORT=3000`.
   - **PID 1 signal forwarding**: Use exec-form `CMD ["node", "node_modules/@cairn/cli/bin/cairn.js", "start"]` (not shell form) with `ENV HOST=0.0.0.0` and `STOPSIGNAL SIGTERM` so `@cairn/node`'s `SIGINT`/`SIGTERM` graceful shutdown executes cleanly.
   - **Proxy configuration**: Document `security.trustProxy: true` or `security.origin` when deployed behind a container ingress/load balancer.
