# ADR-015: M6.4 `<Form>` Progressive Enhancement & Automatic Revalidation

- **Status**: Accepted (Implemented in M6.4; `<Form navigate={false}>` Deferred Past M6)
- **Date**: 2026-12-29
- **Baseline**: Commit `181e35c` (`main`), M6.1–M6.3 complete.
- **Related**: `m6-route-data-and-mutations-specification.md`, `ADR-014-m6-actions-and-mutations.md`.

---

## Context

Cairn requires a React form submission model that works natively without JavaScript (progressive enhancement), upgrades cleanly to client-side submissions with pending state and TypeScript inference, and keeps route loader data consistent after mutations without introducing a complex client cache.

## Decisions

### 1. Native-First `<Form>` & `useSubmit()` API

- `<Form>` renders a standard `<form method={method} action={resolvedAction} encType={encType}>` so `GET` and `POST` forms work before hydration or with JavaScript disabled.
- When hydrated, `<Form>` intercepts `onSubmit`:
  - `method="get"` serializes form inputs into query parameters and performs a client `router.navigate()` (without calling `action`).
  - `method="post" | "put" | "patch" | "delete"` constructs `new FormData(form, submitter)` (preserving the clicked submit button's `name`/`value`) and submits via `router.submit()`.
- `useSubmit()` provides programmatic submission for `HTMLFormElement`, `FormData`, `URLSearchParams`, or plain objects.
- `useActionData<T>()` reads `snapshot.actionData`; `useNavigation()` exposes `{ state: 'idle' | 'submitting' | 'loading', location, formMethod, formAction }`.
- **Rejected**: Building a custom controlled-input form state/validation library (e.g. React Hook Form / Formik replacement). Native HTML form controls and standard `FormData` remain the primary contract.

### 2. Automatic Active-Tree Loader Revalidation Policy

- **When loaders re-run**:
  1. After any `action` returns an ordinary serializable value (`200`) or an explicit validation-error `Response.json(data, { status: 400 | 422 })`: all active matched layout + leaf loaders re-run in parallel on the server and return `{ actionData, loaderData, search }` (or render SSR HTML on native `POST`).
  2. After any `action` redirects (`3xx`): the browser (native) or client router (enhanced) follows the redirect and executes loaders for the destination route tree.
- **When loaders do NOT re-run**:
  - When `action` returns any other non-OK `Response` (e.g. `401`, `403`, `409`, non-JSON `400`/`422`, `5xx`), returns/throws `404`, or throws an uncaught `Error`: `actionData` is cleared and the router renders `_error.tsx` / `_not-found.tsx` (or returns the error descriptor).
- **Rejected**: Treating all `4xx` responses as validation failures, tag-based cache invalidation, `shouldRevalidate` heuristics, or a manual `useRevalidator()` hook in M6.4.

### 3. Concurrency & Stale Response Protection

- Every `router.submit()` and `router.navigate()` increments `navigationId` and aborts any prior `activeAbortController`.
- **Rules**: (1) Overlapping submissions: newer submission wins and revalidates. (2) Submission followed by navigation: navigation wins and loads destination. (3) Navigation followed by submission: submission wins and revalidates. (4) Aborting a `fetch()` cancels client wait and signals `request.signal`, **but never rolls back an already-committed server mutation**; discarded responses do not trigger extra revalidation.

## Consequences

- Single-round-trip mutation + revalidation on `__cairn/data` avoids waterfall requests after form submissions.
- No extra runtime dependencies or client cache layers are added to `@cairn/router`.
