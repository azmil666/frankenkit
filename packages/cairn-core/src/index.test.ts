import { describe, expect, it } from 'vitest';
import { CairnError, defineConfig, invariant, resolveConfig } from './index.js';

describe('@cairn/core', () => {
  it('returns config unchanged from defineConfig', () => {
    const config = { routesDir: 'src/routes', outDir: 'build' };
    expect(defineConfig(config)).toEqual(config);
  });

  it('applies defaults in resolveConfig', () => {
    expect(resolveConfig()).toEqual({
      routesDir: 'app/routes',
      outDir: 'dist',
    });
    expect(resolveConfig({ routesDir: 'src/pages' })).toEqual({
      routesDir: 'src/pages',
      outDir: 'dist',
    });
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
