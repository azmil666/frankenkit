# ADR-003: Rendering Strategy

- **Status**: Accepted (Refined by `ADR-010`; Streaming SSR Implemented in M5, SSG Deferred to M9)
- **Date**: 2026-12-28

## Context
React 19.3.0 provides both stable streaming/static APIs (`react-dom/server`, `react-dom/static`, `react-dom/client`) and internal/meta-framework-only React Server Component packages (`react-server`, `react-server-dom-*`). Cairn must choose an MVP rendering strategy that is reliable and production-ready.

## Decision
1. **Streaming SSR + Client Hydration** as the default for dynamic routes via stable `renderToReadableStream` / `renderToPipeableStream` and `hydrateRoot`.
2. **Per-route SSG / Prerendering** via `export const prerender = true` using stable `prerender()` from `react-dom/static`.
3. **Explicitly defer React Server Components (RSC / Flight)** to post-MVP Phase 5.

## Evidence from References
- `references/react/packages/react-dom/src/server/react-dom-server.node.stable.js` and `ReactDOMFizzStaticNode.js` confirm `renderToReadableStream`, `renderToPipeableStream`, `prerender`, `resume`, and `hydrateRoot` are stable in React `19.3.0`.
- `references/react/packages/react-server-dom-webpack/package.json` explicitly states it is intended for meta-framework integration, not direct use, and requires `--conditions react-server` runtime isolation.

## Consequences
- **Positive**: 100% stable React 19 APIs, simpler mental model (`loader` + `Component`), fast streaming TTFB, and static HTML output for marketing/docs routes.
- **Negative / Risks**: No zero-bundle-size Server Components in MVP; mitigated by keeping route/environment abstractions compatible with a future `rsc` Vite environment.
