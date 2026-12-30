import { assertJsonSerializable, CairnError, isPlainJsonObject } from '@cairn/core';

/**
 * Element ID used for the serialized SSR hydration payload `<script>` tag.
 */
export const CAIRN_HYDRATION_DATA_ID = '__CAIRN_DATA__';

/**
 * Hydration payload embedded by SSR and consumed by `hydrateCairn()`.
 */
export interface CairnHydrationData {
  readonly initialUrl: string;
  readonly routeId: string | null;
  readonly params: Readonly<Record<string, string>>;
  readonly statusCode: number;
  readonly base: string;
  readonly loaderData?: Readonly<Record<string, unknown>> | undefined;
  readonly search?: unknown;
  readonly actionData?: unknown;
}

const HTML_ESCAPE_RE = /[<>&\u2028\u2029]/g;
const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

function validateHydrationData(raw: unknown): CairnHydrationData {
  if (!isPlainJsonObject(raw)) {
    throw new CairnError('Invalid Cairn hydration payload: expected a plain object.', {
      code: 'CAIRN_SERIALIZATION_ERROR',
      statusCode: 500,
    });
  }

  const { initialUrl, routeId, params, statusCode, base } = raw;

  if (typeof initialUrl !== 'string' || initialUrl.length === 0) {
    throw new CairnError('Invalid Cairn hydration payload: "initialUrl" must be a string.', {
      code: 'CAIRN_SERIALIZATION_ERROR',
      statusCode: 500,
    });
  }

  if (routeId !== null && typeof routeId !== 'string') {
    throw new CairnError('Invalid Cairn hydration payload: "routeId" must be a string or null.', {
      code: 'CAIRN_SERIALIZATION_ERROR',
      statusCode: 500,
    });
  }

  if (typeof statusCode !== 'number' || !Number.isInteger(statusCode)) {
    throw new CairnError('Invalid Cairn hydration payload: "statusCode" must be an integer.', {
      code: 'CAIRN_SERIALIZATION_ERROR',
      statusCode: 500,
    });
  }

  if (typeof base !== 'string' || base.length === 0) {
    throw new CairnError('Invalid Cairn hydration payload: "base" must be a non-empty string.', {
      code: 'CAIRN_SERIALIZATION_ERROR',
      statusCode: 500,
    });
  }

  if (!isPlainJsonObject(params)) {
    throw new CairnError('Invalid Cairn hydration payload: "params" must be a plain object.', {
      code: 'CAIRN_SERIALIZATION_ERROR',
      statusCode: 500,
    });
  }

  const cleanParams: Record<string, string> = {};
  for (const [key, val] of Object.entries(params)) {
    if (typeof val !== 'string') {
      throw new CairnError(`Invalid Cairn hydration payload: param "${key}" must be a string.`, {
        code: 'CAIRN_SERIALIZATION_ERROR',
        statusCode: 500,
      });
    }
    cleanParams[key] = val;
  }

  const seen = new Set<object>();
  let loaderData: Readonly<Record<string, unknown>> | undefined;
  if (raw['loaderData'] !== undefined) {
    if (!isPlainJsonObject(raw['loaderData'])) {
      throw new CairnError(
        'Invalid Cairn hydration payload: "loaderData" must be a plain object.',
        {
          code: 'CAIRN_SERIALIZATION_ERROR',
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

  return {
    initialUrl,
    routeId,
    params: cleanParams,
    statusCode,
    base,
    ...(loaderData !== undefined ? { loaderData } : {}),
    ...(search !== undefined ? { search } : {}),
    ...(actionData !== undefined ? { actionData } : {}),
  };
}

/**
 * Serializes `CairnHydrationData` to JSON with `<`, `>`, `&`, U+2028, and U+2029 safely escaped.
 */
export function serializeHydrationData(data: CairnHydrationData): string {
  const validated = validateHydrationData(data);
  const json = JSON.stringify(validated);
  return json.replace(HTML_ESCAPE_RE, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Parses and validates JSON extracted from `#__CAIRN_DATA__`.
 */
export function parseHydrationData(rawJson: string): CairnHydrationData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CairnError(`Failed to parse Cairn hydration payload: ${message}`, {
      code: 'CAIRN_HYDRATION_DATA_ERROR',
      statusCode: 500,
      cause: error,
    });
  }
  return validateHydrationData(parsed);
}
