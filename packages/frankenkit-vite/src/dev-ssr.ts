import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  FrankenKitError,
  resolveRequestOrigin,
  resolveSecurityConfig,
  type FrankenKitSecurityConfig,
} from '@frankenkit/core';
import {
  matchApiRoute,
  matchRoutes,
  normalizeBase,
  stripBase,
  type ApiRouteDefinition,
  type RouteMatchResult,
} from '@frankenkit/router';
import {
  createFrankenKitHandler,
  createLimitedNodeBodyStream,
  markBodyBounded,
  type FrankenKitServerBuild,
  type ClientAssetManifest,
  type ClientRouteAssetEntry,
} from '@frankenkit/server';
import {
  isRunnableDevEnvironment,
  normalizePath,
  type Connect,
  type DevEnvironment,
  type EnvironmentModuleNode,
  type ViteDevServer,
} from 'vite';
import { resolveAssetUrl } from './manifest.js';
import { VIRTUAL_SERVER_ENTRY_ID } from './virtual-ssr.js';

const CSS_EXT_RE = /\.(?:css|scss|sass|less|styl|stylus|pcss|postcss)(?:$|\?)/;

function isCssModule(mod: EnvironmentModuleNode): boolean {
  const target = mod.file ?? mod.url;
  return CSS_EXT_RE.test(target);
}

/**
 * Walks Vite's `EnvironmentModuleGraph` from the given absolute file paths to collect
 * deduplicated development CSS URLs without including unrelated routes' styles.
 */
export function collectDevCssForFiles(
  env: DevEnvironment,
  files: readonly string[],
  base: string,
): string[] {
  const cssUrls: string[] = [];
  const seenUrls = new Set<string>();
  const visitedNodes = new Set<EnvironmentModuleNode>();

  function visit(node: EnvironmentModuleNode): void {
    if (visitedNodes.has(node)) {
      return;
    }
    visitedNodes.add(node);

    if (isCssModule(node) && node.url) {
      const resolvedUrl = resolveAssetUrl(base, node.url);
      if (!seenUrls.has(resolvedUrl)) {
        seenUrls.add(resolvedUrl);
        cssUrls.push(resolvedUrl);
      }
    }

    for (const imported of node.importedModules) {
      visit(imported);
    }
  }

  for (const file of files) {
    const mods = env.moduleGraph.getModulesByFile(normalizePath(path.resolve(file)));
    if (!mods) {
      continue;
    }
    for (const mod of mods) {
      visit(mod);
    }
  }

  return cssUrls;
}

