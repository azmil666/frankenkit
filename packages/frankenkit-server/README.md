# @frankenkit/server

Web Fetch `Request`/`Response` server runtime, `AsyncLocalStorage` `RequestContext`, CSRF protection, body size limiting, middleware execution, and `redirect()` helpers for FrankenKit.

## Role

Used directly by SSR applications (for `redirect()` and `getRequestContext()` in server loaders, actions, API routes, and middleware) and internally by `@frankenkit/node`, `@frankenkit/react`, and `@frankenkit/vite`.

## Installation

```bash
npm install @frankenkit/server
```

## Usage

```ts
import { redirect } from '@frankenkit/server';

export async function action() {
  return redirect('/thanks', 303);
}
```

## Documentation

- [FrankenKit Repository](https://github.com/azmil666/frankenkit)
- [SSR & Middleware Guide](https://github.com/azmilmohammed/frankenkit/blob/main/docs/ssr.md)

## License

MIT
