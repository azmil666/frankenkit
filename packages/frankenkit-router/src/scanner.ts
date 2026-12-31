import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { FrankenKitError } from '@frankenkit/core';
import { sortRoutes } from './matcher.js';
import type {
  ApiRouteDefinition,
  MiddlewareDefinition,
  RouteDefinition,
  RouteManifest,
  RouteSegment,
  SpecialRouteDefinition,
  SpecialRouteKind,
} from './types.js';

const SUPPORTED_EXTENSIONS = new Set(['.tsx', '.ts', '.jsx', '.js']);
const SERVER_MODULE_EXTENSIONS = new Set(['.ts', '.js']);
const VALID_PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function toPosixPath(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

function getSpecialKind(fileName: string): SpecialRouteKind | undefined {
  const ext = path.extname(fileName);
  const base = fileName.slice(0, -ext.length);
  if (base === '_layout') return 'layout';
  if (base === '_error') return 'error';
  if (base === '_not-found') return 'not-found';
  return undefined;
}

function isIgnoredFileName(name: string): boolean {
  if (name.startsWith('.')) {
    return true;
  }
  if (/\.(test|spec)\.[^.]+$/i.test(name) || name.endsWith('.d.ts')) {
    return true;
  }
  const ext = path.extname(name);
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    return true;
  }
  const base = name.slice(0, -ext.length);
  if (base === '_middleware') {
    return false;
  }
  if (base.startsWith('_') && getSpecialKind(name) === undefined) {
    return true;
  }
  return false;
}

function isGroupSegment(raw: string): boolean {
  return raw.startsWith('(') || raw.endsWith(')');
}

function validateGroupSegment(raw: string, file: string, isLeaf: boolean): string {
  if (!raw.startsWith('(') || !raw.endsWith(')')) {
    throw new FrankenKitError(`Invalid route group "${raw}" in "${file}": unmatched parenthesis.`, {
      code: 'FRANKENKIT_INVALID_ROUTE',
      statusCode: 400,
    });
  }
  if (isLeaf) {
    throw new FrankenKitError(
      `Invalid route filename "${file}": route groups "(...)" may only be used on directories, not leaf files.`,
      { code: 'FRANKENKIT_INVALID_ROUTE', statusCode: 400 },
    );
  }
  const groupName = raw.slice(1, -1);
  if (groupName.length === 0 || groupName.includes('(') || groupName.includes(')')) {
    throw new FrankenKitError(`Invalid route group "${raw}" in "${file}".`, {
      code: 'FRANKENKIT_INVALID_ROUTE',
      statusCode: 400,
    });
  }
  return groupName;
}

function parseBracketSegment(raw: string, file: string, isTerminal: boolean): RouteSegment {
  if (!raw.startsWith('[') || !raw.endsWith(']')) {
    throw new FrankenKitError(
      `Invalid route segment "${raw}" in "${file}": brackets must wrap the entire segment.`,
      { code: 'FRANKENKIT_INVALID_ROUTE', statusCode: 400 },
    );
  }

  const inner = raw.slice(1, -1);
  if (inner.length === 0 || inner.includes('[') || inner.includes(']')) {
    throw new FrankenKitError(
      `Invalid route segment "${raw}" in "${file}": empty or nested brackets are not supported.`,
      { code: 'FRANKENKIT_INVALID_ROUTE', statusCode: 400 },
    );
  }

  if (inner.startsWith('...')) {
    const paramName = inner.slice(3);
    if (!VALID_PARAM_NAME.test(paramName)) {
      throw new FrankenKitError(
        `Invalid catch-all parameter name "${paramName}" in "${file}". Must match /^[A-Za-z_][A-Za-z0-9_]*$/.`,
        { code: 'FRANKENKIT_INVALID_ROUTE', statusCode: 400 },
      );
    }
    if (!isTerminal) {
      throw new FrankenKitError(
        `Invalid catch-all segment "${raw}" in "${file}": catch-all segments must be in the terminal position.`,
        { code: 'FRANKENKIT_INVALID_ROUTE', statusCode: 400 },
      );
    }
    return { kind: 'catch-all', name: paramName };
  }

  if (!VALID_PARAM_NAME.test(inner)) {
    throw new FrankenKitError(
      `Invalid dynamic parameter name "${inner}" in "${file}". Must match /^[A-Za-z_][A-Za-z0-9_]*$/.`,
      { code: 'FRANKENKIT_INVALID_ROUTE', statusCode: 400 },
    );
  }

  return { kind: 'dynamic', name: inner };
}

