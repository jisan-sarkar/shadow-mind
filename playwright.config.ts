import { defineConfig } from '@playwright/test';

const serverPort = Number(process.env.SHADOW_MIND_E2E_SERVER_PORT ?? 3010);
const viewerPort = Number(process.env.SHADOW_MIND_E2E_VIEWER_PORT ?? 5180);
if (
  [serverPort, viewerPort].some((port) => !Number.isInteger(port) || port < 1 || port > 65535) ||
  serverPort === viewerPort
)
  throw new Error('Use distinct valid ports for the E2E server and companion.');
const viewerOrigin = `http://127.0.0.1:${viewerPort}`;
const browser = process.env.SHADOW_MIND_TEST_BROWSER ?? 'chromium';
if (browser !== 'chromium' && browser !== 'firefox' && browser !== 'webkit')
  throw new Error('Use chromium, firefox, or webkit for SHADOW_MIND_TEST_BROWSER.');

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
      url: `http://127.0.0.1:${serverPort}/health`,
      env: {
        SHADOW_MIND_TEST_SERVER_PORT: String(serverPort),
        SHADOW_MIND_TEST_VIEWER_PORT: String(viewerPort),
      },
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 7000 },
    },
    {
      name: 'Companion viewer',
      command: `pnpm --filter @shadow-mind/web exec vite --mode test --port ${viewerPort}`,
      env: { SHADOW_MIND_TEST_SERVER_PORT: String(serverPort) },
      url: viewerOrigin,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
  use: {
    browserName: browser,
    ...(browser === 'chromium' && { channel: 'chromium' }),
    baseURL: viewerOrigin,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});
