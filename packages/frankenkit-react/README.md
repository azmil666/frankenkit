# @frankenkit/react

React 19 streaming SSR rendering and client hydration runtime for FrankenKit.

## Role

Intended for direct use in FrankenKit SSR applications (primarily `hydrateFrankenKit()` in `src/main.tsx`) and used internally during server rendering.

## Installation

```bash
npm install @frankenkit/react react react-dom
```

Requires `react` `^19.3.0` and `react-dom` `^19.3.0` as peer dependencies.

## Entrypoints

- `@frankenkit/react/client` — `hydrateFrankenKit()` for hydrating server-rendered HTML with serialized route state.
- `@frankenkit/react/server` — streaming SSR document and render helpers.

## Usage

```tsx
import { hydrateFrankenKit } from '@frankenkit/react/client';
import routes from 'virtual:frankenkit/routes';

hydrateFrankenKit({
  manifest: routes.manifest,
  modules: routes.modules,
});
```

## Documentation

- [FrankenKit Repository](https://github.com/azmil666/frankenkit)
- [SSR & Hydration Guide](https://github.com/azmilmohammed/frankenkit/blob/main/docs/ssr.md)

## License

MIT