function parseRouteSegments(
  dirSegments: readonly string[],
  leafBaseName: string | undefined,
  file: string,
  allowTerminalDir = false,
): { readonly segments: readonly RouteSegment[]; readonly isIndex: boolean } {
  const parsed: RouteSegment[] = [];

  for (let i = 0; i < dirSegments.length; i++) {
    const raw = dirSegments[i];
    if (!raw) {
      continue;
    }
    if (isGroupSegment(raw)) {
      validateGroupSegment(raw, file, false);
      continue;
    }
    if (raw.includes('[') || raw.includes(']')) {
      parsed.push(parseBracketSegment(raw, file, allowTerminalDir && i === dirSegments.length - 1));
      continue;
    }
    parsed.push({ kind: 'static', value: raw });
  }

  if (leafBaseName === undefined) {
    return { segments: parsed, isIndex: false };
  }

  if (isGroupSegment(leafBaseName)) {
    validateGroupSegment(leafBaseName, file, true);
  }

  if (leafBaseName === 'index') {
    return { segments: parsed, isIndex: true };
  }

  if (leafBaseName.includes('[') || leafBaseName.includes(']')) {
    parsed.push(parseBracketSegment(leafBaseName, file, true));
    return { segments: parsed, isIndex: false };
  }

  parsed.push({ kind: 'static', value: leafBaseName });
  return { segments: parsed, isIndex: false };
}

function formatRoutePath(segments: readonly RouteSegment[]): string {
  if (segments.length === 0) {
    return '/';
  }
  const parts = segments.map((seg) => {
    switch (seg.kind) {
      case 'static':
        return seg.value;
      case 'dynamic':
        return `:${seg.name}`;
      case 'catch-all':
        return `*${seg.name}`;
    }
  });
  return `/${parts.join('/')}`;
}

function formatCanonicalPattern(segments: readonly RouteSegment[]): string {
  if (segments.length === 0) {
    return '/';
  }
  const parts = segments.map((seg) => {
    switch (seg.kind) {
      case 'static':
        return seg.value;
      case 'dynamic':
        return ':*';
      case 'catch-all':
        return '**';
    }
  });
  return `/${parts.join('/')}`;
}

function toRouteId(relativePosixPath: string): string {
  const ext = path.posix.extname(relativePosixPath);
  return `routes/${relativePosixPath.slice(0, -ext.length)}`;
}

async function collectRouteFiles(rootDir: string, currentDir: string): Promise<string[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) {
      continue;
    }
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith('_')) {
        continue;
      }
      const nested = await collectRouteFiles(rootDir, fullPath);
      files.push(...nested);
      continue;
    }
    if (entry.isFile() && !isIgnoredFileName(entry.name)) {
      files.push(toPosixPath(path.relative(rootDir, fullPath)));
    }
  }

  return files;
}

function getAncestorDirs(dir: string): string[] {
  if (dir === '' || dir === '.') {
    return [''];
  }
  const parts = dir.split('/');
  const ancestors: string[] = [''];
  for (let i = 0; i < parts.length; i++) {
    ancestors.push(parts.slice(0, i + 1).join('/'));
  }
  return ancestors;
}

/**
 * Scans `routesDir` on disk, validates conventions and conflicts, and returns a sorted `RouteManifest`.
 */
