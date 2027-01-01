# @frankenkit/core

Core configuration types, validation helpers, security configuration defaults, and error invariants for FrankenKit.

## Role

Used both directly (for `defineConfig()` in `frankenkit.config.ts`) and as a shared foundational dependency across all other `@frankenkit/*` packages.

## Installation

```bash
npm install @frankenkit/core
```

> Note: FrankenKit `0.1.0` packages are pre-beta. See the [repository README](https://github.com/azmil666/frankenkit#readme) for current release status.

## Usage

```ts
import { defineConfig } from '@frankenkit/core';

export default defineConfig({
  routesDir: 'app/routes',
  outDir: 'dist',
  ssr: true,
  security: {
    maxBodyBytes: 1_048_576,
    csrf: { enabled: true },
  },
});
```

## Documentation

- [FrankenKit Repository](https://github.com/azmil666/frankenkit)
- [SSR & Configuration Guide](https://github.com/azmil666/frankenkit/blob/main/docs/ssr.md)

## License

MIT
