import { describe, expect, it } from 'vitest';
import { CairnError, defineConfig, invariant, resolveConfig, validateConfig } from './index.js';

describe('@cairn/core', () => {
  it('returns config unchanged from defineConfig', () => {
    const config = { routesDir: 'src/routes', outDir: 'build' };
    expect(defineConfig(config)).toEqual(config);
  });

  it('applies defaults in resolveConfig', () => {
    expect(resolveConfig()).toEqual({
      routesDir: 'app/routes',
      outDir: 'dist',
      base: '/',
      ssr: false,
      server: {
        host: 'localhost',
        port: 3000,
      },
      build: {
        sourcemap: false,
        minify: true,
        emptyOutDir: undefined,
        manifest: false,
      },
    });
    expect(
      resolveConfig({
        routesDir: 'src/pages',
        base: '/app/',
        ssr: true,
        server: { port: 4000 },
        build: { sourcemap: 'hidden', manifest: true },
      }),
    ).toEqual({
      routesDir: 'src/pages',
      outDir: 'dist',
      base: '/app/',
      ssr: true,
      server: {
        host: 'localhost',
        port: 4000,
      },
      build: {
        sourcemap: 'hidden',
        minify: true,
        emptyOutDir: undefined,
        manifest: true,
      },
    });
  });

  it('validates valid and invalid configurations', () => {
    expect(
      validateConfig({
        routesDir: 'app/routes',
        base: '/docs/',
        ssr: true,
        server: { host: '0.0.0.0', port: 3001 },
        build: { sourcemap: true, minify: false, emptyOutDir: false, manifest: true },
      }),
    ).toEqual({
      routesDir: 'app/routes',
      base: '/docs/',
      ssr: true,
      server: { host: '0.0.0.0', port: 3001 },
      build: { sourcemap: true, minify: false, emptyOutDir: false, manifest: true },
    });

    expect(() => validateConfig(null)).toThrow('expected a plain object');
    expect(() => validateConfig([])).toThrow('expected a plain object');
    expect(() => validateConfig({ unknownKey: true })).toThrow('unknown option "unknownKey"');
    expect(() => validateConfig({ routesDir: '' })).toThrow(
      '"routesDir" must be a non-empty string',
    );
    expect(() => validateConfig({ outDir: 123 })).toThrow('"outDir" must be a non-empty string');
    expect(() => validateConfig({ base: '' })).toThrow('"base" must be a non-empty string');
    expect(() => validateConfig({ ssr: 'true' })).toThrow('"ssr" must be a boolean');
    expect(() => validateConfig({ server: { port: 70000 } })).toThrow(
      '"server.port" must be an integer between 1 and 65535',
    );
    expect(() => validateConfig({ server: { extra: 1 } })).toThrow('unknown option "server.extra"');
    expect(() => validateConfig({ build: 'invalid' })).toThrow('"build" must be an object');
    expect(() => validateConfig({ build: { unknown: true } })).toThrow(
      'unknown option "build.unknown"',
    );
    expect(() => validateConfig({ build: { sourcemap: 'yes' } })).toThrow(
      '"build.sourcemap" must be a boolean, "inline", or "hidden"',
    );
    expect(() => validateConfig({ build: { minify: 'no' } })).toThrow(
      '"build.minify" must be a boolean',
    );
    expect(() => validateConfig({ build: { emptyOutDir: 1 } })).toThrow(
      '"build.emptyOutDir" must be a boolean',
    );
    expect(() => validateConfig({ build: { manifest: 'true' } })).toThrow(
      '"build.manifest" must be a boolean',
    );
  });

  it('constructs CairnError with defaults and custom fields', () => {
    const err = new CairnError('Not found', { code: 'NOT_FOUND', statusCode: 404 });
    expect(err.name).toBe('CairnError');
    expect(err.message).toBe('Not found');
    expect(err.code).toBe('NOT_FOUND');
    expect(err.statusCode).toBe(404);
  });

  it('throws CairnError when invariant fails', () => {
    expect(() => {
      invariant(true, 'ok');
    }).not.toThrow();

    expect(() => {
      invariant(false, 'broken invariant');
    }).toThrow(CairnError);
  });
});
