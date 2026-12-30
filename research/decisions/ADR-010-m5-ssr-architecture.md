# ADR-010: M5 SSR Rendering & Vite Multi-Environment Orchestration

- **Status**: Accepted (Implemented in M5)
- **Date**: 2026-12-28
- **Refines**: `ADR-003-rendering-strategy.md` and `ADR-004-build-system.md` for M5 scoping

## Context

M5 introduces Server-Side Rendering (SSR) and client hydration on top of Cairn's M1–M4 client-side foundation. We must choose:
1. Whether M5 uses React 19's `renderToReadableStream()` or `renderToPipeableStream()`, and whether normal requests stream progressively or await `allReady`.
2. How `@cairn/vite`'s `buildProject()` orchestrates `client` + `ssr` builds while isolating Vite 8 `@experimental` APIs.
3. Which runtime packages are required (`@cairn/server`, `@cairn/react`, `@cairn/node`).

## Decision

1. **Use React 19 `renderToPipeableStream()` internally for Node rendering (bridged via `PassThrough` + `Readable.toWeb()` for the Fetch `Response` contract)**:
   - Follows React's Node.js recommendation for Node stream performance and compression/backpressure compatibility while preserving `@cairn/server`'s Fetch `Request`/`Response` handler API (`createCairnHandler`).
   - Normal requests stream progressively on `onShellReady`; crawler/completed-render requests wait for `onAllReady`; shell errors (`onShellError`) return `500` + `_error.tsx` before headers flush; premature disconnects (`!res.writableFinished` on `close`) invoke `abort()`.
   - **Rejected alternative**: `renderToReadableStream()` directly on Node (avoids `PassThrough`, but foregoes React's recommended Node stream pipeline; remains the target for future non-Node edge adapters).
2. **Isolate Vite 8 Release Candidate Environment APIs & `@experimental` `createBuilder()` inside `@cairn/vite`**:
   - When `ssr: true`, `buildProject()` uses `createBuilder()` (`@experimental`, `client` -> `ssr`) behind its existing public signature, and `startDevServer()` uses `RunnableDevEnvironment` (Vite 8 Environment API — Release Candidate) for dev SSR.
   - **Rejected alternative**: Running two independent `vite.build()` calls and reading `.vite/manifest.json` from disk (duplicates plugin initialization and config resolution; kept as documented fallback if `createBuilder()` changes).
3. **Separate `@cairn/react`, `@cairn/server`, and `@cairn/node`**:
   - Keeps React rendering (`@cairn/react`), Web Fetch request runtime (`@cairn/server`), and `node:http` + static serving (`@cairn/node`) cleanly decoupled for future non-Node adapters.

## Consequences

- **Positive**: Progressive streaming with accurate `200`/`404`/`500` shell status codes, Web-Standards `Request`/`Response` core, and zero leakage of Vite `@experimental` types outside `@cairn/vite`.
- **Negative / Risks**: `createBuilder()` is `@experimental` in Vite `8.4.6`; mitigated by internal `@cairn/vite` wrappers and version-pinned integration tests.
