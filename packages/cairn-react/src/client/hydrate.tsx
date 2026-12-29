import { CairnError } from '@cairn/core';
import {
  CairnRouter,
  createRouter,
  type CairnDataResponse,
  type RouteManifest,
  type RouteModuleRegistry,
  type Router,
} from '@cairn/router';
import { StrictMode, type ReactElement } from 'react';
import { hydrateRoot, type HydrationOptions, type Root } from 'react-dom/client';
import {
  CAIRN_HYDRATION_DATA_ID,
  parseHydrationData,
  type CairnHydrationData,
} from '../shared/hydration-data.js';

/**
 * Props for `<CairnClientApp />`.
 */
export interface CairnClientAppProps {
  readonly router: Router;
}

/**
 * Client root component wrapping `<CairnRouter />` for SSR hydration.
 */
export function CairnClientApp({ router }: CairnClientAppProps): ReactElement {
  return <CairnRouter router={router} />;
}

/**
 * Options for `hydrateCairn()`.
 */
export interface HydrateCairnOptions {
  readonly manifest: RouteManifest;
  readonly modules: RouteModuleRegistry;
  readonly container?: Element | Document | null | undefined;
  readonly dataScriptId?: string | undefined;
  readonly strictMode?: boolean | undefined;
  readonly hydrationOptions?: HydrationOptions | undefined;
  readonly dataLoading?: boolean | undefined;
  readonly fetchData?:
    ((targetUrl: string, signal: AbortSignal) => Promise<CairnDataResponse>) | undefined;
}

function readDocumentHydrationData(scriptId: string): CairnHydrationData {
  if (typeof document === 'undefined') {
    throw new CairnError('hydrateCairn() requires a browser DOM environment.', {
      code: 'CAIRN_HYDRATION_ENV_ERROR',
      statusCode: 500,
    });
  }
  const scriptEl = document.getElementById(scriptId);
  if (!scriptEl || scriptEl.textContent.length === 0) {
    throw new CairnError(`Missing Cairn hydration data element "#${scriptId}".`, {
      code: 'CAIRN_HYDRATION_DATA_MISSING',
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
  return new CairnError(message, {
    code: 'CAIRN_HYDRATION_PRELOAD_ERROR',
    statusCode: 500,
  });
}

function waitForInitialRoutePreload(router: Router): Promise<void> {
  const initial = router.getSnapshot();
  if (initial.loadError !== undefined) {
    return Promise.reject(toPreloadError(initial.loadError));
  }
  if (!initial.isNavigating) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const unsubscribe = router.subscribe(() => {
      const snap = router.getSnapshot();
      if (snap.loadError !== undefined) {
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
 * Reads `#__CAIRN_DATA__`, preloads matched route/layout modules, and hydrates via `hydrateRoot()`.
 */
export async function hydrateCairn(options: HydrateCairnOptions): Promise<Root> {
  const data = readDocumentHydrationData(options.dataScriptId ?? CAIRN_HYDRATION_DATA_ID);
  const container = options.container ?? document.getElementById('root');

  if (!container) {
    throw new CairnError('Hydration container element "#root" was not found.', {
      code: 'CAIRN_HYDRATION_CONTAINER_MISSING',
      statusCode: 500,
    });
  }

  const browserUrl =
    typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}${window.location.hash}`
      : undefined;

  const router = createRouter({
    manifest: options.manifest,
    modules: options.modules,
    ...(browserUrl === data.initialUrl ? {} : { initialUrl: data.initialUrl }),
    base: data.base,
    ...(data.loaderData !== undefined ? { initialLoaderData: data.loaderData } : {}),
    ...(data.search !== undefined ? { initialSearch: data.search } : {}),
    ...(data.actionData !== undefined ? { initialActionData: data.actionData } : {}),
    dataLoading: options.dataLoading ?? true,
    ...(options.fetchData !== undefined ? { fetchData: options.fetchData } : {}),
  });

  try {
    await waitForInitialRoutePreload(router);
  } catch (error: unknown) {
    router.dispose();
    throw error;
  }

  const app = <CairnClientApp router={router} />;
  const tree = options.strictMode === false ? app : <StrictMode>{app}</StrictMode>;
  return hydrateRoot(container, tree, options.hydrationOptions);
}
