# @frankenkit/cli

Command-line interface (`frankenkit`) for developing, type-generating, building, scaffolding, and running FrankenKit applications.

## Role

Intended for direct installation as a `devDependency` in FrankenKit projects (or globally/via `npx`).

## Installation

```bash
npm install -D @frankenkit/cli vite
```

Requires `vite` `^8.0.0` as a peer dependency and Node.js `>=22.12.0`.

## Commands

```bash
frankenkit create [dir] [--ssr] [--force]
frankenkit dev [--host <host>] [--port <port>] [--root <dir>]
frankenkit typegen [--root <dir>]
frankenkit build [--root <dir>] [--out-dir <dir>] [--base <path>] [--mode <mode>] [--sourcemap] [--no-minify] [--diagnostics] [--diagnostics-json]
frankenkit start [--host <host>] [--port <port>] [--root <dir>] [--out-dir <dir>]
```

## Documentation

- [FrankenKit Repository](https://github.com/azmilmohammed/frankenkit)
- [Development Workflow](https://github.com/azmilmohammed/frankenkit/blob/main/docs/development-workflow.md)
- [SSR Guide](https://github.com/azmilmohammed/frankenkit/blob/main/docs/ssr.md)

## License

MIT
