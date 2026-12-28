import { describe, expect, it } from 'vitest';
import { normalizeRoutePath } from './index.js';

describe('@cairn/router', () => {
  it('normalizes route paths consistently', () => {
    expect(normalizeRoutePath('/')).toBe('/');
    expect(normalizeRoutePath('about')).toBe('/about');
    expect(normalizeRoutePath('/posts/')).toBe('/posts');
  });

  it('throws on empty route path', () => {
    expect(() => normalizeRoutePath('')).toThrow('Route path must not be empty.');
  });
});
