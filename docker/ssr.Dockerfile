# syntax=docker/dockerfile:1

FROM node:22-slim AS builder

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

WORKDIR /workspace

# Copy workspace manifests first for deterministic dependency caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY packages/frankenkit-cli/package.json packages/frankenkit-cli/package.json
COPY packages/frankenkit-cli/bin packages/frankenkit-cli/bin
COPY packages/frankenkit-core/package.json packages/frankenkit-core/package.json
COPY packages/frankenkit-node/package.json packages/frankenkit-node/package.json
COPY packages/frankenkit-react/package.json packages/frankenkit-react/package.json
COPY packages/frankenkit-router/package.json packages/frankenkit-router/package.json
COPY packages/frankenkit-server/package.json packages/frankenkit-server/package.json
COPY packages/frankenkit-vite/package.json packages/frankenkit-vite/package.json
COPY packages/create-frankenkit/package.json packages/create-frankenkit/package.json
COPY examples/basic/package.json examples/basic/package.json
COPY examples/ssr/package.json examples/ssr/package.json
COPY apps/website/package.json apps/website/package.json

RUN pnpm install --frozen-lockfile

# Copy source and build packages + SSR example
COPY scripts scripts
COPY packages packages
COPY examples/ssr examples/ssr

RUN pnpm build && pnpm --filter frankenkit-example-ssr build

# Deploy SSR example (production deps: @frankenkit/core, @frankenkit/react, @frankenkit/router, @frankenkit/server, react, react-dom)
# and @frankenkit/cli (production deps: @frankenkit/*, vite) into separate pruned directories.
RUN pnpm --filter frankenkit-example-ssr deploy --prod --legacy /app && \
    pnpm --filter @frankenkit/cli deploy --prod --legacy /opt/frankenkit-cli && \
    test -f /opt/frankenkit-cli/bin/frankenkit.js

FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

COPY --from=builder /app /app
COPY --from=builder /opt/frankenkit-cli /opt/frankenkit-cli

EXPOSE 3000
STOPSIGNAL SIGTERM

CMD ["node", "/opt/frankenkit-cli/bin/frankenkit.js", "start"]
