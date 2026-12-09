import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { apiMiddleware } from './server/ug';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'fretboard-api',
      configureServer(server) {
        server.middlewares.use(apiMiddleware);
      },
      configurePreviewServer(server) {
        server.middlewares.use(apiMiddleware);
      },
    },
  ],
  server: { port: 5173 },
  test: { environment: 'node', exclude: ['**/node_modules/**', '**/dist/**', '**/.claude/**'] },
});
