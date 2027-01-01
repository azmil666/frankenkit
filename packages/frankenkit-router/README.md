# @frankenkit/router

File-based routing scanner, specificity URL matcher, out-of-band TypeScript route type generator, and React 19 router runtime for FrankenKit.

## Role

Intended for direct use inside FrankenKit applications (route components, links, forms, and loader/action hooks) and exposes `./scanner` and `./typegen` subpaths used by `@frankenkit/vite` and `@frankenkit/cli`.

## Installation

```bash
npm install @frankenkit/router react
```

Requires `react` `^19.3.0` as a peer dependency.

## Entrypoints

- `@frankenkit/router` — `<FrankenKitRouter>`, `<Link>`, `<Form>`, `<Outlet>`, `href()`, `useLocation()`, `useParams()`, `useSearch()`, `useLoaderData()`, `useRouteLoaderData()`, `useActionData()`, `useNavigation()`, `useSubmit()`, and route/middleware types.
- `@frankenkit/router/scanner` — route directory scanning and manifest construction.
- `@frankenkit/router/typegen` — `generateRouteTypes()` for `.frankenkit/types/` declarations.

## Usage

```tsx
import { Link, useLoaderData } from '@frankenkit/router';
import type { Route } from './+types/[id]';

export function loader({ params }: Route.LoaderArgs) {
  return { userId: params.id };
}

export default function UserPage() {
  const data = useLoaderData<typeof loader>();
  return (
    <section>
      <h1>User {data.userId}</h1>
      <Link to="/">Home</Link>
    </section>
  );
}
```

## Documentation

- [FrankenKit Repository](https://github.com/azmil666/frankenkit)
- [SSR & Routing Guide](https://github.com/azmil666/frankenkit/blob/main/docs/ssr.md)

## License

MIT
