# FrankenKit SSR Example

Standalone example demonstrating opt-in Server-Side Rendering (`ssr: true`), nested layout + dynamic route parameters, custom 404 boundary, client hydration (`hydrateFrankenKit`), and `frankenkit/client-only` / `frankenkit/server-only` boundaries.

## Commands

From the monorepo root (or inside `examples/ssr`):

```bash
pnpm --filter frankenkit-example-ssr dev        # Start SSR dev server (Vite RunnableDevEnvironment)
pnpm --filter frankenkit-example-ssr typegen    # Generate .frankenkit/types/
pnpm --filter frankenkit-example-ssr typecheck  # Run tsc --noEmit
pnpm --filter frankenkit-example-ssr build      # typegen + typecheck + frankenkit build (dist/client + dist/server)
pnpm --filter frankenkit-example-ssr start      # Start @frankenkit/node production server (frankenkit start)
```
