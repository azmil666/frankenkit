# Contributing to FrankenKit

Thank you for your interest in contributing to FrankenKit. FrankenKit is a pre-1.0 (`0.1.0`) ESM-only React 19 + Vite 8 framework monorepo.

## Prerequisites

- **Node.js:** `>=22.12.0`
- **pnpm:** `>=10.0.0` (the repository specifies `pnpm@10.29.3` in `package.json`)
- **Git:** any recent version

## Getting Started

```bash
git clone https://github.com/azmil666/frankenkit.git
cd frankenkit
pnpm install
pnpm build
```

Run one of the example apps or the website during development:

```bash
pnpm --filter frankenkit-example-basic dev
pnpm --filter frankenkit-example-ssr dev
pnpm --filter frankenkit-website dev
```

## Verification Commands

Run these before opening a pull request:

```bash
pnpm build
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
```

Additional checks for changes affecting routing, SSR, packaging, or compatibility:

```bash
pnpm test:compat
pnpm test:e2e
pnpm bench:budgets
pnpm verify:packages
pnpm verify:npm-consumer
```

To auto-format files with Prettier:

```bash
pnpm format
```

## Repository Structure

| Path                         | Responsibility                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| `packages/frankenkit-core`   | Shared config, manifest, boundary, and serialization types/helpers                               |
| `packages/frankenkit-router` | File-based route scanner, specificity matcher, typegen, and React router runtime                 |
| `packages/frankenkit-server` | Web Fetch request handler, loaders/actions, API routes, middleware, CSRF, and `RequestContext`   |
| `packages/frankenkit-react`  | Streaming SSR renderer, `<Document>` / `<Links>` / `<Scripts>`, and client hydration             |
| `packages/frankenkit-node`   | Hardened Node.js HTTP server adapter and descriptor-based static asset serving                   |
| `packages/frankenkit-vite`   | Vite 8 + Rolldown plugin, `RunnableDevEnvironment` dev SSR, route stripping, and boundary guards |
| `packages/frankenkit-cli`    | `frankenkit` CLI (`dev`, `build`, `start`, `typegen`, `create`)                                  |
| `packages/create-frankenkit` | Standalone SPA/SSR project scaffolder (`create-frankenkit`)                                      |
| `apps/website`               | Documentation and marketing site                                                                 |
| `examples/`                  | Runnable `basic` (SPA) and `ssr` applications                                                    |
| `compat/`                    | Third-party React ecosystem compatibility tests                                                  |
| `e2e/`                       | Playwright end-to-end tests                                                                      |
| `docker/`                    | Container build and SSR verification harness                                                     |
| `docs/`                      | Architecture, engineering, SSR, and roadmap documentation                                        |

## Making Changes

1. Keep pull requests focused on a single concern.
2. Add or update unit, integration, compatibility, or E2E tests alongside behavior changes.
3. Preserve ESM-only exports, TypeScript strictness, and existing package boundaries.
4. Do not modify package versions or lockfiles unless the change requires it.
5. Update relevant documentation in `docs/` when changing public behavior or configuration.

## Reporting Bugs & Proposing Features

- Use the [Bug Report](.github/ISSUE_TEMPLATE/bug_report.yml) template for reproducible defects, including FrankenKit, Node, package manager, and OS versions.
- Use the [Feature Request](.github/ISSUE_TEMPLATE/feature_request.yml) template for proposals, explaining the problem being solved and alternatives considered.
- For security vulnerabilities, see [SECURITY.md](SECURITY.md) instead of opening a public issue.
