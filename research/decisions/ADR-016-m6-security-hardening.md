# ADR-016: M6.5 Security Hardening — CSRF, Proxy Origins, Body Limits & Error Sanitization

- **Status**: Accepted (Implemented in M6.5.1–M6.5.4)
- **Date**: 2026-12-29
- **Baseline**: Commit `dab3bca` (`main`), M6.1–M6.4 complete.
- **Related**: `m6-route-data-and-mutations-specification.md`, `ADR-012-m6-route-data-and-mutations.md`, `ADR-014-m6-actions-and-mutations.md`, `ADR-015-m6-form-and-revalidation-semantics.md`.

---

## 1. Context & Threat Model

M6.4 introduced server-executed route `action` mutations (`POST`, `PUT`, `PATCH`, `DELETE`) across both native HTML `<Form>` submissions and the `${base}__cairn/data` transport, with streaming request bodies in `@cairn/node` and `@cairn/vite` (`dev-ssr.ts`). While M6.4 established a baseline (`credentials: 'same-origin'` and same-origin `url` query validation on `__cairn/data`), three critical security surfaces remain open before production use:

1. **Cross-Site Request Forgery (CSRF)**: Native `<form method="post">` and cross-origin `fetch()` / XHR submissions can target any route action or `__cairn/data` endpoint with ambient cookies unless the server validates request origin and Fetch Metadata headers.
2. **Unbounded Request Body DoS**: Both `@cairn/node` and `dev-ssr.ts` stream bodies via `Readable.toWeb(req)` without a byte ceiling. A malicious client sending a multi-gigabyte `multipart/form-data`, `application/json`, or chunked stream can exhaust server memory when `request.formData()` / `request.json()` / `request.text()` buffers the payload.
3. **Production Error Information Leakage**: Unexpected `500` errors in `@cairn/server` (`__cairn/data` JSON and plain-text 500 fallback) and `@cairn/react/server` (`ServerErrorFallback`) currently expose raw `error.message`, which can leak internal filesystem paths, database errors, or secrets in production.

---

## 2. Approved Decisions

### Decision 1: Reverse-Proxy Origin Resolution & `trustProxy`

Cairn supports **both** an explicit configured application origin and an opt-in trusted-proxy mode:

1. **Precedence**:
   - **Explicit `security.origin`** (highest precedence): When configured, `security.origin` defines the effective application origin for both request URL construction and CSRF comparison, overriding `Host`, `X-Forwarded-Host`, and `X-Forwarded-Proto`.
   - **Opt-in `security.trustProxy: true`** (when `security.origin` is unset): Derives the effective origin from `X-Forwarded-Proto` and `X-Forwarded-Host`, falling back per-component to socket encryption (`req.socket.encrypted ? 'https' : 'http'`) and `req.headers.host` when the corresponding forwarded header is absent.
   - **Default (`trustProxy: false`, `origin: undefined`)**: Forwarded headers (`X-Forwarded-Host`, `X-Forwarded-Proto`, `Forwarded`) are **never** trusted or read. Effective origin is derived strictly from `req.socket.encrypted ? 'https' : 'http'` and `req.headers.host` (defaulting host to `'localhost'` only if `Host` is absent).

2. **Why `trustProxy: boolean` Is Sufficient**:
   - Cairn's current `@cairn/node` and `@cairn/vite` adapters only derive `scheme` and `host` for effective-origin matching; they do not perform `X-Forwarded-For` client-IP hop counting or IP-based rate limiting. A boolean `trustProxy` (default `false`) avoids premature hop-list complexity while enforcing fail-closed behavior by default.
   - **Deployment Requirement**: When `trustProxy: true`, the edge reverse proxy (e.g. Render, Cloudflare, nginx, Caddy) **must strip or overwrite** any client-supplied `X-Forwarded-Proto` and `X-Forwarded-Host` headers before forwarding requests to Cairn.

