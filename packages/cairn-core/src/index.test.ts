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
      server: {
        host: 'localhost',
        port: 3000,
      },
    });
    expect(resolveConfig({ routesDir: 'src/pages', server: { port: 4000 } })).toEqual({
      routesDir: 'src/pages',
      outDir: 'dist',
      server: {
        host: 'localhost',
        port: 4000,
      },
    });
  });

  it('validates valid and invalid configurations', () => {
    expect(
      validateConfig({ routesDir: 'app/routes', server: { host: '0.0.0.0', port: 3001 } }),
    ).toEqual({
      routesDir: 'app/routes',
      server: { host: '0.0.0.0', port: 3001 },
    });

    expect(() => validateConfig(null)).toThrow('expected a plain object');
    expect(() => validateConfig([])).toThrow('expected a plain object');
    expect(() => validateConfig({ unknownKey: true })).toThrow('unknown option "unknownKey"');
    expect(() => validateConfig({ routesDir: '' })).toThrow(
      '"routesDir" must be a non-empty string',
    );
    expect(() => validateConfig({ outDir: 123 })).toThrow('"outDir" must be a non-empty string');
    expect(() => validateConfig({ server: { port: 70000 } })).toThrow(
      '"server.port" must be an integer between 1 and 65535',
    );
    expect(() => validateConfig({ server: { extra: 1 } })).toThrow('unknown option "server.extra"');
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
