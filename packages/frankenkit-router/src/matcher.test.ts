import { describe, expect, it } from 'vitest';
import { matchRoutes, type RouteDefinition, type RouteManifest } from './index.js';

function makeRoute(
  id: string,
  segments: RouteDefinition['segments'],
  options?: { readonly layoutIds?: readonly string[]; readonly errorId?: string },
): RouteDefinition {
  const path =
    segments.length === 0
      ? '/'
      : `/${segments
          .map((s) =>
            s.kind === 'static' ? s.value : s.kind === 'dynamic' ? `:${s.name}` : `*${s.name}`,
          )
          .join('/')}`;
  const paramNames = segments
    .filter((s) => s.kind !== 'static')
    .map((s) => (s.kind === 'static' ? '' : s.name));

  return {
    id,
    path,
    file: `${id}.tsx`,
    segments,
    paramNames,
    parentId: options?.layoutIds?.[options.layoutIds.length - 1],
    layoutIds: options?.layoutIds ?? [],
    errorId: options?.errorId,
    notFoundId: undefined,
    isIndex: segments.length === 0,
  };
}

describe('@frankenkit/router matcher', () => {
  const routes: readonly RouteDefinition[] = [
    makeRoute('routes/docs/[...slug]', [
      { kind: 'static', value: 'docs' },
      { kind: 'catch-all', name: 'slug' },
    ]),
    makeRoute('routes/posts/[...slug]', [
      { kind: 'static', value: 'posts' },
      { kind: 'catch-all', name: 'slug' },
    ]),
    makeRoute('routes/posts/[id]', [
      { kind: 'static', value: 'posts' },
      { kind: 'dynamic', name: 'id' },
    ]),
    makeRoute('routes/posts/new', [
      { kind: 'static', value: 'posts' },
      { kind: 'static', value: 'new' },
    ]),
    makeRoute('routes/orgs/[orgId]/repos/[repoId]', [
      { kind: 'static', value: 'orgs' },
      { kind: 'dynamic', name: 'orgId' },
      { kind: 'static', value: 'repos' },
      { kind: 'dynamic', name: 'repoId' },
    ]),
    makeRoute('routes/users/[userId]', [
      { kind: 'static', value: 'users' },
      { kind: 'dynamic', name: 'userId' },
    ]),
    makeRoute('routes/about', [{ kind: 'static', value: 'about' }]),
    makeRoute('routes/index', []),
  ];

  it('matches root, static, dynamic, multi-param, and catch-all routes with strict precedence', () => {
    expect(matchRoutes(routes, '/').route?.id).toBe('routes/index');
    expect(matchRoutes(routes, '/posts/new').route?.id).toBe('routes/posts/new');

    const post42 = matchRoutes(routes, '/posts/42');
    expect(post42.route?.id).toBe('routes/posts/[id]');
    expect(post42.params).toEqual({ id: '42' });

    const postCatchAll = matchRoutes(routes, '/posts/2026/recap');
    expect(postCatchAll.route?.id).toBe('routes/posts/[...slug]');
    expect(postCatchAll.params).toEqual({ slug: '2026/recap' });

    const multi = matchRoutes(routes, '/orgs/acme/repos/cairn');
    expect(multi.route?.id).toBe('routes/orgs/[orgId]/repos/[repoId]');
    expect(multi.params).toEqual({ orgId: 'acme', repoId: 'cairn' });
  });

  it('rejects empty catch-all matches', () => {
    const docsRoot = matchRoutes(routes, '/docs');
    expect(docsRoot.isNotFound).toBe(true);
    expect(docsRoot.route).toBeUndefined();

    const docsPage = matchRoutes(routes, '/docs/intro');
    expect(docsPage.isNotFound).toBe(false);
    expect(docsPage.params).toEqual({ slug: 'intro' });
  });

  it('normalizes trailing slashes, ignores query/hash, and decodes segments safely', () => {
    expect(matchRoutes(routes, '/about/').route?.id).toBe('routes/about');
    expect(matchRoutes(routes, '/about///').route?.id).toBe('routes/about');
    expect(matchRoutes(routes, '/about?tab=team#bio').route?.id).toBe('routes/about');

    const decodedSpace = matchRoutes(routes, '/users/ada%20lovelace');
    expect(decodedSpace.params).toEqual({ userId: 'ada lovelace' });

    const encodedSlash = matchRoutes(routes, '/users/a%2Fb');
    expect(encodedSlash.route?.id).toBe('routes/users/[userId]');
    expect(encodedSlash.params).toEqual({ userId: 'a/b' });

    const malformed = matchRoutes(routes, '/users/%E0%A4%A');
    expect(malformed.isNotFound).toBe(true);
    expect(malformed.route).toBeUndefined();

    const unicodeEncoded = matchRoutes(routes, '/users/%E3%81%82');
    expect(unicodeEncoded.isNotFound).toBe(false);
    expect(unicodeEncoded.params).toEqual({ userId: 'あ' });

    const unicodeLiteral = matchRoutes(routes, '/users/あ');
    expect(unicodeLiteral.isNotFound).toBe(false);
    expect(unicodeLiteral.params).toEqual({ userId: 'あ' });

    const repeatedInternalSlash = matchRoutes(routes, '/users//42');
    expect(repeatedInternalSlash.isNotFound).toBe(true);
    expect(repeatedInternalSlash.route).toBeUndefined();
  });

  it('is deterministic regardless of input route array order', () => {
    const reversed = [...routes].reverse();
    expect(matchRoutes(reversed, '/posts/new').route?.id).toBe('routes/posts/new');
    expect(matchRoutes(reversed, '/posts/42').route?.id).toBe('routes/posts/[id]');
    expect(matchRoutes(reversed, '/posts/a/b').route?.id).toBe('routes/posts/[...slug]');
  });

  it('resolves scoped not-found fallback and ancestor layouts from RouteManifest', () => {
    const manifest: RouteManifest = {
      routes,
      layouts: [
        {
          id: 'routes/_layout',
          kind: 'layout',
          scopePath: '/',
          dir: '',
          file: '_layout.tsx',
          parentLayoutId: undefined,
        },
        {
          id: 'routes/dashboard/_layout',
          kind: 'layout',
          scopePath: '/dashboard',
          dir: 'dashboard',
          file: 'dashboard/_layout.tsx',
          parentLayoutId: 'routes/_layout',
        },
      ],
      errors: [],
      notFounds: [
        {
          id: 'routes/_not-found',
          kind: 'not-found',
          scopePath: '/',
          dir: '',
          file: '_not-found.tsx',
          parentLayoutId: 'routes/_layout',
        },
        {
          id: 'routes/dashboard/_not-found',
          kind: 'not-found',
          scopePath: '/dashboard',
          dir: 'dashboard',
          file: 'dashboard/_not-found.tsx',
          parentLayoutId: 'routes/dashboard/_layout',
        },
      ],
    };

    const dashMissing = matchRoutes(manifest, '/dashboard/missing');
    expect(dashMissing.isNotFound).toBe(true);
    expect(dashMissing.notFoundRoute?.id).toBe('routes/dashboard/_not-found');
    expect(dashMissing.layoutIds).toEqual(['routes/_layout', 'routes/dashboard/_layout']);

    const rootMissing = matchRoutes(manifest, '/dashboard-other');
    expect(rootMissing.isNotFound).toBe(true);
    expect(rootMissing.notFoundRoute?.id).toBe('routes/_not-found');
    expect(rootMissing.layoutIds).toEqual(['routes/_layout']);
  });
});
