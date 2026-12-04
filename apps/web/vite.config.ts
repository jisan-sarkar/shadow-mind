import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const port = mode === 'test' ? (process.env.SHADOW_MIND_TEST_SERVER_PORT ?? '3000') : '3000';
  const api =
    (mode === 'development' && process.env.SHADOW_MIND_DEV_API_URL) || `http://127.0.0.1:${port}`;
  const proxy = {
    '/api': api,
    '/health': api,
    '/ws': { target: api.replace(/^http/, 'ws'), ws: true },
  };
  return {
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      ...(mode === 'test' && { hmr: false }),
      proxy,
    },
    preview: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
  };
});
