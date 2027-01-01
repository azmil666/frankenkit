# create-frankenkit

Project scaffolding CLI for creating new FrankenKit React 19 + Vite 8 + TypeScript applications (SPA or opt-in streaming SSR).

## Role

Intended to be invoked directly via `npm create` / `pnpm create` or as a standalone CLI binary.

## Usage

Create a client-rendered SPA starter:

```bash
npm create frankenkit@latest my-app
```

Create a streaming SSR starter (`ssr: true`):

```bash
npm create frankenkit@latest my-ssr-app -- --ssr
```

> Note: FrankenKit `0.1.0` packages are pre-beta and not yet published to the public npm registry. See the [Publishing Guide](https://github.com/azmil666/frankenkit/blob/main/docs/publishing.md) for local tarball verification.

## Options

- `[directory]` — Target directory name (defaults to `frankenkit-app`).
- `--ssr` — Scaffold an opt-in streaming SSR application.
- `-f, --force` — Allow scaffolding into a non-empty directory.

## Documentation

- [FrankenKit Repository](https://github.com/azmil666/frankenkit)
- [SSR Guide](https://github.com/azmilmohammed/frankenkit/blob/main/docs/ssr.md)

## License

MIT
