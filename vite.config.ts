import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Multi-page: the game (index.html) plus the M0 spike pages under spike/.
export default defineConfig({
  // Agent worktrees (.claude/worktrees) and QA output live inside the repo: keep them out of the watcher
  // and the dependency scan, or the first page load waits about 40 s while Vite crawls them.
  server: { port: 5199, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/.claude/**', '**/qa/shots/**', '**/qa/video/**', '**/qa/critic/**', '**/qa/results/**', '**/docs/**', '**/showcase/**'] } },
  optimizeDeps: { entries: ['index.html', 'debug.html', 'spike/*.html'] },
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
