import { cairn } from '@cairn/vite';
import { defineConfig } from 'vite';
import cairnConfig from './cairn.config.js';

export default defineConfig({
  plugins: [cairn({ config: cairnConfig })],
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
});
