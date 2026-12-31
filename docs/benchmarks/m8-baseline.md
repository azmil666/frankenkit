# Cairn M8 Performance Baseline

> **Environment Notice**: Performance timing, throughput, and memory figures are hardware- and OS-specific informational measurements collected sequentially on a single machine. They should not be interpreted as universal framework rankings.

- **Generated At**: 2026-12-31T14:46:46.502Z
- **Mode**: full
- **OS / Arch**: darwin 25.6.0 (arm64)
- **CPU**: Apple M3 (8 cores)
- **Runtime**: Node `25.3.0`, zlib `1.3.1-470d3a2`, brotli `1.1.0`

## Framework Versions

- `cairn`: `0.1.0`
- `@react-router/dev`: `7.18.8`
- `@react-router/node`: `7.18.8`
- `@react-router/serve`: `7.18.8`
- `@tanstack/react-router`: `^1.167.0`
- `@tanstack/react-start`: `1.170.3`
- `@vitejs/plugin-react`: `6.4.0`
- `isbot`: `^5.1.22`
- `react`: `19.3.1`
- `react-dom`: `19.3.1`
- `react-router`: `7.18.8`
- `vite`: `8.4.6`

## Results Summary

| Framework                     | Dev Cold p50 (ms) | Dev Warm p50 (ms) | HMR Total p50 (ms) | Build Cold p50 (ms) | Build Warm p50 (ms) | SSR RPS p50 | SSR p95 Latency (ms) | Unique Client JS+CSS (gzip B) |
| ----------------------------- | ----------------: | ----------------: | -----------------: | ------------------: | ------------------: | ----------: | -------------------: | ----------------------------: |
| Cairn (ssr: true)             |            295.27 |            259.89 |             100.38 |              352.96 |              371.34 |        6485 |                 4.74 |                         77716 |
| React Router v7 (Vite SSR)    |            409.93 |            404.95 |             105.32 |              421.35 |              420.45 |      5018.4 |                 4.99 |                        109873 |
| TanStack Start (Vite)         |            518.28 |             526.5 |             104.51 |              547.74 |              497.28 |     6759.87 |                  4.6 |                        114163 |
| Minimal Vite 8 + React 19 SSR |            153.52 |            156.24 |             106.57 |              263.11 |              253.73 |    20177.07 |                 1.67 |                         68421 |

## Parity Differences & Methodology Notes

- **Cairn (ssr: true)**: Uses Cairn M8.2 in-memory Rolldown diagnostics for bundle payload.
- **React Router v7 (Vite SSR)**: Standard React Router v7 framework mode with Vite SSR.
- **TanStack Start (Vite)**: Uses createServerFn POST RPC rather than native HTML form POST to /contact; served in production via a minimal Node HTTP adapter wrapping dist/server/server.js fetch().
- **Minimal Vite 8 + React 19 SSR**: Minimal Vite 8 + React 19 renderToPipeableStream baseline without file-based router abstraction.
