# @frankenkit/vite

Vite 8 integration plugin, development SSR engine, AST-based client route stripping, compile-time client/server boundary enforcement, and bundle diagnostics for FrankenKit.

## Role

Primarily wired automatically via `@frankenkit/cli`, and available directly as a `devDependency` for projects using a custom `vite.config.ts` or referencing `@frankenkit/vite/client` type declarations.

## Installation

```bash
npm install -D @frankenkit/vite vite
```

Requires `vite` `^8.0.0` as a peer dependency.

## Entrypoints

- `@frankenkit/vite` — `frankenkit()` Vite plugin, build, dev server, and diagnostics helpers.
- `@frankenkit/vite/client` — TypeScript ambient declarations for virtual modules (`virtual:frankenkit/routes`).

## Usage

```ts
import { defineConfig } from 'vite';
import { frankenkit } from '@frankenkit/vite';

export default defineConfig({
  plugins: [frankenkit()],
});
```

## Documentation

- [FrankenKit Repository](https://github.com/azmil666/frankenkit)
- [SSR & Build Guide](https://github.com/azmilmohammed/frankenkit/blob/main/docs/ssr.md)

## License

MIT
