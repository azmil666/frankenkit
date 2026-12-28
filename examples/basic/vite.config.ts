import { cairn } from '@cairn/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import cairnConfig from './cairn.config.js';

export default defineConfig({
  plugins: [react(), cairn({ config: cairnConfig })],
});
