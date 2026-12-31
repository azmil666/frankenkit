# FrankenKit M8.4 — Third-Party React Compatibility

FrankenKit's Vite 8 + React 19 streaming SSR and `hydrateFrankenKit()` runtime is verified against a representative isolated compatibility fixture in `compat/`.

## Tested Versions

- **React / React DOM**: `19.3.1`
- **Vite**: `8.4.6`
- **Node.js**: `>=22.12.0` (local verification on `25.3.0`; CI on Node `22` & `24`)
- **`zustand`**: `5.1.1`
- **`@radix-ui/react-dialog`**: `1.3.8`
- **`@tanstack/react-query`**: `5.109.0`
- **`react-hook-form`**: `7.94.0`
- **`lucide-react`**: `0.511.0`
- **`clsx`**: `2.1.1`
- **CSS Modules**: `*.module.css` via Vite 8

## Coverage Summary

- **Development & HMR** (`compat/compat.test.ts`): `startDevServer()` renders SSR HTML with all 7 libraries and reflects live component edits.
- **Production Build** (`compat/compat.test.ts`): `buildProject({ diagnostics: true })` succeeds with CSS Modules emitted and zero duplicate `react` or `react-dom` packages in `attribution.duplicatePackages`.
- **Concurrent SSR Isolation** (`compat/compat.test.ts`): Parallel `createFrankenKitHandler()` requests with distinct `?user=` and `?count=` parameters render isolated TanStack Query prefetches and Zustand initial store values without cross-request leakage.
- **Hydration & Browser Interaction** (`e2e/compat.spec.ts`): Playwright Chromium verifies zero console/hydration errors, hydrated TanStack Query data (`fetchStatus:idle` with no unnecessary refetch), Zustand counter increments, Radix Dialog Portal rendering outside `#root` + `Escape` / `Close` accessibility, React Hook Form validation errors and submission, `lucide-react` SVG rendering, and CSS Module + `clsx` conditional styling.

## Known Limitations

- This is a representative smoke suite, not universal certification of every npm React package.
- Stateful stores (`zustand`) and query caches (`@tanstack/react-query`) must be created per request during SSR (for example via React Context / `useState` initialized from `loader` data) rather than stored in module-level singletons.

## Commands

```bash
# Install isolated fixture dependencies & link local @frankenkit/* packages
pnpm --dir compat install --frozen-lockfile --ignore-workspace
node compat/setup.mjs

# Typegen, typecheck, and production build
pnpm --dir compat typegen
pnpm --dir compat exec tsc --noEmit
pnpm --dir compat build

# Run Vitest compatibility suite (dev, build, concurrent SSR isolation)
pnpm test:compat

# Run Playwright compatibility browser suite
pnpm exec playwright test e2e/compat.spec.ts
```
