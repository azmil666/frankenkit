# Technology Evaluation

This document evaluates candidate technologies, libraries, and platform APIs for each Cairn subsystem based on direct inspection of `references/`.

## 1. Build & Dev Server Engine

| Candidate | Version / Source | Strengths | Weaknesses / Constraints | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Vite 8 (Environment API + Rolldown)** | `8.5.0-beta.0` (`references/vite/packages/vite`) | Native `DevEnvironment` (`client` + `ssr` isolated `EnvironmentModuleGraph`), `RunnableDevEnvironment` (`createServerModuleRunner`), `createBuilder().buildApp()`, built-in `rolldown` (`~1.6.0`) & `lightningcss`. | Environment API `applyToEnvironment` and `createBuilder` carry `@experimental` JSDoc tags in `8.5.0-beta.0` (`src/node/plugin.ts:248`, `src/node/build.ts:1998`); requires pinning/testing against Vite 8 releases. | **Adopt** as core dev & build engine. |
| **Direct Rolldown + Custom Dev Server** | `rolldown ~1.6.0` | Maximum control over bundling and AST hooks. | Must re-implement HMR protocol, `ModuleGraph`, CSS/asset pipeline, `optimizeDeps`, and SSR module runner. | **Reject** (reinvents Vite). |
| **Turbopack / Rspack** | `references/nextjs/crates/` | Very fast Rust incremental builds. | Tightly coupled to Next.js internals (`next-core`, `next-api`); native NAPI distribution burden. | **Reject** for MVP. |

## 2. React Rendering & Hydration

| Candidate | Version / Source | Strengths | Weaknesses / Constraints | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **React 19 `react-dom/server` + `react-dom/static` + `react-dom/client`** | `19.3.0` (`references/react/packages/react-dom`) | **Stable** APIs: `renderToReadableStream` (Web Streams), `renderToPipeableStream` (Node Streams), `prerender` / `prerenderToNodeStream` (SSG), `resume` / `resumeAndPrerender`, `hydrateRoot`. Multi-runtime `exports` (`node`, `workerd`, `edge-light`, `bun`, `deno`). | No automatic server-component zero-bundle-size split without RSC. | **Adopt** for MVP SSR, streaming, SSG, and hydration. |
| **React Server Components (`react-server-dom-*`)** | `19.3.0` (`references/react/packages/react-server-dom-webpack`) | Zero-JS server components, Flight streaming. | Marked *"intended to be integrated into meta-frameworks"* and requires `--conditions react-server` isolated module graph, custom Flight manifest plugins, and client/server proxy transforms. | **Defer** to post-MVP Phase 4+. |
| **`@vitejs/plugin-react` / `react-refresh`** | `react-refresh 0.19.0` (`references/react/packages/react-refresh`) | Standard React Fast Refresh in Vite dev mode. | Requires Babel or Oxc/SWC fast-refresh transform in client environment only. | **Adopt** (reuse `@vitejs/plugin-react` or Oxc refresh). |

## 3. HTTP / Web Fetch Bridge & Async Context

| Candidate | Version / Source | Strengths | Weaknesses / Constraints | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Web Fetch `Request` / `Response` + `@remix-run/node-fetch-server` pattern** | `references/remix/packages/node-fetch-server` | Zero-overhead bridge between Node `http.IncomingMessage`/`ServerResponse` and Web `Request`/`Response`; supports streaming, `AbortController`, and `FastResponse`. Used by `@react-router/node`. | Node-only; edge runtimes (Cloudflare Workers, Deno, Bun) already speak Fetch natively. | **Adopt** Fetch as core contract; use `@remix-run/node-fetch-server` (or equivalent thin Node adapter) in `@cairn/node`. |
| **`node:async_hooks` `AsyncLocalStorage`** | Built-in Node.js API (used in `references/remix/packages/async-context-middleware`, `references/tanstack-start/packages/start-storage-context`) | Eliminates prop-drilling of request context, headers, cookies, and nonce across loaders/server functions. | Requires runtime support (`nodejs_compat` in Cloudflare Workers); must be encapsulated in `@cairn/server`. | **Adopt** via `@cairn/server` context wrapper. |
| **Express / Fastify / Hono as core** | N/A | Rich plugin ecosystems. | Couples framework core to a specific HTTP framework's middleware/router model. | **Reject** as core; support mounting Cairn's Fetch handler into Express/Hono via adapters. |

## 4. AST Parsing, Code Splitting & Serialization

| Candidate | Source / Usage in References | Strengths | Weaknesses / Constraints | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Rolldown `parseSync` / `oxc-parser` + `magic-string` (or Babel DCE)** | `references/vite` (Oxc/Rolldown), `references/react-router/packages/react-router-dev/vite/remove-exports.ts` (Babel DCE), `references/tanstack-start` (Babel) | Babel + `findReferencedIdentifiers` / `deadCodeElimination` is battle-tested in `react-router-dev` for stripping `loader`/`action` and unused imports. Oxc (`oxc-parser`) is much faster for read-only route export detection. | Babel adds ~1-2ms per route file transform in dev; only needed on route/server-fn files, not `node_modules`. | **Hybrid**: Fast pre-filter (regex/Oxc) + targeted AST transform (Babel or Oxc + `magic-string`) only on matching route/server-fn modules. |
| **Serialization (`devalue` / `seroval` / JSON)** | `references/tanstack-start` uses `seroval` (`toCrossJSONStream`); `references/react-router` uses `turbo-stream`. | `devalue` / `seroval` support `Date`, `Map`, `Set`, `RegExp`, `BigInt`, `undefined`, and streamed promises over JSON. | Plain `JSON.stringify` loses `Date`/`undefined`/`Map`/`Set`; `seroval` has a larger surface area and security considerations if deserializing untrusted input. | **Adopt** a safe structured serializer (e.g., `devalue` or `turbo-stream` style) for loader/SSR hydration payloads; strict JSON + schema validation for untrusted RPC inputs. |

## 5. TypeScript Package Build & Declaration Generation

| Candidate | Strengths | Weaknesses / Constraints | Verdict |
| :--- | :--- | :--- | :--- |
| **`tsc --build` with `composite: true` & `isolatedDeclarations: true`** | Zero external bundler magic for `.d.ts`; fast incremental project references; catches cross-package type errors natively. | Requires explicit return types on exported functions when `isolatedDeclarations` is enabled. | **Adopt** for Cairn's own monorepo `.d.ts` generation (or pair with `tsdown`/`rolldown` for JS emit + `tsc` for `.d.ts`). |
| **`tsup` / `unbuild` / `tsdown`** | Single command for ESM + `.d.ts` bundling. | `.d.ts` bundling can hide broken internal type imports or slow down monorepo builds. | **Optional** for JS bundling; prefer `tsc` for `.d.ts` correctness. |
