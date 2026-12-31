import { describe, expect, it } from 'vitest';
import {
  createRouter,
  normalizeRoutePath,
  type HistoryAdapter,
  type RouteManifest,
  type RouterLocation,
} from './index.js';

describe('@frankenkit/router', () => {
  it('normalizes route paths consistently', () => {
    expect(normalizeRoutePath('/')).toBe('/');
    expect(normalizeRoutePath('about')).toBe('/about');
    expect(normalizeRoutePath('/posts/')).toBe('/posts');
  });

  it('throws on empty route path', () => {
    expect(() => normalizeRoutePath('')).toThrow('Route path must not be empty.');
  });

  it('uses memory history in non-browser environments even when initialUrl is provided, and honors explicit history overrides', async () => {
    const manifest: RouteManifest = {
      routes: [
        {
          id: 'routes/index',
          path: '/',
          file: 'index.tsx',
          segments: [],
          paramNames: [],
          parentId: undefined,
          layoutIds: [],
          isIndex: true,
        },
        {
          id: 'routes/users/[id]',
          path: '/users/[id]',
          file: 'users/[id].tsx',
          segments: [
            { kind: 'static', value: 'users' },
            { kind: 'dynamic', name: 'id' },
          ],
          paramNames: ['id'],
          parentId: undefined,
          layoutIds: [],
          isIndex: false,
        },
      ],
      layouts: [],
      errors: [],
      notFounds: [],
    };
    const modules = {
      routes: {
        'routes/index': { default: () => null },
        'routes/users/[id]': { default: () => null },
      },
    };

    const memoryRouter = createRouter({
      manifest,
      modules,
      initialUrl: '/users/42?tab=1#bio',
      dataLoading: false,
    });
    expect(memoryRouter.getSnapshot().location).toEqual({
      pathname: '/users/42',
      search: '?tab=1',
      hash: '#bio',
    });
    await memoryRouter.navigate('/');
    expect(memoryRouter.getSnapshot().location).toEqual({
      pathname: '/',
      search: '',
      hash: '',
    });
    memoryRouter.dispose();

    const pushed: string[] = [];
    let currentLocation: RouterLocation = { pathname: '/users/7', search: '', hash: '' };
    const customHistory: HistoryAdapter = {
      getLocation: () => currentLocation,
      push: (url) => {
        pushed.push(url);
        currentLocation = { pathname: url, search: '', hash: '' };
      },
      replace: (url) => {
        currentLocation = { pathname: url, search: '', hash: '' };
      },
      subscribe: () => () => undefined,
    };

    const overrideRouter = createRouter({
      manifest,
      modules,
      initialUrl: '/users/7',
      history: customHistory,
      dataLoading: false,
    });
    await overrideRouter.navigate('/');
    expect(pushed).toEqual(['/']);
    overrideRouter.dispose();
  });
});