export async function scanRoutes(routesDir: string): Promise<RouteManifest> {
  const resolvedDir = path.resolve(routesDir);

  let dirStats: Awaited<ReturnType<typeof stat>>;
  try {
    dirStats = await stat(resolvedDir);
  } catch (error: unknown) {
    throw new FrankenKitError(`Routes directory "${resolvedDir}" does not exist.`, {
      code: 'FRANKENKIT_ROUTES_DIR_NOT_FOUND',
      statusCode: 404,
      cause: error,
    });
  }

  if (!dirStats.isDirectory()) {
    throw new FrankenKitError(`Routes path "${resolvedDir}" is not a directory.`, {
      code: 'FRANKENKIT_INVALID_ROUTES_DIR',
      statusCode: 400,
    });
  }

  const relativeFiles = (await collectRouteFiles(resolvedDir, resolvedDir)).sort((a, b) =>
    a.localeCompare(b, 'en'),
  );

  const layoutByDir = new Map<string, SpecialRouteDefinition>();
  const errorByDir = new Map<string, SpecialRouteDefinition>();
  const notFoundByDir = new Map<string, SpecialRouteDefinition>();
  const middlewareByDir = new Map<string, MiddlewareDefinition>();
  const apiRouteFiles: string[] = [];
  const leafFiles: string[] = [];

  for (const relFile of relativeFiles) {
    const ext = path.posix.extname(relFile);
    const fileName = path.posix.basename(relFile);
    const baseName = fileName.slice(0, -ext.length);
    const dirName = path.posix.dirname(relFile);
    const normalizedDir = dirName === '.' ? '' : dirName;

    if (baseName === 'route' || baseName === '_middleware') {
      if (!SERVER_MODULE_EXTENSIONS.has(ext)) {
        const label = baseName === 'route' ? 'API route' : 'middleware';
        throw new FrankenKitError(
          `Invalid ${label} file "${relFile}": only ".ts" and ".js" extensions are supported.`,
          { code: 'FRANKENKIT_INVALID_ROUTE', statusCode: 400 },
        );
      }

      if (baseName === '_middleware') {
        const dirSegments = normalizedDir === '' ? [] : normalizedDir.split('/');
        const { segments } = parseRouteSegments(dirSegments, undefined, relFile);
        const scopePath = formatRoutePath(segments);
        const existing = middlewareByDir.get(normalizedDir);
        if (existing) {
          throw new FrankenKitError(
            `Conflicting middleware files in "${normalizedDir || '/'}": "${existing.file}" and "${relFile}".`,
            { code: 'FRANKENKIT_ROUTE_CONFLICT', statusCode: 400 },
          );
        }
        middlewareByDir.set(normalizedDir, {
          id: toRouteId(relFile),
          scopePath,
          dir: normalizedDir,
          file: relFile,
        });
        continue;
      }

      apiRouteFiles.push(relFile);
      continue;
    }

    const specialKind = getSpecialKind(fileName);

    if (specialKind === undefined) {
      leafFiles.push(relFile);
      continue;
    }

    const dirSegments = normalizedDir === '' ? [] : normalizedDir.split('/');
    const { segments } = parseRouteSegments(dirSegments, undefined, relFile, true);
    const scopePath = formatRoutePath(segments);
    const id = toRouteId(relFile);

    const targetMap =
      specialKind === 'layout' ? layoutByDir : specialKind === 'error' ? errorByDir : notFoundByDir;

    const existing = targetMap.get(normalizedDir);
    if (existing) {
      throw new FrankenKitError(
        `Conflicting "${specialKind}" special files in "${normalizedDir || '/'}": "${existing.file}" and "${relFile}".`,
        { code: 'FRANKENKIT_ROUTE_CONFLICT', statusCode: 400 },
      );
    }

    targetMap.set(normalizedDir, {
      id,
      kind: specialKind,
      scopePath,
      dir: normalizedDir,
      file: relFile,
      parentLayoutId: undefined,
    });
  }

  const layouts: SpecialRouteDefinition[] = [];
  for (const layout of layoutByDir.values()) {
    const ancestors = getAncestorDirs(layout.dir).slice(0, -1);
    let parentLayoutId: string | undefined;
    for (const anc of ancestors) {
      const ancLayout = layoutByDir.get(anc);
      if (ancLayout) {
        parentLayoutId = ancLayout.id;
      }
    }
    layouts.push({ ...layout, parentLayoutId });
  }
  layouts.sort((a, b) => a.id.localeCompare(b.id, 'en'));

  const errors: SpecialRouteDefinition[] = [];
  for (const errRoute of errorByDir.values()) {
    const ancestors = getAncestorDirs(errRoute.dir);
    let parentLayoutId: string | undefined;
    for (const anc of ancestors) {
      const ancLayout = layoutByDir.get(anc);
      if (ancLayout) {
        parentLayoutId = ancLayout.id;
      }
    }
    errors.push({ ...errRoute, parentLayoutId });
  }
  errors.sort((a, b) => a.id.localeCompare(b.id, 'en'));

  const notFounds: SpecialRouteDefinition[] = [];
  for (const nfRoute of notFoundByDir.values()) {
    const ancestors = getAncestorDirs(nfRoute.dir);
    let parentLayoutId: string | undefined;
    for (const anc of ancestors) {
      const ancLayout = layoutByDir.get(anc);
      if (ancLayout) {
        parentLayoutId = ancLayout.id;
      }
    }
    notFounds.push({ ...nfRoute, parentLayoutId });
  }
  notFounds.sort((a, b) => a.id.localeCompare(b.id, 'en'));

  const seenCanonicalPatterns = new Map<string, string>();
  const branchDynamicNames = new Map<string, { readonly name: string; readonly file: string }>();
  const discoveredRoutes: RouteDefinition[] = [];
  const discoveredApiRoutes: ApiRouteDefinition[] = [];
  const apiByDir = new Map<string, string>();

  function assertConsistentBranchDynamicNames(
    segments: readonly RouteSegment[],
    branchLimit: number,
    relFile: string,
  ): void {
    let branchKey = '';
    for (let i = 0; i < branchLimit; i++) {
      const seg = segments[i];
      if (!seg) {
        continue;
      }
      const part = seg.kind === 'static' ? seg.value : seg.kind === 'dynamic' ? ':*' : '**';
      branchKey = `${branchKey}/${part}`;
      if (seg.kind === 'dynamic') {
        const recorded = branchDynamicNames.get(branchKey);
        if (recorded && recorded.name !== seg.name) {
          throw new FrankenKitError(
            `Conflicting dynamic parameter names at "${branchKey}": "${recorded.name}" in "${recorded.file}" vs "${seg.name}" in "${relFile}".`,
            { code: 'FRANKENKIT_ROUTE_CONFLICT', statusCode: 400 },
          );
        }
        if (!recorded) {
          branchDynamicNames.set(branchKey, { name: seg.name, file: relFile });
        }
      }
    }
  }

  function collectMiddlewareIds(ancestors: readonly string[]): string[] {
    const ids: string[] = [];
    for (const anc of ancestors) {
      const mw = middlewareByDir.get(anc);
      if (mw) {
        ids.push(mw.id);
      }
    }
    return ids;
  }

  for (const relFile of leafFiles) {
    const ext = path.posix.extname(relFile);
    const fileName = path.posix.basename(relFile);
    const baseName = fileName.slice(0, -ext.length);
    const dirName = path.posix.dirname(relFile);
    const normalizedDir = dirName === '.' ? '' : dirName;
    const dirSegments = normalizedDir === '' ? [] : normalizedDir.split('/');

    const { segments, isIndex } = parseRouteSegments(dirSegments, baseName, relFile);
    const canonicalPattern = formatCanonicalPattern(segments);

    const existingFile = seenCanonicalPatterns.get(canonicalPattern);
    if (existingFile !== undefined) {
      throw new FrankenKitError(
        `Duplicate route pattern "${canonicalPattern}" defined by "${existingFile}" and "${relFile}".`,
        { code: 'FRANKENKIT_ROUTE_CONFLICT', statusCode: 400 },
      );
    }
    seenCanonicalPatterns.set(canonicalPattern, relFile);

    // Validate consistent dynamic parameter names on shared branch nodes
    const branchLimit = isIndex ? segments.length : segments.length - 1;
    assertConsistentBranchDynamicNames(segments, branchLimit, relFile);

    const paramNames = segments
      .filter((s): s is Extract<RouteSegment, { kind: 'dynamic' | 'catch-all' }> => {
        return s.kind === 'dynamic' || s.kind === 'catch-all';
      })
      .map((s) => s.name);

    const ancestors = getAncestorDirs(normalizedDir);
    const layoutIds: string[] = [];
    let errorId: string | undefined;
    let notFoundId: string | undefined;

    for (const anc of ancestors) {
      const ancLayout = layoutByDir.get(anc);
      if (ancLayout) {
        layoutIds.push(ancLayout.id);
      }
      const ancError = errorByDir.get(anc);
      if (ancError) {
        errorId = ancError.id;
      }
      const ancNotFound = notFoundByDir.get(anc);
      if (ancNotFound) {
        notFoundId = ancNotFound.id;
      }
    }

    discoveredRoutes.push({
      id: toRouteId(relFile),
      path: formatRoutePath(segments),
      file: relFile,
      segments,
      paramNames,
      parentId: layoutIds[layoutIds.length - 1],
      layoutIds,
      errorId,
      notFoundId,
      middlewareIds: collectMiddlewareIds(ancestors),
      isIndex,
    });
  }

  for (const relFile of apiRouteFiles) {
    const dirName = path.posix.dirname(relFile);
    const normalizedDir = dirName === '.' ? '' : dirName;

    const existingApi = apiByDir.get(normalizedDir);
    if (existingApi !== undefined) {
      throw new FrankenKitError(
        `Conflicting API route files in "${normalizedDir || '/'}": "${existingApi}" and "${relFile}".`,
        { code: 'FRANKENKIT_ROUTE_CONFLICT', statusCode: 400 },
      );
    }
    apiByDir.set(normalizedDir, relFile);

    const dirSegments = normalizedDir === '' ? [] : normalizedDir.split('/');
    const { segments } = parseRouteSegments(dirSegments, undefined, relFile, true);
    const canonicalPattern = formatCanonicalPattern(segments);

    const existingFile = seenCanonicalPatterns.get(canonicalPattern);
    if (existingFile !== undefined) {
      throw new FrankenKitError(
        `Conflicting page and API route pattern "${canonicalPattern}" defined by "${existingFile}" and "${relFile}".`,
        { code: 'FRANKENKIT_ROUTE_CONFLICT', statusCode: 400 },
      );
    }
    seenCanonicalPatterns.set(canonicalPattern, relFile);

    assertConsistentBranchDynamicNames(segments, segments.length, relFile);

    const paramNames = segments
      .filter((s): s is Extract<RouteSegment, { kind: 'dynamic' | 'catch-all' }> => {
        return s.kind === 'dynamic' || s.kind === 'catch-all';
      })
      .map((s) => s.name);

    const ancestors = getAncestorDirs(normalizedDir);

    discoveredApiRoutes.push({
      id: toRouteId(relFile),
      path: formatRoutePath(segments),
      file: relFile,
      segments,
      paramNames,
      middlewareIds: collectMiddlewareIds(ancestors),
    });
  }

  const middlewares = [...middlewareByDir.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'));

  return {
    routes: sortRoutes(discoveredRoutes),
    layouts,
    errors,
    notFounds,
    apiRoutes: sortRoutes(discoveredApiRoutes),
    middlewares,
  };
}
