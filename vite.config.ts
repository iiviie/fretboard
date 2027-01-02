import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { apiMiddleware } from './server/ug';
import { retuneMiddleware } from './server/retune';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'fretboard-api',
      configureServer(server) {
        server.middlewares.use(retuneMiddleware);
        server.middlewares.use(apiMiddleware);
      },
      configurePreviewServer(server) {
        server.middlewares.use(retuneMiddleware);
        server.middlewares.use(apiMiddleware);
      },
    },
  ],
  // (src/lib/hear's worker fetches onnxruntime in pieces of its own.)
  worker: { format: 'es' },
  server: { port: 5173 },
  test: { environment: 'node', setupFiles: ['./server/noNet.ts'], exclude: ['**/node_modules/**', '**/dist/**', '**/.claude/**'] },
});
