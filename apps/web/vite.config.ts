import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const port = mode === 'test' ? (process.env.SHADOW_MIND_TEST_SERVER_PORT ?? '3000') : '3000';
  const proxy = {
    '/api': `http://127.0.0.1:${port}`,
    '/health': `http://127.0.0.1:${port}`,
    '/ws': { target: `ws://127.0.0.1:${port}`, ws: true },
  };
  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy,
    },
    preview: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
  };
});