async function detectClientEntry(
  projectRoot: string,
): Promise<{ readonly src: string; readonly absFile: string }> {
  const indexHtmlPath = path.join(projectRoot, 'index.html');
  try {
    const html = await readFile(indexHtmlPath, 'utf8');
    const match = html.match(/<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["']/i);
    if (match?.[1]) {
      const src = match[1];
      const cleanSrc = src.replace(/^\/+/, '');
      return { src, absFile: path.resolve(projectRoot, cleanSrc) };
    }
  } catch {
    // Fall back to default FrankenKit client entry.
  }
  return {
    src: '/src/main.tsx',
    absFile: path.resolve(projectRoot, 'src/main.tsx'),
  };
}

function getMatchedRouteFiles(
  match: RouteMatchResult,
  build: FrankenKitServerBuild,
  routesDirAbsolute: string,
): string[] {
  const files: string[] = [];
  const layoutMap = new Map(build.manifest.layouts.map((l) => [l.id, l.file]));
  for (const layoutId of match.layoutIds) {
    const layoutFile = layoutMap.get(layoutId);
    if (layoutFile) {
      files.push(path.resolve(routesDirAbsolute, layoutFile));
    }
  }
  if (match.route) {
    files.push(path.resolve(routesDirAbsolute, match.route.file));
  }
  if (match.isNotFound && match.notFoundRoute) {
    files.push(path.resolve(routesDirAbsolute, match.notFoundRoute.file));
  }
  return files;
}

async function warmupSsrModules(
  match: RouteMatchResult,
  build: FrankenKitServerBuild,
): Promise<void> {
  const loaders: Array<Promise<unknown>> = [];
  for (const layoutId of match.layoutIds) {
    const loader = build.modules.layouts?.[layoutId];
    if (typeof loader === 'function') {
      loaders.push(loader().catch(() => undefined));
    }
  }
  if (match.route) {
    const loader = build.modules.routes[match.route.id];
    if (typeof loader === 'function') {
      loaders.push(loader().catch(() => undefined));
    }
  }
  if (match.isNotFound && match.notFoundRoute) {
    const loader = build.modules.notFounds?.[match.notFoundRoute.id];
    if (typeof loader === 'function') {
      loaders.push(loader().catch(() => undefined));
    }
  }
  await Promise.all(loaders);
}

function toWebRequest(
  req: Connect.IncomingMessage,
  signal: AbortSignal,
  security?: FrankenKitSecurityConfig,
): Request {
  const expectedOrigin = resolveRequestOrigin({
    headers: req.headers,
    encrypted: 'encrypted' in req.socket && Boolean(req.socket.encrypted),
    security,
  });
  const rawPath = req.originalUrl ?? req.url ?? '/';
  if (rawPath.startsWith('//') || rawPath.includes('\\')) {
    throw new FrankenKitError(`Malformed request URL "${rawPath}".`, {
      code: 'FRANKENKIT_BAD_REQUEST',
      statusCode: 400,
    });
  }
  let url: URL;
  try {
    url = new URL(rawPath, expectedOrigin);
  } catch (error: unknown) {
    throw new FrankenKitError(`Invalid request URL "${rawPath}".`, {
      code: 'FRANKENKIT_BAD_REQUEST',
      statusCode: 400,
      cause: error,
    });
  }
  if (url.origin !== expectedOrigin) {
    throw new FrankenKitError(
      `Request URL "${rawPath}" resolved outside expected origin "${expectedOrigin}".`,
      { code: 'FRANKENKIT_BAD_REQUEST', statusCode: 400 },
    );
  }

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }

  const resolvedSecurity = resolveSecurityConfig(security);
  let limitExceeded = false;
  const method = (req.method ?? 'GET').toUpperCase();
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers,
    signal,
  };
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = createLimitedNodeBodyStream(req, resolvedSecurity.maxBodyBytes, () => {
      limitExceeded = true;
    });
    init.duplex = 'half';
  }
  const request = new Request(url.toString(), init);
  if (method !== 'GET' && method !== 'HEAD') {
    markBodyBounded(request, () => limitExceeded);
  }
  return request;
}

async function getViteHeadInjection(server: ViteDevServer, requestUrl: string): Promise<string> {
  const transformed = await server.transformIndexHtml(
    requestUrl,
    '<!doctype html><html><head></head><body></body></html>',
  );
  const headMatch = transformed.match(/<head>([\s\S]*?)<\/head>/i);
  return headMatch?.[1] ?? '';
}

const HEAD_CLOSE_TAIL_LEN = 6; // '</head>'.length - 1

function isPrematureCloseError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ECONNRESET' || code === 'EPIPE';
}

/**
 * Creates a chunk- and UTF-8-safe `TransformStream` that injects Vite's dev `<head>` scripts
 * before `</head>` even when `</head>` or multi-byte UTF-8 sequences span chunk boundaries.
 */
export function createHeadInjectionTransform(
  headInjection: string,
): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = '';
  let injected = headInjection.length === 0;

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const decoded = decoder.decode(chunk, { stream: true });
      if (injected) {
        if (decoded.length > 0) {
          controller.enqueue(encoder.encode(decoded));
        }
        return;
      }

      pending += decoded;
      const match = /<\/head>/i.exec(pending);
      if (match) {
        const updated = `${pending.slice(0, match.index)}${headInjection}${pending.slice(match.index)}`;
        pending = '';
        injected = true;
        if (updated.length > 0) {
          controller.enqueue(encoder.encode(updated));
        }
        return;
      }

      if (pending.length > HEAD_CLOSE_TAIL_LEN) {
        const flushEnd = pending.length - HEAD_CLOSE_TAIL_LEN;
        controller.enqueue(encoder.encode(pending.slice(0, flushEnd)));
        pending = pending.slice(flushEnd);
      }
    },
    flush(controller) {
      pending += decoder.decode();
      if (!injected && pending.length > 0) {
        const match = /<\/head>/i.exec(pending);
        if (match) {
          pending = `${pending.slice(0, match.index)}${headInjection}${pending.slice(match.index)}`;
          injected = true;
        }
      }
      if (pending.length > 0) {
        controller.enqueue(encoder.encode(pending));
      }
    },
  });
}

export interface DevSsrMiddlewareOptions {
  readonly projectRoot: string;
  readonly routesDirAbsolute: string;
}

/**
 * Intercepts `OPTIONS` requests targeting FrankenKit API routes before Vite's built-in
 * CORS middleware can short-circuit them with an empty `204` response.
 */
