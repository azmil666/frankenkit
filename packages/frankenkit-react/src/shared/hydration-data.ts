import { assertJsonSerializable, FrankenKitError, isPlainJsonObject } from '@frankenkit/core';

/**
 * Element ID used for the serialized SSR hydration payload `<script>` tag.
 */
export const FRANKENKIT_HYDRATION_DATA_ID = '__FRANKENKIT_DATA__';

/**
 * Sanitized SSR error state serialized in `#__FRANKENKIT_DATA__`.
 */
export interface FrankenKitHydrationError {
  readonly message: string;
  readonly statusCode: number;
}

/**
 * Hydration payload embedded by SSR and consumed by `hydrateFrankenKit()`.
 */
export interface FrankenKitHydrationData {
  readonly initialUrl: string;
  readonly routeId: string | null;
  readonly params: Readonly<Record<string, string>>;
  readonly statusCode: number;
  readonly base: string;
  readonly loaderData?: Readonly<Record<string, unknown>> | undefined;
  readonly search?: unknown;
  readonly actionData?: unknown;
  readonly notFound?: boolean | undefined;
  readonly notFoundRouteId?: string | null | undefined;
  readonly error?: FrankenKitHydrationError | undefined;
}

const HTML_ESCAPE_RE = /[<>&\u2028\u2029]/g;
const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

