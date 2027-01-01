# @frankenkit/node

Node.js HTTP production adapter for FrankenKit SSR applications, providing Web Fetch request/response translation, descriptor-hardened static asset serving (with weak `ETag` / `304` and `.map` blocking), and graceful/forced shutdown.

## Role

Used internally by `frankenkit start` (`@frankenkit/cli`) and available directly for custom programmatic Node.js servers or minimal Vite-free production deployments.

## Installation

```bash
npm install @frankenkit/node
```

## Usage

```ts
import { startNodeServer } from '@frankenkit/node';

const server = await startNodeServer({
  root: process.cwd(),
  outDir: 'dist',
  host: '127.0.0.1',
  port: 3000,
  keepAliveTimeoutMs: 65_000,
});

console.log(`Listening at ${server.url}`);
```

## Documentation

- [FrankenKit Repository](https://github.com/azmil666/frankenkit)
- [Docker Deployment Guide](https://github.com/azmilmohammed/frankenkit/blob/main/docs/docker.md)
- [SSR Guide](https://github.com/azmilmohammed/frankenkit/blob/main/docs/ssr.md)

## License

MIT
