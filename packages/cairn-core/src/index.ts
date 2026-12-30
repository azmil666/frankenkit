export const CAIRN_VERSION = '0.1.0';

/**
 * Development server options in `cairn.config.ts`.
 */
export interface CairnServerConfig {
  /** Hostname to bind the development server to. */
  readonly host?: string;
  /** Preferred port for the development server. */
  readonly port?: number;
}

/**
 * Production build options in `cairn.config.ts`.
 */
export interface CairnBuildConfig {
  /** Emit source maps (`true`, `false`, `'inline'`, or `'hidden'`). Defaults to `false`. */
  readonly sourcemap?: boolean | 'inline' | 'hidden';
  /** Minify JS/CSS output. Defaults to `true`. */
  readonly minify?: boolean;
  /**
   * Empty `outDir` before writing build output. Defaults to `undefined`, letting Vite's native
   * behavior apply.
   */
  readonly emptyOutDir?: boolean | undefined;
  /** Emit `.vite/manifest.json` in `outDir`. Defaults to `false`. */
  readonly manifest?: boolean;
}

/**
 * CSRF protection options in `cairn.config.ts`.
 */
export interface CairnCsrfConfig {
  /** Enable CSRF validation on mutation requests (`POST`, `PUT`, `PATCH`, `DELETE`). Defaults to `true`. */
  readonly enabled?: boolean;
  /** Explicit cross-origin HTTP(S) origins allowed to submit mutations. Defaults to `[]`. */
  readonly allowedOrigins?: readonly string[];
}

/**
 * Security options in `cairn.config.ts`.
 */
export interface CairnSecurityConfig {
  /** Maximum request body size in bytes for mutations. Defaults to `1_048_576` (1 MiB). */
  readonly maxBodyBytes?: number | undefined;
  /** CSRF protection configuration. */
  readonly csrf?: CairnCsrfConfig | undefined;
  /** Explicit public application HTTP(S) origin (overrides `Host` and forwarded headers). */
  readonly origin?: string | undefined;
  /** Trust `X-Forwarded-Proto` and `X-Forwarded-Host` from a reverse proxy. Defaults to `false`. */
  readonly trustProxy?: boolean | undefined;
}

/**
 * User-facing Cairn configuration options.
 */
export interface CairnConfig {
  /** Directory containing route files, relative to project root. */
  readonly routesDir?: string;
  /** Output directory for production builds. */
  readonly outDir?: string;
  /** Public base path when served in production. Defaults to `'/'`. */
  readonly base?: string;
  /** Enable Server-Side Rendering (SSR). Defaults to `false`. */
  readonly ssr?: boolean;
  /** Development server configuration. */
  readonly server?: CairnServerConfig;
  /** Production build configuration. */
  readonly build?: CairnBuildConfig;
  /** Security and request-origin configuration. */
  readonly security?: CairnSecurityConfig;
}

/**
 * Normalized Cairn CSRF configuration with defaults applied.
 */
export interface ResolvedCairnCsrfConfig {
  readonly enabled: boolean;
  readonly allowedOrigins: readonly string[];
}

/**
 * Normalized Cairn security configuration with defaults applied.
 */
export interface ResolvedCairnSecurityConfig {
  readonly maxBodyBytes: number;
  readonly csrf: ResolvedCairnCsrfConfig;
  readonly origin: string | undefined;
  readonly trustProxy: boolean;
}

/**
 * Normalized Cairn server configuration with defaults applied.
 */
export interface ResolvedCairnServerConfig {
  readonly host: string;
  readonly port: number;
}

/**
 * Normalized Cairn build configuration with defaults applied.
 */
export interface ResolvedCairnBuildConfig {
  readonly sourcemap: boolean | 'inline' | 'hidden';
  readonly minify: boolean;
  readonly emptyOutDir: boolean | undefined;
  readonly manifest: boolean;
}

/**
 * Normalized Cairn configuration with defaults applied.
 */
export interface ResolvedCairnConfig {
  readonly routesDir: string;
  readonly outDir: string;
  readonly base: string;
  readonly ssr: boolean;
  readonly server: ResolvedCairnServerConfig;
  readonly build: ResolvedCairnBuildConfig;
  readonly security: ResolvedCairnSecurityConfig;
}

