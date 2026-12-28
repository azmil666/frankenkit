# Package Architecture

## 1. Existing Implementations & Patterns
- **React Router** (`references/react-router/packages/`): Cleanly separates runtime (`react-router`), build/dev tooling (`@react-router/dev`), file-routing (`@react-router/fs-routes`), and runtime adapters (`@react-router/node`, `-express`, `-cloudflare`).
- **TanStack Start** (`references/tanstack-start/packages/`): Separates framework-agnostic core (`start-plugin-core`, `start-server-core`, `start-client-core`, `router-generator`) from React bindings (`react-start`, `react-start-server`, `react-start-client`).
- **Remix v3** (`references/remix/packages/`): Fine-grained single-purpose packages (`fetch-router`, `route-pattern`, `node-fetch-server`, `async-context-middleware`) with explicit subpath `exports`.

## 2. Cairn Package Boundaries & Dependency Graph

Cairn uses a strict **acyclic layered monorepo** (`packages/*`). Every package has explicit `exports`, zero circular dependencies, and clear runtime targets (`browser`, `server`, `isomorphic`, or `node-build`).

```mermaid
flowchart TD
  CLI["@cairn/cli\n(Node CLI)"] --> Vite["@cairn/vite\n(Vite 8 Plugin & Typegen)"]
  CLI --> Node["@cairn/node\n(Node HTTP Adapter)"]

  Vite --> Core["@cairn/core\n(Types, Serializer, Errors)"]
  Vite --> Router["@cairn/router\n(Scanner, Matcher, React Router)"]

  Node --> Server["@cairn/server\n(Fetch Handler, RPC, ALS)"]

  React["@cairn/react\n(SSR, SSG, Hydration Shell)"] --> Router
  React --> Core

  Server --> Router
  Server --> React
  Server --> Core

  Router --> Core
```

### Package Responsibilities

| Package | Runtime Target | Responsibilities | Allowed Dependencies |
| :--- | :--- | :--- | :--- |
| **`@cairn/core`** | Isomorphic | Shared TypeScript types (`RouteModule`, `RouteManifest`, `ServerFn`), error classes (`HttpError`, `RedirectResponse`), structured data serializer, invariant helpers. | Zero runtime deps (or `devalue` if chosen). |
| **`@cairn/router`** | Isomorphic | File-system route scanner (`scanRoutes` — Node/build only subpath `./scanner`), radix/segment URL matcher, `<CairnRouterProvider>`, `<Outlet>`, `<Link>`, `useParams`, `useLoaderData`, `useActionData`. | `@cairn/core`, `react` (peer). |
| **`@cairn/react`** | Client + Server | `./server` (`renderDocumentStream` via `react-dom/server`, `prerenderDocument` via `react-dom/static`), `./client` (`hydrateDocument` via `react-dom/client`), `<Scripts />`, `<Links />`, `<Meta />`. | `@cairn/core`, `@cairn/router`, `react` & `react-dom` (peer). |
| **`@cairn/server`** | Server (Fetch-native) | `createCairnHandler(build)` returning `(req: Request) => Promise<Response>`; `loader`/`action` execution; `defineServerFn` RPC dispatcher; `AsyncLocalStorage` context; CSRF/Origin validation. | `@cairn/core`, `@cairn/router`, `@cairn/react`, `react` (peer). |
| **`@cairn/vite`** | Node (Dev & Build) | `cairn()` Vite 8 plugin; `client` & `ssr` `environments` config; `builder.buildApp`; virtual modules; AST boundary stripping & `defineServerFn` 3-way transform; `.cairn/types/` generator. | `@cairn/core`, `@cairn/router`, `vite` (`^8.x` peer), AST parser (`@babel/core` or `oxc-parser` + `magic-string`). |
| **`@cairn/node`** | Node.js (`>=22`) | `createNodeServer` / `createNodeHandler` bridging `node:http` `IncomingMessage`/`ServerResponse` to Web `Request`/`Response` + static asset serving with immutable cache headers. | `@cairn/server`, `@remix-run/node-fetch-server` (or thin built-in bridge). |
| **`@cairn/cli`** | Node.js (`>=22`) | `cairn dev`, `cairn build`, `cairn start`, `cairn typegen` using `node:util` `parseArgs`. | `@cairn/vite`, `@cairn/node`, `vite` (peer). |
| **`create-cairn`** | Node.js (`>=22`) | Zero-bloat project scaffolding CLI. | Minimal (`node:fs`, `node:path`). |

## 3. TypeScript Declaration Generation & `exports` Strategy

### Reusable Technologies
- TypeScript `5.8+` (`composite: true`, `declaration: true`, `declarationMap: true`, `isolatedDeclarations: true`).
- Node `package.json` `exports` with conditional conditions (`types`, `import`, `browser`, `node`, `default`).

### Recommended Architecture
1. **Strict `tsconfig.base.json`**:
   - `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"strict": true`, `"isolatedDeclarations": true`, `"verbatimModuleSyntax": true`.
2. **Build Pipeline for Cairn Packages**:
   - JS emit: `rolldown` (or `tsdown`) emits clean ESM `.js` bundles per package entrypoint.
   - `.d.ts` emit: `tsc --build` emits `.d.ts` and `.d.ts.map` files directly from TypeScript project references, guaranteeing 100% accurate types and IDE "Go to Definition" across monorepo packages.
3. **Subpath Isolation**:
   - `@cairn/react/server` vs `@cairn/react/client` prevents accidental `react-dom/server` imports in browser bundles.
   - `@cairn/router/scanner` (Node `fs` route scanning) is separated from `@cairn/router` (isomorphic runtime).
   - `cairn/server-only` and `cairn/client-only` are virtual/alias marker modules resolved by `@cairn/vite`.

## 4. Testing Strategy & Known Technical Risks

### Testing Strategy
- **Boundary & Dependency Checks**: Automated script / `publint` + `@arethetypeswrong/cli` in CI to verify every package's `exports`, `types` conditions, and zero circular workspace imports.
- **Unit Tests**: Vitest per package (`@cairn/router` matcher, `@cairn/core` serializer, `@cairn/server` Fetch handler).
- **Integration Tests**: Build `examples/basic` against packed tarballs (`pnpm pack`) to catch missing `files`, broken `exports`, or undeclared dependencies.

### Known Technical Risks
1. **`isolatedDeclarations` Friction**: Contributors must annotate exported function return types; mitigated by IDE diagnostics and lint rules.
2. **Dual-Package / CJS Hazard**: Mitigated by shipping **ESM-only** (`"type": "module"`) across all `@cairn/*` packages, matching Vite 8 (`references/vite/packages/vite/package.json`) and Astro 7 (`references/astro/packages/astro/package.json`).
3. **Peer Dependency Mismatches**: React 19 (`^19.3.0`) and Vite 8 (`^8.x`) must be declared as `peerDependencies` in user-facing packages so apps never bundle duplicate React instances.
