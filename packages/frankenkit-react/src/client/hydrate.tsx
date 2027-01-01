import { FrankenKitError } from '@frankenkit/core';
import {
  FrankenKitRouter,
  createRouter,
  type FrankenKitDataResponse,
  type RouteManifest,
  type RouteModuleRegistry,
  type Router,
} from '@frankenkit/router';
import { StrictMode, type ReactElement } from 'react';
import { hydrateRoot, type HydrationOptions, type Root } from 'react-dom/client';
import {
  FRANKENKIT_HYDRATION_DATA_ID,
  parseHydrationData,
  type FrankenKitHydrationData,
} from '../shared/hydration-data.js';

/**
 * Props for `<FrankenKitClientApp />`.
 */
export interface FrankenKitClientAppProps {
  readonly router: Router;
}

/**
 * Client root component wrapping `<FrankenKitRouter />` for SSR hydration.
 */
export function FrankenKitClientApp({ router }: FrankenKitClientAppProps): ReactElement {
  return <FrankenKitRouter router={router} />;
}

/**
 * Options for `hydrateFrankenKit()`.
 */
export interface HydrateFrankenKitOptions {
  readonly manifest: RouteManifest;
  readonly modules: RouteModuleRegistry;
  readonly container?: Element | Document | null | undefined;
  readonly dataScriptId?: string | undefined;
  readonly strictMode?: boolean | undefined;
  readonly hydrationOptions?: HydrationOptions | undefined;
  readonly dataLoading?: boolean | undefined;
  readonly fetchData?:
    ((targetUrl: string, signal: AbortSignal) => Promise<FrankenKitDataResponse>) | undefined;
}

function readDocumentHydrationData(scriptId: string): FrankenKitHydrationData {
  if (typeof document === 'undefined') {
    throw new FrankenKitError('hydrateFrankenKit() requires a browser DOM environment.', {
      code: 'FRANKENKIT_HYDRATION_ENV_ERROR',
      statusCode: 500,
    });
  }
  const scriptEl = document.getElementById(scriptId);
  if (!scriptEl || scriptEl.textContent.length === 0) {
    throw new FrankenKitError(`Missing FrankenKit hydration data element "#${scriptId}".`, {
      code: 'FRANKENKIT_HYDRATION_DATA_MISSING',
      statusCode: 500,
    });
  }
  return parseHydrationData(scriptEl.textContent);
}

function toPreloadError(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }
  const message = typeof error === 'string' ? error : 'Failed to preload initial route modules.';
  return new FrankenKitError(message, {
    code: 'FRANKENKIT_HYDRATION_PRELOAD_ERROR',
    statusCode: 500,
  });
}

function waitForInitialRoutePreload(router: Router, initialLoadError: unknown): Promise<void> {
  const initial = router.getSnapshot();
  if (initial.loadError !== undefined && initial.loadError !== initialLoadError) {
    return Promise.reject(toPreloadError(initial.loadError));
  }
  if (!initial.isNavigating) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const unsubscribe = router.subscribe(() => {
      const snap = router.getSnapshot();
      if (snap.loadError !== undefined && snap.loadError !== initialLoadError) {
        unsubscribe();
        reject(toPreloadError(snap.loadError));
        return;
      }
      if (!snap.isNavigating) {
        unsubscribe();
        resolve();
      }
    });
  });
}

/**
 * Reads `#__FRANKENKIT_DATA__`, preloads matched route/layout modules, and hydrates via `hydrateRoot()`.
 */
export async function hydrateFrankenKit(options: HydrateFrankenKitOptions): Promise<Root> {
  const data = readDocumentHydrationData(options.dataScriptId ?? FRANKENKIT_HYDRATION_DATA_ID);
  const container = options.container ?? document.getElementById('root');

  if (!container) {
    throw new FrankenKitError('Hydration container element "#root" was not found.', {
      code: 'FRANKENKIT_HYDRATION_CONTAINER_MISSING',
      statusCode: 500,
    });
  }

  const browserPathAndSearch =
    typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}`
      : undefined;

  const initialLoadError =
    data.error !== undefined
      ? new FrankenKitError(data.error.message, {
          code: 'FRANKENKIT_SSR_ERROR',
          statusCode: data.error.statusCode,
        })
      : undefined;

  const router = createRouter({
    manifest: options.manifest,
    modules: options.modules,
    ...(browserPathAndSearch === data.initialUrl ? {} : { initialUrl: data.initialUrl }),
    base: data.base,
    ...(data.loaderData !== undefined ? { initialLoaderData: data.loaderData } : {}),
    ...(data.search !== undefined ? { initialSearch: data.search } : {}),
    ...(data.actionData !== undefined ? { initialActionData: data.actionData } : {}),
    ...(data.notFound === true ? { initialNotFound: true } : {}),
    ...(data.notFoundRouteId ? { initialNotFoundId: data.notFoundRouteId } : {}),
    ...(initialLoadError !== undefined ? { initialLoadError } : {}),
    dataLoading: options.dataLoading ?? true,
    ...(options.fetchData !== undefined ? { fetchData: options.fetchData } : {}),
  });

  try {
    await waitForInitialRoutePreload(router, initialLoadError);
  } catch (error: unknown) {
    router.dispose();
    throw error;
  }

  const app = <FrankenKitClientApp router={router} />;
  const tree = options.strictMode === false ? app : <StrictMode>{app}</StrictMode>;
  return hydrateRoot(container, tree, options.hydrationOptions);
}
