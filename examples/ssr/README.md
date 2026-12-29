# Cairn SSR Example

Standalone example demonstrating opt-in Server-Side Rendering (`ssr: true`), nested layout + dynamic route parameters, custom 404 boundary, client hydration (`hydrateCairn`), and `cairn/client-only` / `cairn/server-only` boundaries.

## Commands

From the monorepo root (or inside `examples/ssr`):

```bash
pnpm --filter cairn-example-ssr dev        # Start SSR dev server (Vite RunnableDevEnvironment)
pnpm --filter cairn-example-ssr typegen    # Generate .cairn/types/
pnpm --filter cairn-example-ssr typecheck  # Run tsc --noEmit
pnpm --filter cairn-example-ssr build      # typegen + typecheck + cairn build (dist/client + dist/server)
pnpm --filter cairn-example-ssr start      # Start @cairn/node production server (cairn start)
```