3. **HTTPS Termination & Malformed/Conflicting Forwarded Headers**:
   - Behind an HTTPS-terminating reverse proxy, `req.socket.encrypted` is `false` on the Node server while the browser sends `Origin: https://app.example.com`. Either `security.origin: 'https://app.example.com'` or `security.trustProxy: true` (with `X-Forwarded-Proto: https` and `X-Forwarded-Host: app.example.com`) resolves the effective origin to `https://app.example.com` so same-origin mutations succeed.
   - **Validation of Forwarded Headers (when `trustProxy: true` and `security.origin` is unset)**:
     - Multi-value or comma-separated `X-Forwarded-Proto` / `X-Forwarded-Host` headers are normalized only if all entries are identical; **conflicting values** (e.g. `X-Forwarded-Proto: https, http` or `X-Forwarded-Host: a.com, b.com`) are rejected with **`400 Bad Request`**.
     - `X-Forwarded-Proto` values other than `http` or `https` (case-insensitive) are rejected with **`400 Bad Request`**.
     - `X-Forwarded-Host` values containing whitespace, paths (`/`), backslashes (`\`), userinfo (`@`), or invalid ports are rejected with **`400 Bad Request`**.

---

### Decision 2: Strict Fail-Closed CSRF Policy & Allowlist Semantics

CSRF protection is **enabled by default** (`security.csrf.enabled: true`) and **fails closed** on all mutation methods (`POST`, `PUT`, `PATCH`, `DELETE`). `GET` and `HEAD` requests are **exempt**.

#### Enforcement Boundary
- CSRF validation runs **once** at the top-level `createCairnHandler()` boundary in `@cairn/server`, covering both native document mutations and enhanced `${base}__cairn/data` mutations uniformly.

#### Exact Origin Comparison
- Origins are compared using normalized `scheme + '//' + hostname + effectivePort` (`new URL(value).origin`), where default ports (`:80` for `http:`, `:443` for `https:`) are normalized away.
- An `Origin` header is valid only if it uses `http:` or `https:`, has no credentials, no path (other than empty), no query string, and no fragment. `Origin: null` and malformed values are rejected with **`403 Forbidden`**.

#### Complete CSRF Decision Matrix

| # | `Sec-Fetch-Site` | `Origin` | `Referer` | `allowedOrigins` Match | Result |
|---|---|---|---|---|---|
| 1 | `same-origin` | Matches `effectiveOrigin` | Any | N/A | **Allow** |
| 2 | `same-origin` | Absent | Matches `effectiveOrigin` or absent | N/A | **Allow** |
| 3 | `same-origin` | Cross-origin (even if allowlisted) or malformed | Any | Any | **Reject `403`** (contradictory) |
| 4 | `same-origin` | Absent | Cross-origin or malformed | Any | **Reject `403`** (contradictory) |
| 5 | `same-site` | Any | Any | **Not** in `allowedOrigins` | **Reject `403`** (blocks sibling-subdomain CSRF) |
| 6 | `same-site` | Cross-origin (`!== effectiveOrigin`) | Any | In `allowedOrigins` | **Allow** |
| 7 | `same-site` | Matches `effectiveOrigin` | Any | Any | **Reject `403`** (contradictory) |
| 8 | `cross-site` | Cross-origin (`!== effectiveOrigin`) | Any | In `allowedOrigins` | **Allow** |
| 9 | `cross-site` | Matches `effectiveOrigin` | Any | Any | **Reject `403`** (contradictory) |
| 10 | `cross-site` | Absent or not in `allowedOrigins` | Any | No | **Reject `403`** |
| 11 | `none` | Any | Any | Any | **Reject `403`** |
| 12 | Unknown / malformed / conflicting | Any | Any | Any | **Reject `403`** |
| 13 | Absent | Matches `effectiveOrigin` | Any | N/A | **Allow** |
| 14 | Absent | Cross-origin (`!== effectiveOrigin`) | Any | In `allowedOrigins` | **Allow** |
| 15 | Absent | Cross-origin (`!== effectiveOrigin`) | Any | Not in `allowedOrigins` | **Reject `403`** |
| 16 | Absent | Malformed or `null` | Any | Any | **Reject `403`** |
| 17 | Absent | Absent | Matches `effectiveOrigin` | N/A | **Allow** |
| 18 | Absent | Absent | Cross-origin or malformed | Any | **Reject `403`** |
| 19 | Absent | Absent | Absent | Any | **Reject `403`** |

#### Allowlist Semantics
- `security.csrf.allowedOrigins` defaults to `[]`.
- An allowlisted origin **never** overrides malformed headers, `Origin: null`, `Sec-Fetch-Site: none`, unknown `Sec-Fetch-Site` values, or contradictory signals (e.g., `Sec-Fetch-Site: same-origin` paired with a cross-origin `Origin`, or `Sec-Fetch-Site: cross-site` paired with `effectiveOrigin`).
- Allowlist matching requires an explicit, valid `Origin` header; `Referer` fallback only permits `effectiveOrigin`.
- Disabling CSRF (`security.csrf.enabled: false`) is an explicit opt-out intended only for controlled non-browser or local testing scenarios and carries high security risk in browser-facing deployments.

---

### Decision 3: Streaming Request-Body Size Limits (`maxBodyBytes`) & Safe `413` Lifecycle

- **Default**: `1_048_576` bytes (1 MiB), configurable globally via `CairnConfig.security.maxBodyBytes` and overridable at runtime via `StartNodeServerOptions` / `CreateCairnHandlerOptions`.
- **Scope**: Applies to all `POST`, `PUT`, `PATCH`, and `DELETE` requests (native document mutations and `__cairn/data` mutations) across `application/x-www-form-urlencoded`, `multipart/form-data`, `application/json`, and `text/plain`. `GET` and `HEAD` are exempt.
- **Content-Length Pre-Flight**:
  - Node's HTTP parser (`llhttp`) rejects syntactically malformed or conflicting `Content-Length` headers (non-numeric, differing duplicates, or `Content-Length` combined with `Transfer-Encoding: chunked`) with `400` before Cairn's request listener runs.
  - Cairn validates parsed `Content-Length`: negative or non-integer values return `400`, and `contentLength > maxBodyBytes` immediately returns **`413 Payload Too Large`** before reading the body stream.
- **Streaming Byte-Count Enforcement**:
  - For chunked requests, absent `Content-Length`, or under-reported `Content-Length`, the adapter (`@cairn/node` and `@cairn/vite` `dev-ssr.ts`) wraps the incoming stream in a byte-counting limiter before `Readable.toWeb()` / `Request` construction, and `@cairn/server` applies a defensive stream-limit check for direct Web Fetch callers that bypass the Node adapter.
  - **No Double-Counting**: Adapters mark or pass pre-bounded requests (or share a single enforcement guard) so bytes are counted once per chunk without double-buffering.
- **Safe `413` Node Response Lifecycle (No Premature `req.destroy()`)**:
  - Calling `req.destroy()` immediately upon exceeding `maxBodyBytes` tears down the underlying TCP socket before `ServerResponse` can flush the `413` response, causing client `ECONNRESET` errors.
  - Instead, when `bytesRead > maxBodyBytes`:
    1. Stop consuming further chunks from `req` (`req.pause()` in Node; cancel/stop reader).
    2. Error the wrapped body stream with `CairnError('Payload Too Large', { code: 'CAIRN_PAYLOAD_TOO_LARGE', statusCode: 413 })`.
    3. `@cairn/server` catches `CAIRN_PAYLOAD_TOO_LARGE` and returns **`413 Payload Too Large`** (JSON `{ __cairnError: true, message: 'Payload Too Large', status: 413 }` on `__cairn/data`, or plain-text/HTML `413` on native submissions) with `Connection: close`.
    4. `sendFetchResponse()` / `dev-ssr.ts` writes and ends the `413` response cleanly while the socket is still writable; `Connection: close` ensures the server closes the connection after `res.end()` without draining unbounded trailing payload bytes.
    5. Client disconnects (`res.once('close')` when `!res.writableFinished`) abort `controller.signal` and release listeners in `finally`.

---

### Decision 4: Production Error Sanitization & Explicit Runtime-Mode Contract

- **Explicit Runtime-Mode Contract (No Scattered `NODE_ENV` Checks)**:
  - `CairnServerBuild` carries an explicit `mode?: 'development' | 'production'` field.
  - `@cairn/vite` populates `mode` from Vite's resolved build/dev mode (`'development'` in `dev-ssr.ts`, `'production'` or Vite's resolved mode in `virtual:cairn/server-entry`).
  - `createCairnHandler(build, options)` accepts `options?.mode` as a runtime override and **defaults to `'production'` when `mode` is omitted** (fail-safe default).
  - `ServerRenderInput` carries `isProduction: boolean` (derived from the resolved handler mode) so `@cairn/react/server` (`ServerErrorFallback`) enforces identical sanitization without reading `process.env.NODE_ENV`.
- **Sanitization Rules**:
  - **Development (`mode === 'development'`)**: Retains diagnostic `error.message` in `ServerErrorFallback`, plain-text `500` responses, and `__cairn/data` `{ __cairnError: true, message, status }` (while still omitting `stack` from JSON error descriptors).
  - **Production (`mode === 'production'`)**:
    - **All `5xx` responses** (including unexpected `Error`s, loader/action exceptions, SSR shell errors, and explicitly thrown `CairnError` with `statusCode >= 500`) redact client-visible messages to **`"Internal Server Error"`** across HTML (`ServerErrorFallback`), plain-text `500`, and `__cairn/data` JSON. Stack traces, filesystem paths, and internal exception details are never serialized into HTML, `#__CAIRN_DATA__`, or JSON.
    - **Intentional `4xx` responses** (`Response.json(..., { status: 400 | 422 })`, `redirect()`, `403`, `404`, `405`, `413`, and `CairnError` with `400 <= statusCode < 500`) preserve controllable user-facing messages and validation payloads.
    - **Server-side diagnostics**: Full error objects (`stack`, `cause`, internal details) remain server-side via `onError` / server logging.

---

## 3. Canonical Security Configuration Contract

### Public TypeScript Shape (`@cairn/core`)

```ts
export interface CairnCsrfConfig {
  /** Enable CSRF origin/fetch-metadata validation on mutation requests. Defaults to `true`. */
  readonly enabled?: boolean;
  /** Explicit cross-origin HTTP(S) origins permitted to submit mutations. Defaults to `[]`. */
  readonly allowedOrigins?: readonly string[];
}

export interface CairnSecurityConfig {
  /** Maximum request body size in bytes for mutations. Defaults to `1_048_576` (1 MiB). */
  readonly maxBodyBytes?: number;
  /** CSRF protection settings. */
  readonly csrf?: CairnCsrfConfig;
  /** Explicit public application HTTP(S) origin (takes precedence over proxy headers). */
  readonly origin?: string;
  /** Trust `X-Forwarded-Proto` and `X-Forwarded-Host` from a reverse proxy. Defaults to `false`. */
  readonly trustProxy?: boolean;
}
```

Added to `CairnConfig` as `readonly security?: CairnSecurityConfig`.

### Defaults & Validation Rules

| Option | Default | Validation Rule |
|---|---|---|
| `security.maxBodyBytes` | `1_048_576` | Must be a finite positive safe integer (`Number.isSafeInteger(v) && v > 0`). Zero, negative, `NaN`, `Infinity`, and floats throw `CAIRN_INVALID_CONFIG`. |
| `security.csrf.enabled` | `true` | Must be boolean. `false` disables CSRF checks (documented security opt-out). |
| `security.csrf.allowedOrigins` | `[]` | Array of valid `http:`/`https:` origin strings with no credentials, path, query, or fragment. Normalized via `new URL(s).origin` and deduplicated. |
| `security.origin` | `undefined` | Valid `http:`/`https:` origin string with no credentials, path, query, or fragment. Normalized via `new URL(s).origin`. |
| `security.trustProxy` | `false` | Must be boolean. |

### Layer Precedence
`StartNodeServerOptions.security` / `CreateCairnHandlerOptions.security` (runtime override) > `CairnServerBuild.security` (from `cairn.config.ts`) > defaults.

---

## 4. Compatibility Implications & Non-Goals

- **Native & Enhanced `<Form>`**: Browsers send `Origin` and `Sec-Fetch-Site: same-origin` on same-origin mutations; both work seamlessly.
- **Direct Fetch / Node Tests**: Node `fetch()` calls do not automatically send `Origin` or `Sec-Fetch-Site`. Existing mutation tests in Vitest that bypass a browser must supply realistic `Origin` (or `Sec-Fetch-Site: same-origin`) headers rather than weakening CSRF enforcement.
- **Reverse-Proxy Deployments**: Production deployments behind HTTPS-terminating proxies (e.g. Render, Cloudflare, nginx) must configure `security.origin` or `security.trustProxy: true`.
- **Deferred / Non-Goals (M7+)**: `X-Forwarded-For` IP parsing / rate limiting, CSRF double-submit tokens (not needed with Fetch Metadata + `Origin` + `SameSite` cookies), security response headers (`CSP`, `HSTS`, `X-Frame-Options`), and `route.ts` API webhook bypasses.

---

## 5. Implementation Sequence (M6.5.1–M6.5.4)

- **M6.5.1** _(Completed)_: Security architecture, configuration contract, `ADR-016`, and specification alignment.
- **M6.5.2** _(Completed)_: CSRF enforcement in `@cairn/server` and effective-origin / `trustProxy` resolution in `@cairn/node` and `@cairn/vite` (`dev-ssr.ts`), plus `CairnConfig.security` validation in `@cairn/core`.
- **M6.5.3** _(Completed)_: Streaming `maxBodyBytes` enforcement (`413` safe lifecycle) across `@cairn/node`, `@cairn/vite` (`dev-ssr.ts`), `@cairn/server`, and `@cairn/router` error surfacing.
- **M6.5.4** _(Completed)_: Production error sanitization (`mode` contract across `@cairn/vite`, `@cairn/server`, `@cairn/react`) and Playwright E2E security regression suite (`e2e/security.spec.ts`).