const DEFAULT_ROUTES_DIR = 'app/routes';
const DEFAULT_OUT_DIR = 'dist';
const DEFAULT_BASE = '/';
const DEFAULT_SSR = false;
const DEFAULT_HOST = 'localhost';
const DEFAULT_PORT = 3000;
const DEFAULT_BUILD_SOURCEMAP = false;
const DEFAULT_BUILD_MINIFY = true;
const DEFAULT_BUILD_MANIFEST = false;
export const DEFAULT_MAX_BODY_BYTES = 1_048_576;
const DEFAULT_CSRF_ENABLED = true;
const DEFAULT_TRUST_PROXY = false;

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  'routesDir',
  'outDir',
  'base',
  'ssr',
  'server',
  'build',
  'security',
]);
const ALLOWED_SERVER_KEYS = new Set(['host', 'port']);
const ALLOWED_BUILD_KEYS = new Set(['sourcemap', 'minify', 'emptyOutDir', 'manifest']);
const ALLOWED_SECURITY_KEYS = new Set(['maxBodyBytes', 'csrf', 'origin', 'trustProxy']);
const ALLOWED_CSRF_KEYS = new Set(['enabled', 'allowedOrigins']);

const HTTP_ORIGIN_PATTERN = /^https?:\/\/[^/?#@\s\\]+$/i;

interface ParsedUrlLike {
  readonly protocol: string;
  readonly username: string;
  readonly password: string;
  readonly pathname: string;
  readonly origin: string;
}

type UrlConstructor = new (input: string, base?: string) => ParsedUrlLike;

function parseUrl(input: string): ParsedUrlLike {
  const UrlCtor = (globalThis as unknown as { readonly URL: UrlConstructor }).URL;
  return new UrlCtor(input);
}

/**
 * Validates and normalizes an HTTP(S) origin string (`scheme://host[:port]`), rejecting
 * credentials, paths, query strings, fragments, and unsupported schemes.
 */
export function normalizeHttpOrigin(value: string, optionLabel = 'origin'): string {
  const trimmed = value.trim();
  if (!HTTP_ORIGIN_PATTERN.test(trimmed)) {
    throw new CairnError(
      `Invalid Cairn configuration: "${optionLabel}" must be a valid http(s) origin without credentials, path, query, or fragment.`,
      { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
    );
  }
  let parsed: ParsedUrlLike;
  try {
    parsed = parseUrl(trimmed);
  } catch (error: unknown) {
    throw new CairnError(
      `Invalid Cairn configuration: "${optionLabel}" is not a valid URL origin.`,
      { code: 'CAIRN_INVALID_CONFIG', statusCode: 400, cause: error },
    );
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== '/'
  ) {
    throw new CairnError(
      `Invalid Cairn configuration: "${optionLabel}" must use http or https without credentials.`,
      { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
    );
  }
  return parsed.origin;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Identity helper providing type checking and IDE completion for `cairn.config.ts`.
 */
export function defineConfig(config: CairnConfig): CairnConfig {
  return config;
}

/**
 * Validates an untrusted configuration value loaded from `cairn.config.*`.
 */
export function validateConfig(raw: unknown): CairnConfig {
  if (!isPlainObject(raw)) {
    throw new CairnError('Invalid Cairn configuration: expected a plain object export.', {
      code: 'CAIRN_INVALID_CONFIG',
      statusCode: 400,
    });
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      throw new CairnError(`Invalid Cairn configuration: unknown option "${key}".`, {
        code: 'CAIRN_INVALID_CONFIG',
        statusCode: 400,
      });
    }
  }

  const routesDir = raw['routesDir'];
  if (routesDir !== undefined && (typeof routesDir !== 'string' || routesDir.trim().length === 0)) {
    throw new CairnError('Invalid Cairn configuration: "routesDir" must be a non-empty string.', {
      code: 'CAIRN_INVALID_CONFIG',
      statusCode: 400,
    });
  }

  const outDir = raw['outDir'];
  if (outDir !== undefined && (typeof outDir !== 'string' || outDir.trim().length === 0)) {
    throw new CairnError('Invalid Cairn configuration: "outDir" must be a non-empty string.', {
      code: 'CAIRN_INVALID_CONFIG',
      statusCode: 400,
    });
  }

  const base = raw['base'];
  if (base !== undefined && (typeof base !== 'string' || base.trim().length === 0)) {
    throw new CairnError('Invalid Cairn configuration: "base" must be a non-empty string.', {
      code: 'CAIRN_INVALID_CONFIG',
      statusCode: 400,
    });
  }

  const ssr = raw['ssr'];
  if (ssr !== undefined && typeof ssr !== 'boolean') {
    throw new CairnError('Invalid Cairn configuration: "ssr" must be a boolean.', {
      code: 'CAIRN_INVALID_CONFIG',
      statusCode: 400,
    });
  }

  const rawServer = raw['server'];
  let server: CairnServerConfig | undefined;
  if (rawServer !== undefined) {
    if (!isPlainObject(rawServer)) {
      throw new CairnError('Invalid Cairn configuration: "server" must be an object.', {
        code: 'CAIRN_INVALID_CONFIG',
        statusCode: 400,
      });
    }

    for (const key of Object.keys(rawServer)) {
      if (!ALLOWED_SERVER_KEYS.has(key)) {
        throw new CairnError(`Invalid Cairn configuration: unknown option "server.${key}".`, {
          code: 'CAIRN_INVALID_CONFIG',
          statusCode: 400,
        });
      }
    }

    const host = rawServer['host'];
    if (host !== undefined && (typeof host !== 'string' || host.trim().length === 0)) {
      throw new CairnError(
        'Invalid Cairn configuration: "server.host" must be a non-empty string.',
        { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
      );
    }

    const port = rawServer['port'];
    if (
      port !== undefined &&
      (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)
    ) {
      throw new CairnError(
        'Invalid Cairn configuration: "server.port" must be an integer between 1 and 65535.',
        { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
      );
    }

    server = {
      ...(host !== undefined ? { host } : {}),
      ...(port !== undefined ? { port } : {}),
    };
  }

  const rawBuild = raw['build'];
  let build: CairnBuildConfig | undefined;
  if (rawBuild !== undefined) {
    if (!isPlainObject(rawBuild)) {
      throw new CairnError('Invalid Cairn configuration: "build" must be an object.', {
        code: 'CAIRN_INVALID_CONFIG',
        statusCode: 400,
      });
    }

    for (const key of Object.keys(rawBuild)) {
      if (!ALLOWED_BUILD_KEYS.has(key)) {
        throw new CairnError(`Invalid Cairn configuration: unknown option "build.${key}".`, {
          code: 'CAIRN_INVALID_CONFIG',
          statusCode: 400,
        });
      }
    }

    const sourcemap = rawBuild['sourcemap'];
    if (
      sourcemap !== undefined &&
      typeof sourcemap !== 'boolean' &&
      sourcemap !== 'inline' &&
      sourcemap !== 'hidden'
    ) {
      throw new CairnError(
        'Invalid Cairn configuration: "build.sourcemap" must be a boolean, "inline", or "hidden".',
        { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
      );
    }

    const minify = rawBuild['minify'];
    if (minify !== undefined && typeof minify !== 'boolean') {
      throw new CairnError('Invalid Cairn configuration: "build.minify" must be a boolean.', {
        code: 'CAIRN_INVALID_CONFIG',
        statusCode: 400,
      });
    }

    const emptyOutDir = rawBuild['emptyOutDir'];
    if (emptyOutDir !== undefined && typeof emptyOutDir !== 'boolean') {
      throw new CairnError('Invalid Cairn configuration: "build.emptyOutDir" must be a boolean.', {
        code: 'CAIRN_INVALID_CONFIG',
        statusCode: 400,
      });
    }

    const manifest = rawBuild['manifest'];
    if (manifest !== undefined && typeof manifest !== 'boolean') {
      throw new CairnError('Invalid Cairn configuration: "build.manifest" must be a boolean.', {
        code: 'CAIRN_INVALID_CONFIG',
        statusCode: 400,
      });
    }

    build = {
      ...(sourcemap !== undefined ? { sourcemap } : {}),
      ...(minify !== undefined ? { minify } : {}),
      ...(emptyOutDir !== undefined ? { emptyOutDir } : {}),
      ...(manifest !== undefined ? { manifest } : {}),
    };
  }

  const rawSecurity = raw['security'];
  let security: CairnSecurityConfig | undefined;
  if (rawSecurity !== undefined) {
    if (!isPlainObject(rawSecurity)) {
      throw new CairnError('Invalid Cairn configuration: "security" must be an object.', {
        code: 'CAIRN_INVALID_CONFIG',
        statusCode: 400,
      });
    }

    for (const key of Object.keys(rawSecurity)) {
      if (!ALLOWED_SECURITY_KEYS.has(key)) {
        throw new CairnError(`Invalid Cairn configuration: unknown option "security.${key}".`, {
          code: 'CAIRN_INVALID_CONFIG',
          statusCode: 400,
        });
      }
    }

    const maxBodyBytes = rawSecurity['maxBodyBytes'];
    if (
      maxBodyBytes !== undefined &&
      (typeof maxBodyBytes !== 'number' || !Number.isSafeInteger(maxBodyBytes) || maxBodyBytes <= 0)
    ) {
      throw new CairnError(
        'Invalid Cairn configuration: "security.maxBodyBytes" must be a positive safe integer.',
        { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
      );
    }

    const rawOrigin = rawSecurity['origin'];
    let origin: string | undefined;
    if (rawOrigin !== undefined) {
      if (typeof rawOrigin !== 'string') {
        throw new CairnError('Invalid Cairn configuration: "security.origin" must be a string.', {
          code: 'CAIRN_INVALID_CONFIG',
          statusCode: 400,
        });
      }
      origin = normalizeHttpOrigin(rawOrigin, 'security.origin');
    }

    const trustProxy = rawSecurity['trustProxy'];
    if (trustProxy !== undefined && typeof trustProxy !== 'boolean') {
      throw new CairnError(
        'Invalid Cairn configuration: "security.trustProxy" must be a boolean.',
        { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
      );
    }

    const rawCsrf = rawSecurity['csrf'];
    let csrf: CairnCsrfConfig | undefined;
    if (rawCsrf !== undefined) {
      if (!isPlainObject(rawCsrf)) {
        throw new CairnError('Invalid Cairn configuration: "security.csrf" must be an object.', {
          code: 'CAIRN_INVALID_CONFIG',
          statusCode: 400,
        });
      }

      for (const key of Object.keys(rawCsrf)) {
        if (!ALLOWED_CSRF_KEYS.has(key)) {
          throw new CairnError(
            `Invalid Cairn configuration: unknown option "security.csrf.${key}".`,
            { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
          );
        }
      }

      const enabled = rawCsrf['enabled'];
      if (enabled !== undefined && typeof enabled !== 'boolean') {
        throw new CairnError(
          'Invalid Cairn configuration: "security.csrf.enabled" must be a boolean.',
          { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
        );
      }

      const rawAllowedOrigins = rawCsrf['allowedOrigins'];
      let allowedOrigins: readonly string[] | undefined;
      if (rawAllowedOrigins !== undefined) {
        if (!Array.isArray(rawAllowedOrigins)) {
          throw new CairnError(
            'Invalid Cairn configuration: "security.csrf.allowedOrigins" must be an array of origin strings.',
            { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
          );
        }
        const normalizedSet = new Set<string>();
        for (let i = 0; i < rawAllowedOrigins.length; i++) {
          const item: unknown = rawAllowedOrigins[i];
          if (typeof item !== 'string') {
            throw new CairnError(
              `Invalid Cairn configuration: "security.csrf.allowedOrigins[${String(i)}]" must be a string.`,
              { code: 'CAIRN_INVALID_CONFIG', statusCode: 400 },
            );
          }
          normalizedSet.add(
            normalizeHttpOrigin(item, `security.csrf.allowedOrigins[${String(i)}]`),
          );
        }
        allowedOrigins = [...normalizedSet];
      }

      csrf = {
        ...(enabled !== undefined ? { enabled } : {}),
        ...(allowedOrigins !== undefined ? { allowedOrigins } : {}),
      };
    }

    security = {
      ...(maxBodyBytes !== undefined ? { maxBodyBytes } : {}),
      ...(csrf !== undefined ? { csrf } : {}),
      ...(origin !== undefined ? { origin } : {}),
      ...(trustProxy !== undefined ? { trustProxy } : {}),
    };
  }

  return {
    ...(routesDir !== undefined ? { routesDir } : {}),
    ...(outDir !== undefined ? { outDir } : {}),
    ...(base !== undefined ? { base } : {}),
    ...(ssr !== undefined ? { ssr } : {}),
    ...(server !== undefined ? { server } : {}),
    ...(build !== undefined ? { build } : {}),
    ...(security !== undefined ? { security } : {}),
  };
}

/**
 * Resolves and merges security configuration (`override` > `base` > defaults)
 * without mutating caller-owned objects.
 */
export function resolveSecurityConfig(
  base?: CairnSecurityConfig,
  override?: CairnSecurityConfig,
): ResolvedCairnSecurityConfig {
  const mergedInput: CairnSecurityConfig = {
    ...(base ?? {}),
    ...(override ?? {}),
    ...(base?.csrf !== undefined || override?.csrf !== undefined
      ? {
          csrf: {
            ...(base?.csrf ?? {}),
            ...(override?.csrf ?? {}),
          },
        }
      : {}),
  };
  const validated = validateConfig({ security: mergedInput }).security;
  return {
    maxBodyBytes: validated?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    csrf: {
      enabled: validated?.csrf?.enabled ?? DEFAULT_CSRF_ENABLED,
      allowedOrigins: [...(validated?.csrf?.allowedOrigins ?? [])],
    },
    origin: validated?.origin,
    trustProxy: validated?.trustProxy ?? DEFAULT_TRUST_PROXY,
  };
}

function extractHeaderValues(
  raw: string | readonly string[] | undefined,
  headerName: string,
): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const items: readonly string[] = typeof raw === 'string' ? [raw] : raw;
  const unique = new Set<string>();
  for (const item of items) {
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length === 0) {
        throw new CairnError(`Malformed "${headerName}" header.`, {
          code: 'CAIRN_BAD_REQUEST',
          statusCode: 400,
        });
      }
      unique.add(trimmed.toLowerCase());
    }
  }
  if (unique.size === 0) {
    throw new CairnError(`Malformed "${headerName}" header.`, {
      code: 'CAIRN_BAD_REQUEST',
      statusCode: 400,
    });
  }
  if (unique.size > 1) {
    throw new CairnError(`Conflicting "${headerName}" header values.`, {
      code: 'CAIRN_BAD_REQUEST',
      statusCode: 400,
    });
  }
  return [...unique][0];
}

function validateAuthorityHost(rawHost: string, headerName: string): string {
  const trimmed = rawHost.trim();
  if (trimmed.length === 0 || /[/?#@\s\\]/.test(trimmed)) {
    throw new CairnError(`Malformed "${headerName}" header "${rawHost}".`, {
      code: 'CAIRN_BAD_REQUEST',
      statusCode: 400,
    });
  }
  return trimmed;
}

/**
 * Resolves the effective HTTP(S) origin (`scheme://host[:port]`) for an incoming Node/Connect
 * request according to ADR-016 precedence: explicit `security.origin` > `trustProxy` forwarded
 * headers > direct socket encryption and `Host` header.
 */
export function resolveRequestOrigin(input: {
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly encrypted: boolean;
  readonly security?: CairnSecurityConfig | undefined;
}): string {
  const resolved = resolveSecurityConfig(input.security);
  if (resolved.origin !== undefined) {
    return resolved.origin;
  }

  let proto: 'http' | 'https' = input.encrypted ? 'https' : 'http';
  let host: string;

  const rawHostHeader = input.headers['host'];
  if (rawHostHeader === undefined) {
    host = 'localhost';
  } else if (typeof rawHostHeader === 'string') {
    host = validateAuthorityHost(rawHostHeader, 'Host');
  } else {
    const extracted = extractHeaderValues(rawHostHeader, 'Host');
    host = extracted !== undefined ? validateAuthorityHost(extracted, 'Host') : 'localhost';
  }

  if (resolved.trustProxy) {
    const forwardedProto = extractHeaderValues(
      input.headers['x-forwarded-proto'],
      'X-Forwarded-Proto',
    );
    if (forwardedProto !== undefined) {
      if (forwardedProto !== 'http' && forwardedProto !== 'https') {
        throw new CairnError(`Invalid "X-Forwarded-Proto" value "${forwardedProto}".`, {
          code: 'CAIRN_BAD_REQUEST',
          statusCode: 400,
        });
      }
      proto = forwardedProto;
    }

    const forwardedHost = extractHeaderValues(
      input.headers['x-forwarded-host'],
      'X-Forwarded-Host',
    );
    if (forwardedHost !== undefined) {
      host = validateAuthorityHost(forwardedHost, 'X-Forwarded-Host');
    }
  }

  let parsed: ParsedUrlLike;
  try {
    parsed = parseUrl(`${proto}://${host}`);
  } catch (error: unknown) {
    throw new CairnError(`Invalid request origin "${proto}://${host}".`, {
      code: 'CAIRN_BAD_REQUEST',
      statusCode: 400,
      cause: error,
    });
  }
  if (parsed.username !== '' || parsed.password !== '' || parsed.pathname !== '/') {
    throw new CairnError(`Malformed request origin "${proto}://${host}".`, {
      code: 'CAIRN_BAD_REQUEST',
      statusCode: 400,
    });
  }
  return parsed.origin;
}

/**
 * Resolves user-supplied configuration against Cairn defaults.
 */
export function resolveConfig(config?: CairnConfig): ResolvedCairnConfig {
  return {
    routesDir: config?.routesDir ?? DEFAULT_ROUTES_DIR,
    outDir: config?.outDir ?? DEFAULT_OUT_DIR,
    base: config?.base ?? DEFAULT_BASE,
    ssr: config?.ssr ?? DEFAULT_SSR,
    server: {
      host: config?.server?.host ?? DEFAULT_HOST,
      port: config?.server?.port ?? DEFAULT_PORT,
    },
    build: {
      sourcemap: config?.build?.sourcemap ?? DEFAULT_BUILD_SOURCEMAP,
      minify: config?.build?.minify ?? DEFAULT_BUILD_MINIFY,
      emptyOutDir: config?.build?.emptyOutDir,
      manifest: config?.build?.manifest ?? DEFAULT_BUILD_MANIFEST,
    },
    security: resolveSecurityConfig(config?.security),
  };
}

/**
 * Base error class for Cairn framework failures.
 */
export class CairnError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(
    message: string,
    options?: {
      readonly code?: string;
      readonly statusCode?: number;
      readonly cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'CairnError';
    this.code = options?.code ?? 'CAIRN_ERROR';
    this.statusCode = options?.statusCode ?? 500;
  }
}

/**
 * Runtime invariant assertion that narrows `condition` to truthy.
 */
export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new CairnError(message, { code: 'CAIRN_INVARIANT_VIOLATION', statusCode: 500 });
  }
}

/**
 * Returns true if `value` is a plain JSON object (`Object.prototype` or `null` prototype),
 * rejecting arrays and class instances.
 */
export function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * Asserts that `value` contains only JSON-serializable primitives, arrays, and plain objects.
 * Throws `CairnError` (`CAIRN_SERIALIZATION_ERROR`) on functions, symbols, bigints, non-finite
 * numbers, circular references, or class instances.
 */
export function assertJsonSerializable(
  value: unknown,
  fieldPath: string,
  seen: Set<object> = new Set<object>(),
): void {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new CairnError(`Non-serializable number at "${fieldPath}" in Cairn payload.`, {
        code: 'CAIRN_SERIALIZATION_ERROR',
        statusCode: 500,
      });
    }
    return;
  }
  if (typeof value === 'undefined') {
    return;
  }
  if (typeof value !== 'object') {
    throw new CairnError(
      `Non-JSON-serializable ${typeof value} at "${fieldPath}" in Cairn payload.`,
      { code: 'CAIRN_SERIALIZATION_ERROR', statusCode: 500 },
    );
  }
  if (seen.has(value)) {
    throw new CairnError(`Circular reference at "${fieldPath}" in Cairn payload.`, {
      code: 'CAIRN_SERIALIZATION_ERROR',
      statusCode: 500,
    });
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        assertJsonSerializable(value[i], `${fieldPath}[${String(i)}]`, seen);
      }
      return;
    }
    if (!isPlainJsonObject(value)) {
      throw new CairnError(
        `Non-plain object (class instance) at "${fieldPath}" in Cairn payload.`,
        { code: 'CAIRN_SERIALIZATION_ERROR', statusCode: 500 },
      );
    }
    for (const [key, propVal] of Object.entries(value)) {
      assertJsonSerializable(propVal, `${fieldPath}.${key}`, seen);
    }
  } finally {
    seen.delete(value);
  }
}
