import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The game (index.html); dev-only pages (spike/, debug.html) are served by the dev server only.
export default defineConfig({
  // Agent worktrees (.claude/worktrees) and QA output live inside the repo: keep them out of the watcher
  // and the dependency scan, or the first page load waits about 40 s while Vite crawls them.
  server: { port: 5199, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/.claude/**', '**/qa/shots/**', '**/qa/video/**', '**/qa/critic/**', '**/qa/results/**', '**/docs/**', '**/showcase/**', '**/site/**', '**/site-dist/**', '**/functions/**'] } },
  optimizeDeps: { entries: ['index.html', 'debug.html', 'spike/*.html'] },
  preview: { port: 5198, strictPort: true, host: '127.0.0.1' },
  assetsInclude: ['**/*.wgsl'],
  // Preact JSX (src/app, src/ui: D-006).
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    target: 'es2023',
    rollupOptions: {
      input: {
        // The release build is the game only. The M0 spike pages and the debug page still run on the dev
        // server (it serves any .html), but they are not shipped to the public site.
        main: resolve(import.meta.dirname, 'index.html'),
      },
    },
  },
});
