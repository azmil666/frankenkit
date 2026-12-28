import { describe, expect, it } from 'vitest';
import { cairn } from './index.js';

describe('@cairn/vite', () => {
  it('returns the foundational Vite plugin', () => {
    const plugins = cairn({ config: { outDir: 'dist/custom' } });
    expect(plugins).toHaveLength(1);
    expect(plugins[0]?.name).toBe('cairn:foundation');
  });
});
