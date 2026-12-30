# ADR-001: Framework Foundation

- **Status**: Accepted (Implemented in M1–M6)
- **Date**: 2026-12-28

## Context
Cairn needs a foundational runtime contract, bundler/dev-server foundation, and React version target that maximize stability, developer velocity, and deployment portability without reinventing low-level tooling.

## Decision
1. **Vite 8 (`^8.x`)** with the **Environment API** and **Rolldown** as the dev server and production bundler foundation.
2. **React 19 (`^19.3.0`)** using **stable** `react-dom` APIs (`server`, `static`, `client`).
3. **Web Fetch (`Request` / `Response`)** as the universal server runtime contract, with `@cairn/node` bridging `node:http` to Fetch.

## Evidence from References
- Vite `8.5.0-beta.0` (`references/vite/packages/vite/src/node/server/environment.ts`, `build.ts`) provides isolated `DevEnvironment`s (`client`, `ssr`), `RunnableDevEnvironment`, and `createBuilder().buildApp()` backed by `rolldown ~1.6.0`.
- React Router `8.5.5`, TanStack Start `1.170.3`, and Astro `7.5.3` all converge on Vite's Environment API and Web Fetch `Request`/`Response`.
- Remix `3.5.0` (`references/remix/packages/node-fetch-server`) demonstrates a clean, minimal Node-to-Fetch bridge.

## Consequences
- **Positive**: Zero custom bundler, HMR, or CSS pipeline maintenance; portable across Node, Bun, Deno, and Edge runtimes.
- **Negative / Risks**: Vite 8's Environment API (`createBuilder`, `applyToEnvironment`) carries `@experimental` tags in `8.5.0-beta.0` (and `createBuilder` remains `@experimental` in the workspace's `vite@^8.4.6`)—isolated behind `@cairn/vite` internal wrappers.
