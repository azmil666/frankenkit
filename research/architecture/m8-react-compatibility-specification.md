# Cairn M8 — Third-Party React Compatibility Specification

- **Status**: Proposed for Milestone 8 (M8)
- **Date**: 2026-12-31
- **Baseline**: Commit `08831b2` (`main`), M0–M7 complete.
- **Related ADRs**: `ADR-003-rendering-strategy.md`, `ADR-011-m5-ssr-compatibility-and-boundaries.md`.

---

## 1. Goals and Non-Goals

### Goals
1. Verify that Cairn's Vite 8 + React 19 (`19.3.x`) + streaming SSR + `hydrateCairn()` runtime interoperates cleanly with representative third-party React libraries without custom compiler hacks.
2. Catch peer-dependency, ESM/CJS interop, Rolldown bundling, SSR render, hydration mismatch, and CSS/portal issues through real Playwright + build smoke tests.

### Non-Goals
- Certifying the entire npm React ecosystem or adding framework-specific adapter packages for individual state/UI libraries.

---

## 2. Representative Candidate Matrix

| Category | Candidate Package | Key Verification Points |
|---|---|---|
| State Management | `zustand` | `useSyncExternalStore` SSR snapshot + client state updates after `hydrateCairn()`. |
| UI Primitives | `@radix-ui/react-dialog` | React 19 peer deps, ESM exports, Portal mounting after hydration without SSR mismatch. |
| Query / Data Client | `@tanstack/react-query` | `QueryClientProvider` in `_layout.tsx` (without leaking state across concurrent SSR requests), client refetch/invalidation. |
| Form Library | `react-hook-form` | Controlled/uncontrolled refs, client-side validation coexisting with native/enhanced `<Form>`. |
| Browser-API-Dependent | `lucide-react` + browser `matchMedia` / `useEffect` guard | Icons render cleanly in SSR; browser-only APIs guarded in `useEffect` or `*.client.*` never crash SSR. |
| Styling / CSS | CSS Modules (`*.module.css`) + `clsx` | Dev SSR FOUC prevention and production `ClientAssetManifest` route CSS injection. |

---

## 3. Smoke Test Contract

For a dedicated compatibility fixture (run via Vitest + Playwright):
1. `pnpm install` resolves React `19.3.x` peer dependencies cleanly (or document any `--legacy-peer-deps` / override required by a candidate).
2. `cairn typegen && tsc --noEmit && cairn build` (`ssr: true`) succeeds with zero boundary errors.
3. SSR HTML (`GET /`) returns `200` with rendered state/icons and **no** server exceptions.
4. Browser `hydrateCairn()` completes with **zero** React hydration warnings or console errors.
5. Interactive client checks pass: `zustand` counter increment, `@radix-ui/react-dialog` open/close portal, `@tanstack/react-query` query resolution, `react-hook-form` validation, and CSS Module computed styles.
6. Concurrent SSR requests do not leak `QueryClient` or store state across requests.
