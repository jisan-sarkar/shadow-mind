import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // One worker keeps synthetic sessions below the shared local rate limits.
  workers: 1,
  retries: 0,
  timeout: 30_000,
  webServer: [
    {
      name: 'Synthetic backend',
      command: 'pnpm --filter @shadow-mind/server exec tsx tests/e2e-server.ts',
      url: 'http://127.0.0.1:3000/health',
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 7000 },
    },
    {
      name: 'Companion viewer',
      command: 'pnpm --filter @shadow-mind/web exec vite --mode test',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  use: {
    browserName: 'chromium',
    baseURL: 'http://127.0.0.1:5173',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});
