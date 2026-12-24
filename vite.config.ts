/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { version } from './package.json';

export default defineConfig({
  define: {
    __VERSION__: JSON.stringify(version),
  },
  // @ffmpeg/ffmpeg crea su propio worker con new URL(): no debe pre-empaquetarse en desarrollo.
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
