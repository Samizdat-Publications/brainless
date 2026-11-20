import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Multi-page: the game (index.html) plus the M0 spike pages under spike/.
export default defineConfig({
  server: { port: 5199, strictPort: true, host: '127.0.0.1' },
  preview: { port: 5198, strictPort: true, host: '127.0.0.1' },
  assetsInclude: ['**/*.wgsl'],
  // Preact JSX (src/app, src/ui: D-006).
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    target: 'es2023',
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        bench: resolve(import.meta.dirname, 'spike/bench.html'),
        scene: resolve(import.meta.dirname, 'spike/scene.html'),
        debug: resolve(import.meta.dirname, 'debug.html'),
      },
    },
  },
});
