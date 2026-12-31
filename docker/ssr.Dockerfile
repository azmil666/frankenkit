# syntax=docker/dockerfile:1

FROM node:22-slim AS builder

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

WORKDIR /workspace

# Copy workspace manifests first for deterministic dependency caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY packages/cairn-cli/package.json packages/cairn-cli/package.json
COPY packages/cairn-cli/bin packages/cairn-cli/bin
COPY packages/cairn-core/package.json packages/cairn-core/package.json
COPY packages/cairn-node/package.json packages/cairn-node/package.json
COPY packages/cairn-react/package.json packages/cairn-react/package.json
COPY packages/cairn-router/package.json packages/cairn-router/package.json
COPY packages/cairn-server/package.json packages/cairn-server/package.json
COPY packages/cairn-vite/package.json packages/cairn-vite/package.json
COPY packages/create-cairn/package.json packages/create-cairn/package.json
COPY examples/basic/package.json examples/basic/package.json
COPY examples/ssr/package.json examples/ssr/package.json

RUN pnpm install --frozen-lockfile

# Copy source and build packages + SSR example
COPY scripts scripts
COPY packages packages
COPY examples/ssr examples/ssr

RUN pnpm build && pnpm --filter cairn-example-ssr build

# Deploy SSR example (production deps: @cairn/core, @cairn/react, @cairn/router, @cairn/server, react, react-dom)
# and @cairn/cli (production deps: @cairn/*, vite) into separate pruned directories.
RUN pnpm --filter cairn-example-ssr deploy --prod --legacy /app && \
    pnpm --filter @cairn/cli deploy --prod --legacy /opt/cairn-cli && \
    test -f /opt/cairn-cli/bin/cairn.js

FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

COPY --from=builder /app /app
COPY --from=builder /opt/cairn-cli /opt/cairn-cli

EXPOSE 3000
STOPSIGNAL SIGTERM

CMD ["node", "/opt/cairn-cli/bin/cairn.js", "start"]
