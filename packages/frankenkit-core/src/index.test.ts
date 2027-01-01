import { describe, expect, it } from 'vitest';
import {
  FrankenKitError,
  DEFAULT_MAX_BODY_BYTES,
  defineConfig,
  invariant,
  normalizeHttpOrigin,
  resolveConfig,
  resolveRequestOrigin,
  resolveSecurityConfig,
  validateConfig,
} from './index.js';

describe('@frankenkit/core', () => {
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
      security: {
        maxBodyBytes: DEFAULT_MAX_BODY_BYTES,
        csrf: {
          enabled: true,
          allowedOrigins: [],
        },
        origin: undefined,
        trustProxy: false,
      },
    });
    expect(
      resolveConfig({
        routesDir: 'src/pages',
        base: '/app/',
        ssr: true,
        server: { port: 4000 },
        build: { sourcemap: 'hidden', manifest: true },
        security: { maxBodyBytes: 2048, trustProxy: true },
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
      security: {
        maxBodyBytes: 2048,
        csrf: {
          enabled: true,
          allowedOrigins: [],
        },
        origin: undefined,
        trustProxy: true,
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

  it('constructs FrankenKitError with defaults and custom fields', () => {
    const err = new FrankenKitError('Not found', { code: 'NOT_FOUND', statusCode: 404 });
    expect(err.name).toBe('FrankenKitError');
    expect(err.message).toBe('Not found');
    expect(err.code).toBe('NOT_FOUND');
    expect(err.statusCode).toBe(404);
  });

  it('throws FrankenKitError when invariant fails', () => {
    expect(() => {
      invariant(true, 'ok');
    }).not.toThrow();

    expect(() => {
      invariant(false, 'broken invariant');
    }).toThrow(FrankenKitError);
  });

  it('validates, normalizes, deduplicates, and resolves security configuration immutably', () => {
    const rawAllowed = ['HTTPS://Partner.Example:443', 'https://partner.example'];
    const inputConfig = {
      security: {
        maxBodyBytes: 2_097_152,
        origin: 'HTTPS://App.Example:443',
        trustProxy: true,
        csrf: {
          enabled: false,
          allowedOrigins: rawAllowed,
        },
      },
    };
    const validated = validateConfig(inputConfig);
    expect(validated.security).toEqual({
      maxBodyBytes: 2_097_152,
      origin: 'https://app.example',
      trustProxy: true,
      csrf: {
        enabled: false,
        allowedOrigins: ['https://partner.example'],
      },
    });
    // Caller-owned arrays/objects are not mutated
    expect(rawAllowed).toEqual(['HTTPS://Partner.Example:443', 'https://partner.example']);

    // Partial merge + precedence (override > base > defaults)
    const baseSec = { maxBodyBytes: 4096, origin: 'https://base.example', trustProxy: true };
    const overrideSec = { csrf: { allowedOrigins: ['http://localhost:3000'] } };
    const merged = resolveSecurityConfig(baseSec, overrideSec);
    expect(merged).toEqual({
      maxBodyBytes: 4096,
      origin: 'https://base.example',
      trustProxy: true,
      csrf: {
        enabled: true,
        allowedOrigins: ['http://localhost:3000'],
      },
    });

    // Invalid security values
    expect(() => validateConfig({ security: 'bad' })).toThrow('"security" must be an object');
    expect(() => validateConfig({ security: { extra: 1 } })).toThrow(
      'unknown option "security.extra"',
    );
    expect(() => validateConfig({ security: { maxBodyBytes: 0 } })).toThrow(
      'positive safe integer',
    );
    expect(() => validateConfig({ security: { maxBodyBytes: -10 } })).toThrow(
      'positive safe integer',
    );
    expect(() => validateConfig({ security: { maxBodyBytes: 1.5 } })).toThrow(
      'positive safe integer',
    );
    expect(() => validateConfig({ security: { maxBodyBytes: Number.NaN } })).toThrow(
      'positive safe integer',
    );
    expect(() => validateConfig({ security: { trustProxy: 'yes' } })).toThrow(
      '"security.trustProxy" must be a boolean',
    );
    expect(() => validateConfig({ security: { csrf: { enabled: 1 } } })).toThrow(
      '"security.csrf.enabled" must be a boolean',
    );
    expect(() =>
      validateConfig({ security: { csrf: { allowedOrigins: 'https://a.com' } } }),
    ).toThrow('must be an array');

    expect(normalizeHttpOrigin('https://example.com')).toBe('https://example.com');

    // Invalid origins (scheme, credentials, path, backslash, query, fragment)
    for (const badOrigin of [
      'ftp://example.com',
      'https://user:pass@example.com',
      'https://example.com/',
      'https://example.com/path',
      'https://example.com\\evil',
      'https://example.com?a=1',
      'https://example.com#hash',
    ]) {
      expect(() => normalizeHttpOrigin(badOrigin)).toThrow(FrankenKitError);
      expect(() => validateConfig({ security: { origin: badOrigin } })).toThrow(FrankenKitError);
      expect(() => validateConfig({ security: { csrf: { allowedOrigins: [badOrigin] } } })).toThrow(
        FrankenKitError,
      );
    }
  });

  it('resolves request origin according to explicit origin, trustProxy, and direct connection rules', () => {
    // Explicit origin overrides everything
    expect(
      resolveRequestOrigin({
        headers: {
          host: 'internal:3000',
          'x-forwarded-proto': 'http',
          'x-forwarded-host': 'proxy.example',
        },
        encrypted: false,
        security: { origin: 'https://public.example', trustProxy: true },
      }),
    ).toBe('https://public.example');

    // trustProxy: false ignores forwarded headers
    expect(
      resolveRequestOrigin({
        headers: {
          host: 'app.example:3000',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'evil.example',
        },
        encrypted: false,
        security: { trustProxy: false },
      }),
    ).toBe('http://app.example:3000');

    // Direct HTTPS
    expect(
      resolveRequestOrigin({
        headers: { host: 'app.example' },
        encrypted: true,
      }),
    ).toBe('https://app.example');

    // Trusted proxy partial fallback & conflicting/malformed rejection
    expect(
      resolveRequestOrigin({
        headers: { host: 'app.example', 'x-forwarded-proto': 'https' },
        encrypted: false,
        security: { trustProxy: true },
      }),
    ).toBe('https://app.example');

    expect(() =>
      resolveRequestOrigin({
        headers: { host: 'app.example', 'x-forwarded-proto': 'https, http' },
        encrypted: false,
        security: { trustProxy: true },
      }),
    ).toThrow('Conflicting "X-Forwarded-Proto"');

    expect(() =>
      resolveRequestOrigin({
        headers: { host: 'app.example', 'x-forwarded-host': 'a.example, b.example' },
        encrypted: false,
        security: { trustProxy: true },
      }),
    ).toThrow('Conflicting "X-Forwarded-Host"');

    expect(() =>
      resolveRequestOrigin({
        headers: { host: 'app.example', 'x-forwarded-proto': 'ftp' },
        encrypted: false,
        security: { trustProxy: true },
      }),
    ).toThrow('Invalid "X-Forwarded-Proto"');

    expect(() =>
      resolveRequestOrigin({
        headers: { host: 'app.example:99999' },
        encrypted: false,
      }),
    ).toThrow(FrankenKitError);

    expect(() =>
      resolveRequestOrigin({
        headers: { host: 'a.example, b.example' },
        encrypted: false,
      }),
    ).toThrow('Conflicting "Host"');
  });
});