export function createDevApiOptionsMiddleware(
  server: ViteDevServer,
  ssrMiddleware: Connect.NextHandleFunction,
): Connect.NextHandleFunction {
  return (req, res, next) => {
    if ((req.method ?? 'GET').toUpperCase() !== 'OPTIONS') {
      next();
      return;
    }

    const ssrEnv = server.environments.ssr;
    if (!isRunnableDevEnvironment(ssrEnv)) {
      next();
      return;
    }

    const rawPath = req.originalUrl ?? req.url ?? '/';
    if (rawPath.startsWith('//') || rawPath.includes('\\')) {
      next();
      return;
    }

    void (async () => {
      try {
        const serverEntryMod = await ssrEnv.runner.import<{
          default?: FrankenKitServerBuild;
          serverRoutes?: { readonly apiRoutes?: readonly ApiRouteDefinition[] };
        }>(VIRTUAL_SERVER_ENTRY_ID);
        const baseBuild = serverEntryMod.default;
        const pathname = new URL(rawPath, 'http://localhost').pathname;
        const stripped = stripBase(pathname, normalizeBase(baseBuild?.base));
        if (
          stripped !== undefined &&
          matchApiRoute(serverEntryMod.serverRoutes?.apiRoutes ?? [], stripped) !== undefined
        ) {
          ssrMiddleware(req, res, next);
          return;
        }
      } catch {
        // Fall through to Vite's normal middleware chain on parse/import errors.
      }
      next();
    })();
  };
}

/**
 * Creates a Connect middleware that executes FrankenKit SSR requests through Vite 8's
 * `RunnableDevEnvironment`, collecting route/layout CSS from `EnvironmentModuleGraph`
 * to prevent FOUC and injecting Vite's dev HMR scripts.
 */
