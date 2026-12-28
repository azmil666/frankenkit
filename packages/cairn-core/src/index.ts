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
 * User-facing Cairn configuration options.
 */
export interface CairnConfig {
  /** Directory containing route files, relative to project root. */
  readonly routesDir?: string;
  /** Output directory for production builds. */
  readonly outDir?: string;
  /** Development server configuration. */
  readonly server?: CairnServerConfig;
}

/**
 * Normalized Cairn server configuration with defaults applied.
 */
export interface ResolvedCairnServerConfig {
  readonly host: string;
  readonly port: number;
}

/**
 * Normalized Cairn configuration with defaults applied.
 */
export interface ResolvedCairnConfig {
  readonly routesDir: string;
  readonly outDir: string;
  readonly server: ResolvedCairnServerConfig;
}

const DEFAULT_ROUTES_DIR = 'app/routes';
const DEFAULT_OUT_DIR = 'dist';
const DEFAULT_HOST = 'localhost';
const DEFAULT_PORT = 3000;

const ALLOWED_TOP_LEVEL_KEYS = new Set(['routesDir', 'outDir', 'server']);
const ALLOWED_SERVER_KEYS = new Set(['host', 'port']);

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

  return {
    ...(routesDir !== undefined ? { routesDir } : {}),
    ...(outDir !== undefined ? { outDir } : {}),
    ...(server !== undefined ? { server } : {}),
  };
}

/**
 * Resolves user-supplied configuration against Cairn defaults.
 */
export function resolveConfig(config?: CairnConfig): ResolvedCairnConfig {
  return {
    routesDir: config?.routesDir ?? DEFAULT_ROUTES_DIR,
    outDir: config?.outDir ?? DEFAULT_OUT_DIR,
    server: {
      host: config?.server?.host ?? DEFAULT_HOST,
      port: config?.server?.port ?? DEFAULT_PORT,
    },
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
