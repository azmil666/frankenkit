export const CAIRN_VERSION = '0.1.0';

/**
 * User-facing Cairn configuration options.
 */
export interface CairnConfig {
  /** Directory containing route files, relative to project root. */
  readonly routesDir?: string;
  /** Output directory for production builds. */
  readonly outDir?: string;
}

/**
 * Normalized Cairn configuration with defaults applied.
 */
export interface ResolvedCairnConfig {
  readonly routesDir: string;
  readonly outDir: string;
}

const DEFAULT_ROUTES_DIR = 'app/routes';
const DEFAULT_OUT_DIR = 'dist';

/**
 * Identity helper providing type checking and IDE completion for `cairn.config.ts`.
 */
export function defineConfig(config: CairnConfig): CairnConfig {
  return config;
}

/**
 * Resolves user-supplied configuration against Cairn defaults.
 */
export function resolveConfig(config?: CairnConfig): ResolvedCairnConfig {
  return {
    routesDir: config?.routesDir ?? DEFAULT_ROUTES_DIR,
    outDir: config?.outDir ?? DEFAULT_OUT_DIR,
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
