import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.{ts,tsx}', 'packages/*/test/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', 'references/**'],
    // Cap concurrent Vitest workers in CI so heavy Vite/Rolldown dev-server tests
    // do not starve each other past the 5s default test timeout on 2-vCPU runners.
    maxWorkers: process.env['CI'] ? 2 : undefined,
  },
});
