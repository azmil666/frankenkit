# Cairn M3 Route Matching & Precedence Design

- **Status**: Proposed for Milestone 3 (M3)
- **Date**: 2026-12-28
- **Related ADRs**: `ADR-002`, `ADR-007`

## 1. Determinism Guarantee

Route discovery and matching must produce **identical results regardless of OS or filesystem enumeration order** (`readdir` order).
`@cairn/router/scanner` sorts all discovered routes deterministically using a pure comparator (`compareRoutes(a, b)`) before emitting the route manifest.

---

## 2. Segment Classification & Precedence Table

Every URL pattern is split into normalized segments. Each segment has a strict precedence rank (higher rank wins):

| Rank | Segment Kind | File Syntax | Example | Matches |
| :--- | :--- | :--- | :--- | :--- |
| **4 (Highest)** | Static | `settings.tsx`, `index.tsx` | `/dashboard/settings` | Exact literal segment |
| **3** | Dynamic | `[id].tsx` | `/users/[userId]` | Any single non-empty segment |
| **2** | Catch-all | `[...slug].tsx` | `/docs/[...slug]` | 1 or more trailing segments |
| **1 (Lowest)** | Fallback | `_not-found.tsx` | `/*` | Unmatched paths within scope |

### Tie-Breaking Rules (`compareRoutes(a, b)`)

When comparing two routes `a` and `b` segment-by-segment from index `0` to `min(a.segments.length, b.segments.length) - 1`:
1. Compare segment rank at index `i`: higher rank (`4 > 3 > 2`) comes first.
2. If both segments are static and differ, sort lexicographically (`a.value.localeCompare(b.value, 'en')`).
3. If all shared prefix segments have equal rank, a route with **more segments** precedes a catch-all route, and an `index` route precedes a sibling catch-all at the same depth.
4. Finally, tie-break deterministically by `route.id` (`localeCompare(..., 'en')`).

### Concrete Precedence Examples

Given `app/routes/` containing:
- `posts/new.tsx` (`/posts/new`)
- `posts/[id].tsx` (`/posts/:id`)
- `posts/[...slug].tsx` (`/posts/*slug`)
- `posts/index.tsx` (`/posts`)

| Incoming URL | Matched Route | Reason |
| :--- | :--- | :--- |
| `/posts` | `posts/index.tsx` | Exact match; `[...slug]` requires 1+ segments |
| `/posts/new` | `posts/new.tsx` | Static (`4`) beats dynamic `[id]` (`3`) |
| `/posts/42` | `posts/[id].tsx` | Dynamic (`3`) beats catch-all `[...slug]` (`2`) |
| `/posts/2026/recap` | `posts/[...slug].tsx` | Multi-segment remainder matched by catch-all |

---

## 3. URL Normalization, Decoding & Edge Cases

### 3.1 Trailing Slashes
- Input pathnames are normalized before matching:
  - `'/'` remains `'/'`.
  - Any other pathname strips trailing slashes (`'/about/'` → `'/about'`, `'/users/42///'` → `'/users/42'`).
- Route patterns are stored normalized without trailing slashes.

### 3.2 Query Strings & URL Fragments
- Matching operates **only on `url.pathname`**.
- Query strings (`?tab=security`) and fragments (`#section-2`) do not affect route matching and are preserved in `Location` state (`pathname`, `search`, `hash`).

### 3.3 URL Decoding & Encoded Characters
- Each raw path segment is decoded via `decodeURIComponent(segment)` during matching:
  - `/users/ada%20lovelace` → `params.userId === 'ada lovelace'`.
  - `/users/a%2Fb` → `params.userId === 'a/b'` (encoded `%2F` stays within a single segment because splitting happens *before* `decodeURIComponent`).
- Malformed percent-encoding (e.g., `/users/%E0%A4%A` throwing `URIError`) is caught safely and treated as non-matching (falling through to `_not-found.tsx`) rather than crashing the router.

### 3.4 Case Sensitivity
- Static route segments are **case-sensitive** (`/About` does not match `about.tsx`), matching POSIX URLs and avoiding ambiguous case-folding collisions.

---

## 4. Scan-Time Conflict & Validation Rules

`@cairn/router/scanner` validates the route tree before emitting manifests or types, throwing an actionable `CairnError` (`CAIRN_ROUTE_CONFLICT` / `CAIRN_INVALID_ROUTE`) naming both conflicting files:

1. **Duplicate Route Patterns**:
   - Example: `(marketing)/about.tsx` and `(public)/about.tsx` both resolve to `/about`.
   - Example: `users/index.tsx` and `users.tsx` both resolve to `/users`.
   - **Action**: Scan error (`CAIRN_ROUTE_CONFLICT`) listing both file paths in deterministic sorted order.
2. **Dynamic Route & Parameter-Name Conflict Rules**:
   - **Allowed** (different complete URL patterns with distinct trees/depths):
     - `users/[id].tsx` (`/users/:id`) and `users/[userId]/posts.tsx` (`/users/:userId/posts`)?
     - Wait: check the two rules carefully:
       - `users/[id].tsx` + `users/[userId]/posts.tsx` is **allowed** because they are different complete URL patterns (`users/[id].tsx` is a leaf at `/users/:id`, while `users/[userId]/posts.tsx` has a different complete URL `/users/:userId/posts`).
       - **Rejected**: `users/[id].tsx` and `users/[userId].tsx` (duplicate URL pattern `/users/:param` with conflicting parameter names).
       - **Rejected**: Inconsistent parameter names for the **same dynamic segment node** in the route tree when files have different descendants—for example:
         - `users/[id]/settings.tsx` and `users/[userId]/posts.tsx` (both share the dynamic segment node `[id]`/`[userId]` under `users/` with different parameter names).
         - `orgs/[orgId]/repos/[repoId].tsx` and `orgs/[org]/repos/[...rest].tsx` (inconsistent parameter name `orgId` vs `org` at the `orgs/` dynamic node).
         - `docs/[...slug].tsx` and `docs/[...path].tsx` (duplicate catch-all node under `docs/` with conflicting parameter names).
   - **Order Independence**: Discovered file paths are sorted lexicographically (`localeCompare(..., 'en')`) *before* validation, ensuring conflict detection and error messages never depend on OS filesystem enumeration order.
3. **Invalid Route Filenames**:
   - Empty brackets `[]`, nested brackets `[[id]]`, malformed catch-all `[...a]/b.tsx` (catch-all must be the terminal segment), or invalid identifier characters (`[user-id].tsx` or `[123].tsx`).
   - **Action**: Scan error (`CAIRN_INVALID_ROUTE`) with exact file path and valid syntax hint.

---

## 5. Matching Algorithm (`matchRoutes`)

1. Parse input into `pathname` (strip query/hash, normalize trailing slash, split on `/`).
2. Iterate over the pre-sorted `RouteManifest` entries (already ordered by `compareRoutes`):
   - Match segment-by-segment; extract `params` with `decodeURIComponent`.
   - First matching route is guaranteed to be the highest-precedence match.
3. Reconstruct the **matched layout chain** from the route's `parentId` links:
   `[rootLayout?, ...nestedLayouts, matchedLeafRoute]`.
4. If no route matches, select the deepest `_not-found.tsx` whose directory prefix matches `pathname` and return its layout chain + not-found flag (`isNotFound: true`).