function validateHydrationData(raw: unknown): FrankenKitHydrationData {
  if (!isPlainJsonObject(raw)) {
    throw new FrankenKitError('Invalid FrankenKit hydration payload: expected a plain object.', {
      code: 'FRANKENKIT_SERIALIZATION_ERROR',
      statusCode: 500,
    });
  }

  const { initialUrl, routeId, params, statusCode, base } = raw;

  if (typeof initialUrl !== 'string' || initialUrl.length === 0) {
    throw new FrankenKitError(
      'Invalid FrankenKit hydration payload: "initialUrl" must be a string.',
      {
        code: 'FRANKENKIT_SERIALIZATION_ERROR',
        statusCode: 500,
      },
    );
  }

  if (routeId !== null && typeof routeId !== 'string') {
    throw new FrankenKitError(
      'Invalid FrankenKit hydration payload: "routeId" must be a string or null.',
      {
        code: 'FRANKENKIT_SERIALIZATION_ERROR',
        statusCode: 500,
      },
    );
  }

  if (typeof statusCode !== 'number' || !Number.isInteger(statusCode)) {
    throw new FrankenKitError(
      'Invalid FrankenKit hydration payload: "statusCode" must be an integer.',
      {
        code: 'FRANKENKIT_SERIALIZATION_ERROR',
        statusCode: 500,
      },
    );
  }

  if (typeof base !== 'string' || base.length === 0) {
    throw new FrankenKitError(
      'Invalid FrankenKit hydration payload: "base" must be a non-empty string.',
      {
        code: 'FRANKENKIT_SERIALIZATION_ERROR',
        statusCode: 500,
      },
    );
  }

  if (!isPlainJsonObject(params)) {
    throw new FrankenKitError(
      'Invalid FrankenKit hydration payload: "params" must be a plain object.',
      {
        code: 'FRANKENKIT_SERIALIZATION_ERROR',
        statusCode: 500,
      },
    );
  }

  const cleanParams = Object.create(null) as Record<string, string>;
  for (const [key, val] of Object.entries(params)) {
    if (typeof val !== 'string') {
      throw new FrankenKitError(
        `Invalid FrankenKit hydration payload: param "${key}" must be a string.`,
        {
          code: 'FRANKENKIT_SERIALIZATION_ERROR',
          statusCode: 500,
        },
      );
    }
    cleanParams[key] = val;
  }

  const seen = new Set<object>();
  let loaderData: Readonly<Record<string, unknown>> | undefined;
  if (raw['loaderData'] !== undefined) {
    if (!isPlainJsonObject(raw['loaderData'])) {
      throw new FrankenKitError(
        'Invalid FrankenKit hydration payload: "loaderData" must be a plain object.',
        {
          code: 'FRANKENKIT_SERIALIZATION_ERROR',
          statusCode: 500,
        },
      );
    }
    assertJsonSerializable(raw['loaderData'], 'loaderData', seen);
    loaderData = raw['loaderData'];
  }

  let search: unknown;
  if (raw['search'] !== undefined) {
    assertJsonSerializable(raw['search'], 'search', seen);
    search = raw['search'];
  }

  let actionData: unknown;
  if (raw['actionData'] !== undefined) {
    assertJsonSerializable(raw['actionData'], 'actionData', seen);
    actionData = raw['actionData'];
  }

  let notFound: boolean | undefined;
  if (raw['notFound'] !== undefined) {
    if (typeof raw['notFound'] !== 'boolean') {
      throw new FrankenKitError(
        'Invalid FrankenKit hydration payload: "notFound" must be a boolean.',
        {
          code: 'FRANKENKIT_SERIALIZATION_ERROR',
          statusCode: 500,
        },
      );
    }
    notFound = raw['notFound'];
  }

  let notFoundRouteId: string | null | undefined;
  if (raw['notFoundRouteId'] !== undefined) {
    if (raw['notFoundRouteId'] !== null && typeof raw['notFoundRouteId'] !== 'string') {
      throw new FrankenKitError(
        'Invalid FrankenKit hydration payload: "notFoundRouteId" must be a string or null.',
        {
          code: 'FRANKENKIT_SERIALIZATION_ERROR',
          statusCode: 500,
        },
      );
    }
    notFoundRouteId = raw['notFoundRouteId'];
  }

  let error: FrankenKitHydrationError | undefined;
  if (raw['error'] !== undefined) {
    if (!isPlainJsonObject(raw['error'])) {
      throw new FrankenKitError(
        'Invalid FrankenKit hydration payload: "error" must be a plain object.',
        {
          code: 'FRANKENKIT_SERIALIZATION_ERROR',
          statusCode: 500,
        },
      );
    }
    const errMessage = raw['error']['message'];
    const errStatusCode = raw['error']['statusCode'];
    if (typeof errMessage !== 'string') {
      throw new FrankenKitError(
        'Invalid FrankenKit hydration payload: "error.message" must be a string.',
        {
          code: 'FRANKENKIT_SERIALIZATION_ERROR',
          statusCode: 500,
        },
      );
    }
    if (typeof errStatusCode !== 'number' || !Number.isInteger(errStatusCode)) {
      throw new FrankenKitError(
        'Invalid FrankenKit hydration payload: "error.statusCode" must be an integer.',
        {
          code: 'FRANKENKIT_SERIALIZATION_ERROR',
          statusCode: 500,
        },
      );
    }
    error = { message: errMessage, statusCode: errStatusCode };
  }

  return {
    initialUrl,
    routeId,
    params: cleanParams,
    statusCode,
    base,
    ...(loaderData !== undefined ? { loaderData } : {}),
    ...(search !== undefined ? { search } : {}),
    ...(actionData !== undefined ? { actionData } : {}),
    ...(notFound !== undefined ? { notFound } : {}),
    ...(notFoundRouteId !== undefined ? { notFoundRouteId } : {}),
    ...(error !== undefined ? { error } : {}),
  };
}

/**
 * Serializes `FrankenKitHydrationData` to JSON with `<`, `>`, `&`, U+2028, and U+2029 safely escaped.
 */
export function serializeHydrationData(data: FrankenKitHydrationData): string {
  const validated = validateHydrationData(data);
  const json = JSON.stringify(validated);
  return json.replace(HTML_ESCAPE_RE, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Parses and validates JSON extracted from `#__FRANKENKIT_DATA__`.
 */
export function parseHydrationData(rawJson: string): FrankenKitHydrationData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new FrankenKitError(`Failed to parse FrankenKit hydration payload: ${message}`, {
      code: 'FRANKENKIT_HYDRATION_DATA_ERROR',
      statusCode: 500,
      cause: error,
    });
  }
  return validateHydrationData(parsed);
}