export function createDevSsrMiddleware(
  server: ViteDevServer,
  options: DevSsrMiddlewareOptions,
): Connect.NextHandleFunction {
  return (req, res, next) => {
    void (async () => {
      const controller = new AbortController();
      const onClose = (): void => {
        if (!res.writableFinished) {
          controller.abort();
        }
      };
      res.once('close', onClose);

      try {
        const ssrEnv = server.environments.ssr;
        if (!isRunnableDevEnvironment(ssrEnv)) {
          throw new Error('[frankenkit] Vite "ssr" environment is not a RunnableDevEnvironment.');
        }

        const serverEntryMod = await ssrEnv.runner.import<{
          default?: FrankenKitServerBuild;
          serverRoutes?: { readonly apiRoutes?: readonly ApiRouteDefinition[] };
        }>(VIRTUAL_SERVER_ENTRY_ID);
        const baseBuild = serverEntryMod.default;
        if (!baseBuild) {
          throw new Error(
            '[frankenkit] virtual:frankenkit/server-entry did not export a default build.',
          );
        }

        const request = toWebRequest(req, controller.signal, baseBuild.security);
        const url = new URL(request.url);
        const normalizedBase = normalizeBase(baseBuild.base);
        const strippedPathname = stripBase(url.pathname, normalizedBase);

        const clientEntry = await detectClientEntry(options.projectRoot);
        const entryScript = resolveAssetUrl(normalizedBase, clientEntry.src);
        const clientEnv = server.environments['client'];
        let entryStyles = collectDevCssForFiles(clientEnv, [clientEntry.absFile], normalizedBase);
        if (entryStyles.length === 0) {
          await clientEnv.transformRequest(clientEntry.src).catch(() => undefined);
          entryStyles = collectDevCssForFiles(clientEnv, [clientEntry.absFile], normalizedBase);
        }

        const routesAssets: Record<string, ClientRouteAssetEntry> = {};
        let mergedEntryStyles = entryStyles;

        const isApiRequest =
          strippedPathname !== undefined &&
          matchApiRoute(serverEntryMod.serverRoutes?.apiRoutes ?? [], strippedPathname) !==
            undefined;

        if (strippedPathname !== undefined && !isApiRequest) {
          const match = matchRoutes(baseBuild.manifest, strippedPathname);
          await warmupSsrModules(match, baseBuild);
          const layoutMap = new Map(baseBuild.manifest.layouts.map((l) => [l.id, l.file]));

          for (const layoutId of match.layoutIds) {
            const layoutFile = layoutMap.get(layoutId);
            if (!layoutFile) {
              continue;
            }
            const css = collectDevCssForFiles(
              ssrEnv,
              [path.resolve(options.routesDirAbsolute, layoutFile)],
              normalizedBase,
            );
            if (css.length > 0) {
              routesAssets[layoutId] = { js: [], css, preloads: [] };
            }
          }

          if (match.route) {
            const css = collectDevCssForFiles(
              ssrEnv,
              [path.resolve(options.routesDirAbsolute, match.route.file)],
              normalizedBase,
            );
            if (css.length > 0) {
              routesAssets[match.route.id] = { js: [], css, preloads: [] };
            }
          }

          const notFoundId = match.notFoundRoute?.id ?? match.route?.notFoundId;
          const notFoundRoute = notFoundId
            ? baseBuild.manifest.notFounds.find((nf) => nf.id === notFoundId)
            : undefined;
          if (notFoundRoute) {
            const css = collectDevCssForFiles(
              ssrEnv,
              [path.resolve(options.routesDirAbsolute, notFoundRoute.file)],
              normalizedBase,
            );
            if (css.length > 0) {
              routesAssets[notFoundRoute.id] = { js: [], css, preloads: [] };
            }
          }

          if (!match.route && match.isNotFound && !match.notFoundRoute) {
            const matchedFiles = getMatchedRouteFiles(match, baseBuild, options.routesDirAbsolute);
            const routeCss = collectDevCssForFiles(ssrEnv, matchedFiles, normalizedBase);
            if (routeCss.length > 0) {
              mergedEntryStyles = [...new Set([...entryStyles, ...routeCss])];
            }
          }
        }

        const clientManifest: ClientAssetManifest = {
          entryScript,
          entryStyles: mergedEntryStyles,
          routes: routesAssets,
        };

        const devBuild: FrankenKitServerBuild = {
          ...baseBuild,
          clientManifest,
          mode: 'development',
        };

        const handler = createFrankenKitHandler(devBuild);
        const response = await handler(request);

        res.statusCode = response.status;
        if (response.statusText) {
          res.statusMessage = response.statusText;
        }

        const cookies = response.headers.getSetCookie();
        if (cookies.length > 0) {
          res.setHeader('set-cookie', cookies);
        }

        response.headers.forEach((value, key) => {
          const lower = key.toLowerCase();
          if (lower === 'set-cookie' || lower === 'transfer-encoding') {
            return;
          }
          res.setHeader(key, value);
        });

        const isHead = (req.method ?? 'GET').toUpperCase() === 'HEAD';
        if (isHead || !response.body) {
          await response.body?.cancel().catch(() => undefined);
          res.end();
          return;
        }

        const isHtml = response.headers.get('content-type')?.includes('text/html') ?? false;
        const headInjection = isHtml
          ? await getViteHeadInjection(server, `${url.pathname}${url.search}`)
          : '';

        const bodyStream =
          isHtml && headInjection.length > 0
            ? response.body.pipeThrough(createHeadInjectionTransform(headInjection))
            : response.body;
        const nodeReadable = Readable.fromWeb(bodyStream);

        const onStreamClose = (): void => {
          if (!res.writableFinished && !nodeReadable.destroyed) {
            nodeReadable.destroy();
          }
        };
        res.once('close', onStreamClose);

        try {
          await pipeline(nodeReadable, res);
        } catch (streamError: unknown) {
          if (!isPrematureCloseError(streamError)) {
            if (streamError instanceof Error) {
              ssrEnvFixStacktrace(server, streamError);
            }
            if (!res.writableEnded) {
              res.destroy(streamError instanceof Error ? streamError : undefined);
            }
          }
        } finally {
          res.off('close', onStreamClose);
          if (!nodeReadable.destroyed) {
            nodeReadable.destroy();
          }
        }
      } catch (error: unknown) {
        if (error instanceof FrankenKitError && error.statusCode === 400) {
          if (!res.headersSent && !res.writableEnded) {
            res.statusCode = 400;
            res.setHeader('content-type', 'text/plain; charset=utf-8');
            res.end(error.message);
          }
          return;
        }
        if (error instanceof Error) {
          ssrEnvFixStacktrace(server, error);
        }
        if (res.headersSent) {
          if (!res.writableEnded) {
            res.destroy(error instanceof Error ? error : undefined);
          }
          return;
        }
        next(error);
      } finally {
        res.off('close', onClose);
      }
    })();
  };
}

function ssrEnvFixStacktrace(server: ViteDevServer, error: Error): void {
  try {
    server.ssrFixStacktrace(error);
  } catch {
    // Ignore stacktrace fix errors.
  }
}
