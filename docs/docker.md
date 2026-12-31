# Cairn M8.5 — Docker SSR Deployment Guide

Cairn provides a multi-stage production Docker configuration for SSR applications (`docker/ssr.Dockerfile`) targeting `examples/ssr` with `@cairn/node` (`cairn start`).

## Prerequisites

- Docker Engine (`>= 24`) with BuildKit enabled.
- Repository root as the Docker build context (`.`), filtered by `.dockerignore`.

## Image Architecture (`docker/ssr.Dockerfile`)

- **Builder stage (`node:22-slim`)**:
  - Enables Corepack, installs frozen workspace dependencies (`pnpm install --frozen-lockfile`), builds all `@cairn/*` packages (`pnpm build`), and builds `examples/ssr` (`pnpm --filter cairn-example-ssr build`).
  - Deploys `cairn-example-ssr` into `/app` (`pnpm --filter cairn-example-ssr deploy --prod --legacy /app`), preserving the example's `package.json`, `cairn.config.ts`, `dist/`, and production dependencies (`@cairn/core`, `@cairn/react`, `@cairn/router`, `@cairn/server`, `react`, `react-dom`).
  - Deploys `@cairn/cli` separately into `/opt/cairn-cli` (`pnpm --filter @cairn/cli deploy --prod --legacy /opt/cairn-cli`) so the CLI resolves its own runtime dependencies (`@cairn/*`, `vite`) independently of `/app`.
- **Runner stage (`node:22-slim`)**: Copies `/app` and `/opt/cairn-cli` into a clean runtime image with `WORKDIR /app`.
- **Runtime environment**:
  - `NODE_ENV=production`
  - `HOST=0.0.0.0` (required so `@cairn/node` accepts connections from outside the container, overriding its `127.0.0.1` default)
  - `PORT=3000` (`EXPOSE 3000`)
- **Signal handling**: Uses `STOPSIGNAL SIGTERM` and exec-form `CMD ["node", "/opt/cairn-cli/bin/cairn.js", "start"]` so PID 1 receives `SIGTERM` directly and runs `@cairn/node`'s graceful shutdown (`shutdownTimeoutMs: 5000`).

## Commands

```bash
# Build the production SSR image from the repository root
docker build -f docker/ssr.Dockerfile -t cairn-ssr-example .

# Run the container
docker run -d --name cairn-ssr -p 127.0.0.1:3000:3000 cairn-ssr-example

# Verify SSR HTML, static assets, and 404 handling
curl -i http://127.0.0.1:3000/
curl -i http://127.0.0.1:3000/users/42
curl -i http://127.0.0.1:3000/missing-route

# Graceful shutdown (sends SIGTERM to PID 1)
docker stop -t 10 cairn-ssr
docker rm cairn-ssr

# Automated end-to-end Docker image inspection, HTTP, asset, and SIGTERM verification
node docker/verify.mjs
```

## Verification & Known Limitations

- `docker/verify.mjs` validates image metadata (`Config.Cmd`, `Config.Env`, `Config.StopSignal`), startup logs (`http://0.0.0.0:3000/`), SSR HTML (`/` and `/users/42`), static JS/CSS assets, `404` handling, `/app` hygiene (no `.env`), and `docker stop -t 10` (`exitCode === 0`).
- Because `examples/ssr` has no artificially delayed route, `docker/verify.mjs` does not hold an in-flight streaming request open across `SIGTERM`; in-flight stream draining during `close()` is covered by `@cairn/node` unit tests (`packages/cairn-node/src/index.test.ts`).
- When deploying behind a container ingress or TLS-terminating reverse proxy, configure `security.trustProxy: true` or `security.origin` in `cairn.config.ts` (see `docs/ssr.md`).
- In environments without a running Docker daemon, `node docker/verify.mjs` must be run on a host with Docker active or via the `docker` job in `.github/workflows/ci.yml`.
